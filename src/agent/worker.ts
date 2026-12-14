import type { SiteContent } from "@/cms/types";
import { agentFingerprint } from "@/cms/fingerprint";
import { buildSystemPrompt } from "./prompt";

/**
 * Generates a ready-to-deploy Cloudflare Worker that answers WhatsApp guests through the
 * WhatsApp Cloud API and also serves the website chat (so keys never live in the browser).
 */
const TEMPLATE = `/**
 * Cayo Coco — AI concierge for WhatsApp + website chat (Cloudflare Worker)
 * Generated __DATE__ by the Cayo Coco admin. Re-download after changing the agent or site content.
 *
 * ENDPOINTS
 *   GET  /webhook   WhatsApp Cloud API webhook verification
 *   POST /webhook   Incoming WhatsApp messages (signature required) -> AI reply
 *   POST /chat      Website chat widget. Paste https://<your-worker>/chat into
 *                   Admin -> AI Agent -> Connection -> Public chat endpoint
 *   GET  /health    Minimal status check + deployed content fingerprint
 *   GET  /notifications/status  Protected diagnostics (ADMIN_KEY bearer token)
 *
 * SETUP (about 15 minutes)
 *   1. dash.cloudflare.com -> Workers & Pages -> Create -> Worker. Replace the code with this file and deploy.
 *   2. Worker -> Settings -> Variables and secrets. Add as SECRETS:
 *        OPENROUTER_API_KEYS       one or more OpenRouter keys, comma-separated (rotated automatically on errors)
 *        WHATSAPP_TOKEN            permanent access token (Meta for Developers -> your app -> WhatsApp)
 *        WHATSAPP_PHONE_NUMBER_ID  "Phone number ID" from WhatsApp -> API setup
 *        WHATSAPP_VERIFY_TOKEN     any secret phrase you choose (used once, in step 4)
 *        WHATSAPP_APP_SECRET       Meta app secret used to verify every webhook delivery
 *      Strongly recommended:
 *        ALLOWED_ORIGIN            your website origin, e.g. https://cayococoisland.com
 *        REQUIRE_RATE_LIMIT        set to true to refuse chat unless the durable limiter is bound
 *        CHAT_RATE_LIMIT_PER_MINUTE  optional, defaults to 12 per IP per worker isolate
 *        ADMIN_KEY                 bearer token for /notifications/status diagnostics
 *        HANDOFF_WEBHOOK_URL       optional HTTPS URL that receives hand-off notifications
 *        NOTIFY_SECRET             optional bearer token sent to HANDOFF_WEBHOOK_URL
 *   3. Add a Cloudflare rate-limiting binding named CHAT_RATE_LIMITER for durable per-IP limits.
 *      Without it the worker still applies a best-effort per-isolate limit. Set
 *      REQUIRE_RATE_LIMIT=true once the binding is configured so a missing binding fails closed.
 *      Optional memory: create a KV namespace and bind it as HISTORY so the agent remembers
 *      the last messages of each guest for 7 days. HISTORY also deduplicates webhook retries.
 *   4. Meta for Developers -> WhatsApp -> Configuration -> Webhook:
 *        Callback URL  https://<your-worker>.workers.dev/webhook
 *        Verify token  the same WHATSAPP_VERIFY_TOKEN
 *      Then subscribe to the "messages" webhook field.
 *   5. Send a WhatsApp message to your business number to test. To receive staff hand-off
 *      alerts, set Agent -> Staff WhatsApp in the admin and download this worker again.
 */
const CONFIG = __CONFIG__;

const GRAPH = "https://graph.facebook.com/v21.0/";
const OPENROUTER = "https://openrouter.ai/api/v1/chat/completions";
const MAX_CHAT_BODY = 48000;
const MAX_WEBHOOK_BODY = 262144;
const rateBuckets = new Map();
const recentMessages = new Set();

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") {
      if (!originAllowed(request, env)) return new Response(null, { status: 403, headers: cors });
      return new Response(null, { status: 204, headers: cors });
    }
    try {
      if (url.pathname === "/webhook" && request.method === "GET") return verifyWebhook(url, env);
      if (url.pathname === "/webhook" && request.method === "POST") {
        if (!env.WHATSAPP_APP_SECRET) return new Response("Webhook not configured", { status: 503, headers: cors });
        const raw = await readText(request, MAX_WEBHOOK_BODY);
        if (raw === null) return new Response("Payload too large", { status: 413, headers: cors });
        const valid = await verifySignature(raw, request.headers.get("x-hub-signature-256"), env.WHATSAPP_APP_SECRET);
        if (!valid) return new Response("Invalid signature", { status: 401, headers: cors });
        const body = parseJson(raw);
        if (!body) return new Response("Invalid JSON", { status: 400, headers: cors });
        const task = handleWhatsApp(body, env).catch(function (e) { console.log("WhatsApp error", String(e)); });
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(task);
        else await task;
        return new Response("OK", { status: 200, headers: cors });
      }
      if (url.pathname === "/chat" && request.method === "POST") {
        if (!originAllowed(request, env)) return json({ error: "Origin not allowed" }, 403, cors);
        if (rateLimitRequired(env) && !env.CHAT_RATE_LIMITER) {
          console.log("Chat disabled: CHAT_RATE_LIMITER binding is required");
          return json({ error: "Chat is not fully configured yet." }, 503, cors);
        }
        if (!(await allowChat(request, env))) {
          console.log("Chat rate limited", request.headers.get("CF-Connecting-IP") || "unknown");
          return json({ error: "Too many requests. Please try again in a moment." }, 429, cors);
        }
        return await handleWebChat(request, env, cors);
      }
      if (url.pathname === "/health") return json({ ok: true, fingerprint: CONFIG.contentFingerprint }, 200, cors);
      if (url.pathname === "/notifications/status") {
        if (!env.ADMIN_KEY) return json({ error: "Not found" }, 404, cors);
        const auth = request.headers.get("Authorization") || "";
        if (auth !== "Bearer " + env.ADMIN_KEY && request.headers.get("x-admin-key") !== env.ADMIN_KEY) return json({ error: "Unauthorized" }, 401, cors);
        return json({
          ok: true,
          fingerprint: CONFIG.contentFingerprint,
          destinations: { staffWhatsapp: !!CONFIG.staffWhatsapp, handoffWebhook: !!env.HANDOFF_WEBHOOK_URL },
          rateLimit: { required: rateLimitRequired(env), binding: !!env.CHAT_RATE_LIMITER, perMinute: Number(env.CHAT_RATE_LIMIT_PER_MINUTE) || 12 },
          allowedOrigins: allowedOrigins(env)
        }, 200, cors);
      }
      return new Response("Not found", { status: 404, headers: cors });
    } catch (err) {
      console.log("Worker error", String((err && err.message) || err));
      return json({ error: "Request failed" }, 500, cors);
    }
  }
};

function parseJson(raw) {
  try { return JSON.parse(raw); } catch (e) { return null; }
}

async function readText(request, max) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > max) return null;
  const text = await request.text();
  return text.length > max ? null : text;
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGIN || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

function rateLimitRequired(env) {
  return String(env.REQUIRE_RATE_LIMIT || "").toLowerCase() === "true";
}

function originAllowed(request, env) {
  const allowed = allowedOrigins(env);
  if (!allowed.length) return true;
  const origin = request.headers.get("Origin");
  return !origin || allowed.indexOf(origin) !== -1;
}

function corsHeaders(request, env) {
  const allowed = allowedOrigins(env);
  const origin = request.headers.get("Origin");
  const allowOrigin = !allowed.length ? "*" : origin && allowed.indexOf(origin) !== -1 ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin"
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ "Content-Type": "application/json" }, headers || {}) });
}

function verifyWebhook(url, env) {
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && token && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge || "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

async function verifySignature(raw, header, secret) {
  if (!header || header.indexOf("sha256=") !== 0) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const hex = Array.from(new Uint8Array(signature)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  const expected = "sha256=" + hex;
  if (header.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

async function allowChat(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const limit = Math.max(1, Number(env.CHAT_RATE_LIMIT_PER_MINUTE) || 12);
  if (env.CHAT_RATE_LIMITER) {
    try {
      const result = await env.CHAT_RATE_LIMITER.limit({ key: ip });
      if (!result.success) return false;
    } catch (e) {
      console.log("Rate limiter binding failed", String(e));
      if (rateLimitRequired(env)) return false;
    }
  }
  const bucket = ip + ":" + Math.floor(Date.now() / 60000);
  const count = rateBuckets.get(bucket) || 0;
  if (count >= limit) return false;
  rateBuckets.set(bucket, count + 1);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return true;
}

async function handleWhatsApp(body, env) {
  if (!body || !Array.isArray(body.entry)) return;
  for (const entry of body.entry) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const msg of value.messages || []) {
        const from = msg.from;
        if (!from) continue;
        if (await alreadySeen(env, msg.id)) continue;
        await markRead(env, msg.id);
        if (msg.type !== "text" || !msg.text || !msg.text.body) {
          await sendWhatsApp(env, from, CONFIG.nonTextReply);
          continue;
        }
        const text = String(msg.text.body).slice(0, 2000);
        const lower = text.toLowerCase();
        if (CONFIG.handoffEnabled && CONFIG.handoffPhrases.some(function (p) { return lower.indexOf(p) !== -1; })) {
          const notification = await notifyHandoff(env, from, text);
          await sendWhatsApp(env, from, notification.delivered ? CONFIG.handoffNotifiedReply : CONFIG.handoffReply);
          continue;
        }
        const history = await loadHistory(env, from);
        history.push({ role: "user", content: text });
        let reply = CONFIG.errorReply;
        try {
          reply = (await askAI(history, env)).text;
        } catch (e) {
          console.log("AI error", String(e));
        }
        history.push({ role: "assistant", content: reply });
        await saveHistory(env, from, history);
        await sendWhatsApp(env, from, reply);
      }
    }
  }
}

async function handleWebChat(request, env, cors) {
  const raw = await readText(request, MAX_CHAT_BODY);
  if (raw === null) return json({ error: "Message is too long" }, 413, cors);
  const body = parseJson(raw);
  let source = body && Array.isArray(body.messages) ? body.messages : [];
  if (!source.length && body && typeof body.message === "string") source = [{ role: "user", content: body.message }];
  const messages = source
    .filter(function (m) { return m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"; })
    .slice(-12)
    .map(function (m) { return { role: m.role, content: m.content.slice(0, 2000) }; });
  if (!messages.length) return json({ error: "No messages" }, 400, cors);
  const last = messages[messages.length - 1];
  if (CONFIG.handoffEnabled && last.role === "user" && CONFIG.handoffPhrases.some(function (p) { return last.content.toLowerCase().indexOf(p) !== -1; })) {
    const notification = await notifyHandoff(env, "website visitor", last.content);
    return json({
      reply: notification.delivered ? CONFIG.handoffNotifiedReply : CONFIG.handoffReply,
      handoff: { delivered: notification.delivered, reason: notification.reason }
    }, 200, cors);
  }
  try {
    const out = await askAI(messages, env);
    return json({ reply: out.text, model: out.model }, 200, cors);
  } catch (e) {
    console.log("Chat error", String(e));
    return json({ error: "The concierge is unavailable right now. Please message us on WhatsApp." }, 502, cors);
  }
}

function getKeys(env) {
  return String(env.OPENROUTER_API_KEYS || env.OPENROUTER_API_KEY || "").split(",").map(function (k) { return k.trim(); }).filter(Boolean);
}

async function fetchWithTimeout(url, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, ms || 20000);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function readAI(res) {
  const text = await res.text();
  const contentType = String(res.headers.get("content-type") || "");
  if (contentType.indexOf("text/event-stream") !== -1 || /^data:/m.test(text)) {
    let answer = "";
    let model = "";
    for (const line of text.split(/\\r?\\n/)) {
      if (line.indexOf("data:") !== 0) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const data = JSON.parse(payload);
        const choice = data.choices && data.choices[0];
        if (choice && choice.delta && choice.delta.content) answer += choice.delta.content;
        else if (choice && choice.message && choice.message.content) answer += choice.message.content;
        if (data.model) model = data.model;
      } catch (e) { /* ignore keep-alive and partial events */ }
    }
    if (answer.trim()) return { text: answer.trim(), model: model };
  }
  const data = text ? JSON.parse(text) : {};
  const choice = data && data.choices && data.choices[0];
  const content = choice && choice.message ? String(choice.message.content || "").trim() : "";
  return { text: content, model: data.model || "" };
}

async function askAI(history, env) {
  const keys = getKeys(env);
  if (!keys.length) throw new Error("OPENROUTER_API_KEYS is not set");
  const models = Array.isArray(CONFIG.models) && CONFIG.models.length ? CONFIG.models : ["openrouter/free"];
  const messages = [{ role: "system", content: CONFIG.systemPrompt }].concat(history.slice(-12));
  let lastError = "";
  for (const model of models) {
    for (const key of keys) {
      let res;
      try {
        res = await fetchWithTimeout(OPENROUTER, {
          method: "POST",
          headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "HTTP-Referer": CONFIG.siteUrl, "X-Title": CONFIG.siteName + " concierge" },
          body: JSON.stringify({ model: model, messages: messages, temperature: CONFIG.temperature, max_tokens: CONFIG.maxTokens })
        }, 25000);
      } catch (e) {
        lastError = model + ": network error";
        break;
      }
      if (res.ok) {
        try {
          const out = await readAI(res);
          if (out.text) return { text: out.text, model: out.model || model };
          lastError = model + ": empty reply";
        } catch (e) {
          lastError = model + ": invalid response";
        }
        break;
      }
      lastError = model + ": HTTP " + res.status;
      if ([401, 402, 403, 429].indexOf(res.status) !== -1) continue;
      break;
    }
  }
  throw new Error(lastError || "All models failed");
}

async function sendWhatsApp(env, to, text) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) throw new Error("WhatsApp is not configured");
  const res = await fetchWithTimeout(GRAPH + env.WHATSAPP_PHONE_NUMBER_ID + "/messages", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.WHATSAPP_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: to, type: "text", text: { preview_url: true, body: String(text).slice(0, 4096) } })
  }, 15000);
  if (!res.ok) throw new Error("WhatsApp send failed: HTTP " + res.status);
}

async function notifyHandoff(env, from, text) {
  const channels = [];
  if (CONFIG.staffWhatsapp) {
    try {
      await sendWhatsApp(env, CONFIG.staffWhatsapp, "Guest hand-off from " + from + ":\\n\\n" + text);
      channels.push({ type: "whatsapp", delivered: true });
    } catch (e) {
      console.log("Staff WhatsApp notification failed", String(e));
      channels.push({ type: "whatsapp", delivered: false });
    }
  }
  if (env.HANDOFF_WEBHOOK_URL) {
    try {
      const headers = { "Content-Type": "application/json" };
      if (env.NOTIFY_SECRET) headers["Authorization"] = "Bearer " + env.NOTIFY_SECRET;
      const res = await fetchWithTimeout(env.HANDOFF_WEBHOOK_URL, {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ type: "handoff", from: from, message: text, at: new Date().toISOString() })
      }, 10000);
      if (!res.ok) console.log("Hand-off webhook HTTP " + res.status);
      channels.push({ type: "webhook", delivered: res.ok });
    } catch (e) {
      console.log("Hand-off webhook failed", String(e));
      channels.push({ type: "webhook", delivered: false });
    }
  }
  const delivered = channels.some(function (c) { return c.delivered; });
  return {
    delivered: delivered,
    attempted: channels.length > 0,
    reason: delivered ? "sent" : channels.length ? "delivery_failed" : "no_destination",
    channels: channels
  };
}

async function markRead(env, messageId) {
  if (!messageId || !env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return;
  try {
    await fetchWithTimeout(GRAPH + env.WHATSAPP_PHONE_NUMBER_ID + "/messages", {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.WHATSAPP_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: messageId })
    }, 10000);
  } catch (e) {}
}

async function alreadySeen(env, messageId) {
  if (!messageId) return false;
  const key = "wa-message:" + messageId;
  if (env.HISTORY) {
    try {
      if (await env.HISTORY.get(key)) return true;
      await env.HISTORY.put(key, "1", { expirationTtl: 60 * 60 * 24 });
      return false;
    } catch (e) {}
  }
  if (recentMessages.has(messageId)) return true;
  recentMessages.add(messageId);
  if (recentMessages.size > 2000) recentMessages.clear();
  return false;
}

async function loadHistory(env, from) {
  if (!env.HISTORY) return [];
  try {
    const raw = await env.HISTORY.get("wa:" + from);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter(function (m) { return m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"; }).slice(-12)
      : [];
  } catch (e) {
    return [];
  }
}

async function saveHistory(env, from, history) {
  if (!env.HISTORY) return;
  try {
    await env.HISTORY.put("wa:" + from, JSON.stringify(history.slice(-12)), { expirationTtl: 60 * 60 * 24 * 7 });
  } catch (e) {}
}
`;

