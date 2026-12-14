import { describe, expect, it } from "vitest";
import { buildWorkerScript } from "@/agent/worker";
import { defaultContent } from "@/cms/defaults";
import { agentFingerprint } from "@/cms/fingerprint";

type WorkerModule = {
  fetch(request: Request, env: Record<string, any>): Promise<Response>;
};

function loadWorker(content = defaultContent()): WorkerModule {
  const code = buildWorkerScript(content).replace("export default", "module.exports =");
  type RawWorker = { fetch(request: Request, env: Record<string, any>, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> };
  const module = { exports: {} as RawWorker };
  new Function("module", "exports", "require", code)(module, module.exports, require);
  const fetchWorker = module.exports.fetch.bind(module.exports);
  return {
    fetch: (request, env) => fetchWorker(request, env, { waitUntil: () => undefined }),
  };
}

const env = {
  OPENROUTER_API_KEYS: "test-key",
  WHATSAPP_TOKEN: "token",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_VERIFY_TOKEN: "verify",
  WHATSAPP_APP_SECRET: "app-secret",
  ADMIN_KEY: "admin-secret",
  ALLOWED_ORIGIN: "https://example.com",
};

async function signedRequest(body: string, secret = "app-secret") {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return new Request("https://worker.example/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${hex}` },
    body,
  });
}

