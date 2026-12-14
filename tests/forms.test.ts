import { afterEach, describe, expect, it, vi } from "vitest";

const fields: [string, string][] = [
  ["Name", "Ada Lovelace"],
  ["Email", "ada@example.com"],
  ["Message", "Island availability"],
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function loadForms() {
  return import("@/lib/forms");
}

describe("form delivery", () => {
  it("reports success only for a real successful provider response", async () => {
    vi.stubEnv("VITE_INQUIRY_ENDPOINT", "https://forms.example.com/inquiry");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { submitForm } = await loadForms();
    const result = await submitForm("inquiry", "Booking inquiry", fields, "hello@example.com");
    expect(result.type).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.Email).toBe("ada@example.com");
    expect(payload.page).toContain("http");
  });

  it("detects provider errors returned with HTTP 200", async () => {
    vi.stubEnv("VITE_CONTACT_ENDPOINT", "https://forms.example.com/contact");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ success: false, message: "Domain is not verified" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const { submitForm } = await loadForms();
    const result = await submitForm("contact", "Website enquiry", fields, "hello@example.com");
    expect(result).toMatchObject({ type: "error", message: "Domain is not verified" });
    if (result.type === "error") expect(result.mailto).toContain("mailto:hello@example.com");
  });

  it("handles HTTP failures, timeouts, and offline errors honestly", async () => {
    vi.stubEnv("VITE_CONTACT_ENDPOINT", "https://forms.example.com/contact");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 429 })));
    let { submitForm } = await loadForms();
    let result = await submitForm("contact", "Website enquiry", fields, "hello@example.com");
    expect(result).toMatchObject({ type: "error", message: expect.stringContaining("429") });

    vi.resetModules();
    vi.stubEnv("VITE_CONTACT_ENDPOINT", "https://forms.example.com/contact");
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          }),
      ),
    );
    ({ submitForm } = await loadForms());
    const pending = submitForm("contact", "Website enquiry", fields, "hello@example.com");
    await vi.advanceTimersByTimeAsync(15_000);
    result = await pending;
    expect(result).toMatchObject({ type: "error", message: expect.stringContaining("too long") });
  });

  it("falls back to a pre-filled email and never silently drops a message", async () => {
    vi.stubEnv("VITE_CONTACT_ENDPOINT", "");
    vi.stubEnv("VITE_FORM_ENDPOINT", "");
    const assign = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, href: "", assign } });
    const { submitForm } = await loadForms();
    const result = await submitForm("contact", "Website enquiry – Ada", fields, "hello@example.com");
    expect(result.type).toBe("handoff");
    if (result.type === "handoff") {
      expect(result.mailto).toContain("mailto:hello@example.com");
      expect(decodeURIComponent(result.mailto)).toContain("Island availability");
    }
  });

  it("passes honeypot values to the provider rather than blocking a legitimate-looking visitor", async () => {
    vi.stubEnv("VITE_NEWSLETTER_ENDPOINT", "https://forms.example.com/newsletter");
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { submitForm } = await loadForms();
    const result = await submitForm("newsletter", "Newsletter subscription", [["Email", "ada@example.com"]], "hello@example.com", "bot text");
    expect(result.type).toBe("sent");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)._gotcha).toBe("bot text");
  });
});