function fill(template: string, c: SiteContent) {
  return template
    .split("{name}")
    .join(c.site.name)
    .split("{fullName}")
    .join(c.site.fullName)
    .split("{email}")
    .join(c.site.email)
    .split("{whatsapp}")
    .join(c.site.whatsappDisplay);
}

export function buildWorkerScript(c: SiteContent) {
  const a = c.agent;
  const config = {
    siteName: c.site.fullName,
    siteUrl: c.site.siteUrl,
    models: Array.from(new Set([a.model, ...a.fallbacks].map((m) => m.trim()).filter(Boolean))),
    temperature: a.temperature,
    maxTokens: a.maxTokens,
    systemPrompt: buildSystemPrompt(c),
    contentFingerprint: agentFingerprint(c),
    staffWhatsapp: a.staffWhatsapp.trim(),
    handoffEnabled: a.handoff,
    handoffPhrases: ["real person", "human", "talk to staff", "speak to someone", "staff member", "talk to someone"],
    handoffReply: fill(a.handoffReply, c),
    handoffNotifiedReply: fill(a.handoffNotifiedReply, c),
    nonTextReply: fill(a.nonTextReply, c),
    errorReply: fill(a.errorReply, c),
  };
  return TEMPLATE.replace("__CONFIG__", () => JSON.stringify(config, null, 2)).replace("__DATE__", () => new Date().toISOString().slice(0, 10));
}