describe("generated WhatsApp / chat worker", () => {
  it("is valid JavaScript and embeds settings safely", () => {
    const content = structuredClone(defaultContent());
    content.agent.persona = "Cost $& and $` and $' all stay literal in the worker";
    content.site.name = "Cayo's $& Resort";
    const code = buildWorkerScript(content);
    expect(code).not.toContain("__CONFIG__");
    expect(() => new Function(code.replace("export default", "module.exports ="))).not.toThrow();
    expect(code).toContain("Cost $& and $` and $' all stay literal");
    expect(code).toContain("Cayo's $& Resort");
    content.site.email = "stay@example.com";
    content.pages[0].sections[0].data.lead = "Write to {email} before you arrive.";
    expect(buildWorkerScript(content)).toContain("Write to stay@example.com before you arrive.");
    expect(agentFingerprint(content)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("rejects unsigned WhatsApp webhook messages before parsing them", async () => {
    const worker = loadWorker();
    const payload = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: "1555", type: "text", text: { body: "hi" } }] } }] }] });
    const unsigned = await worker.fetch(new Request("https://worker.example/webhook", { method: "POST", body: payload }), env);
    expect(unsigned.status).toBe(401);

    const bad = await worker.fetch(
      new Request("https://worker.example/webhook", { method: "POST", headers: { "x-hub-signature-256": "sha256=deadbeef" }, body: payload }),
      env,
    );
    expect(bad.status).toBe(401);
  });

  it("accepts a correctly signed webhook and blocks forged chat origins", async () => {
    const worker = loadWorker();
    const body = JSON.stringify({ entry: [{ changes: [{ value: {} }] }] });
    const ok = await worker.fetch(await signedRequest(body), env);
    expect(ok.status).toBe(200);

    const blocked = await worker.fetch(new Request("https://worker.example/chat", { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" }), env);
    expect(blocked.status).toBe(403);

    const allowed = await worker.fetch(
      new Request("https://worker.example/chat", {
        method: "POST",
        headers: { origin: "https://example.com", "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
      }),
      { ...env, OPENROUTER_API_KEYS: "" },
    );
    expect(allowed.status).toBe(502);
  });

  it("requires the rate limit binding in production and enforces it", async () => {
    const worker = loadWorker();
    const request = () =>
      new Request("https://worker.example/chat", {
        method: "POST",
        headers: { origin: "https://example.com", "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
      });
    const missing = await worker.fetch(request(), { ...env, REQUIRE_RATE_LIMIT: "true" });
    expect(missing.status).toBe(503);

    let calls = 0;
    const rateLimited = await worker.fetch(request(), {
      ...env,
      REQUIRE_RATE_LIMIT: "true",
      CHAT_RATE_LIMITER: { limit: async () => ({ success: ++calls <= 1 }) },
      OPENROUTER_API_KEYS: "",
    });
    expect(rateLimited.status).toBe(502);
    const second = await worker.fetch(request(), {
      ...env,
      REQUIRE_RATE_LIMIT: "true",
      CHAT_RATE_LIMITER: { limit: async () => ({ success: ++calls <= 1 }) },
      OPENROUTER_API_KEYS: "",
    });
    expect(second.status).toBe(429);
  });

  it("streams OpenRouter SSE replies and falls back to the next model", async () => {
    const content = structuredClone(defaultContent());
    content.agent.model = "primary/model";
    content.agent.fallbacks = ["backup/model"];
    const worker = loadWorker(content);
    const requests: { url: string; body: any }[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (!url.includes("openrouter.ai")) return new Response("{}", { status: 200 });
      requests.push({ url, body: JSON.parse(String(init?.body)) });
      if (requests.length === 1) return new Response("upstream down", { status: 502 });
      const sse = [
        'data: {"choices":[{"delta":{"content":"Hello "}}]}',
        'data: {"choices":[{"delta":{"content":"from Cayo"}}]}',
        "data: [DONE]",
        "",
      ].join("\n\n");
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    try {
      const response = await worker.fetch(
        new Request("https://worker.example/chat", {
          method: "POST",
          headers: { origin: "https://example.com", "content-type": "application/json" },
          body: JSON.stringify({ message: "Tell me about the island" }),
        }),
        env,
      );
      const data = await response.json();
      expect(data.reply).toBe("Hello from Cayo");
      expect(requests).toHaveLength(2);
      expect(requests[0].body.model).toBe("primary/model");
      expect(requests[1].body.model).toBe("backup/model");
      expect(requests[0].body.max_tokens).toBe(500);
      expect(requests[0].body.messages.at(-1).content).toBe("Tell me about the island");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not claim staff were notified when no notification route is configured", async () => {
    const content = structuredClone(defaultContent());
    content.agent.handoffNotifiedReply = "I’ve let the team know — they’ll get back to you as soon as possible.";
    const worker = loadWorker(content);
    const response = await worker.fetch(
      new Request("https://worker.example/chat", {
        method: "POST",
        headers: { origin: "https://example.com", "content-type": "application/json" },
        body: JSON.stringify({ message: "Can I speak to a human?" }),
      }),
      { ...env, OPENROUTER_API_KEYS: "" },
    );
    const data = await response.json();
    expect(data.reply).not.toMatch(/I’ve let the team know/);
    expect(data.handoff.delivered).toBe(false);
    expect(data.handoff.reason).toBe("no_destination");
  });

  it("tracks delivery failures and supports backup staff notifications", async () => {
    const content = structuredClone(defaultContent());
    content.agent.handoffNotifiedReply = "I’ve let the team know — they’ll get back to you as soon as possible.";
    content.agent.staffWhatsapp = "15550001111";
    const worker = loadWorker(content);
    const sent: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      sent.push(String(input));
      if (String(input).includes("graph.facebook.com")) return new Response("no", { status: 500 });
      return new Response("{}", { status: 200 });
    };
    try {
      const response = await worker.fetch(
        new Request("https://worker.example/chat", {
          method: "POST",
          headers: { origin: "https://example.com", "content-type": "application/json" },
          body: JSON.stringify({ message: "Can I speak to a human?" }),
        }),
        { ...env, HANDOFF_WEBHOOK_URL: "https://hooks.example/handoff", NOTIFY_SECRET: "secret", OPENROUTER_API_KEYS: "" },
      );
      const data = await response.json();
      expect(data.handoff.delivered).toBe(true);
      expect(data.reply).toMatch(/I’ve let the team know/);
      expect(sent.some((u) => u.includes("hooks.example"))).toBe(true);
      expect(sent.some((u) => u.includes("graph.facebook.com"))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("requires admin authentication for notification diagnostics", async () => {
    const worker = loadWorker();
    expect((await worker.fetch(new Request("https://worker.example/notifications/status"), env)).status).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request("https://worker.example/notifications/status", { headers: { authorization: "Bearer admin-secret" } }),
          env,
        )
      ).status,
    ).toBe(200);
  });
});
