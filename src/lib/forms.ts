/**
 * Form delivery.
 *
 * Configure a form endpoint at build time (Formspree, Web3Forms, or your own API):
 *
 *   VITE_INQUIRY_ENDPOINT=…    booking inquiries   (falls back to VITE_FORM_ENDPOINT)
 *   VITE_CONTACT_ENDPOINT=…    contact form        (falls back to VITE_FORM_ENDPOINT)
 *   VITE_NEWSLETTER_ENDPOINT=… newsletter sign-ups
 *
 * Without an endpoint we never fake success: the visitor's email app is opened with the message
 * pre-filled to the enquiries address (Admin → Contact) and the UI says so honestly.
 * Never place secret API keys in VITE_* variables — they are public in the bundle.
 */
export type FormKind = "inquiry" | "contact" | "newsletter";

export type SubmitOutcome = { type: "sent" } | { type: "handoff"; mailto: string } | { type: "error"; message: string; mailto: string };

const env = import.meta.env;
const ENDPOINTS: Record<FormKind, string | undefined> = {
  inquiry: env.VITE_INQUIRY_ENDPOINT || env.VITE_FORM_ENDPOINT,
  contact: env.VITE_CONTACT_ENDPOINT || env.VITE_FORM_ENDPOINT,
  newsletter: env.VITE_NEWSLETTER_ENDPOINT,
};
const TIMEOUT_MS = 15_000;

export const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export type FieldList = [label: string, value: string][];

export function mailtoHref(email: string, subject: string, fields: FieldList) {
  const body = fields
    .filter(([, v]) => v.trim())
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n\n");
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Some form providers return HTTP 200 together with an error object. */
function providerError(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { success?: unknown; ok?: unknown; error?: unknown; errors?: unknown; message?: unknown };
  if (d.success === false || d.ok === false) return typeof d.message === "string" ? d.message : "The message service rejected this submission.";
  if (typeof d.error === "string" && d.error) return d.error;
  if (Array.isArray(d.errors) && d.errors.length) return "The message service rejected this submission.";
  return null;
}

async function checkResponse(res: Response): Promise<string | null> {
  if (!res.ok) return `Our message service responded with an error (${res.status}).`;
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return providerError(JSON.parse(text));
  } catch {
    // Plain-text success responses are valid for some form backends.
    return null;
  }
}

export async function submitForm(kind: FormKind, subject: string, fields: FieldList, email: string, honeypot = ""): Promise<SubmitOutcome> {
  const mailto = mailtoHref(email, subject, fields);
  const endpoint = ENDPOINTS[kind];
  if (!endpoint) {
    window.location.href = mailto;
    return { type: "handoff", mailto };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const payload: Record<string, string> = {};
    fields.forEach(([k, v]) => (payload[k] = v));
    // Formspree and several other providers recognise _gotcha as a spam trap.
    if (honeypot) payload._gotcha = honeypot;
    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...payload, _subject: subject, form: kind, page: window.location.href }),
    });
    const problem = await checkResponse(res);
    if (problem) return { type: "error", message: problem, mailto };
    return { type: "sent" };
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "AbortError";
    return {
      type: "error",
      message: timedOut ? "Our message service took too long to respond." : "We couldn't reach our message service — please check your connection.",
      mailto,
    };
  } finally {
    window.clearTimeout(timeout);
  }
}
