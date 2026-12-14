import type { SiteContent } from "./types";

function hash(text: string) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619);
    h2 = Math.imul(h2 ^ code, 2246822507);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/** Fingerprint of everything that affects the public site, ignoring the timestamp itself. */
export function siteFingerprint(content: SiteContent) {
  const { updatedAt: _updatedAt, ...rest } = content;
  return hash(JSON.stringify(rest));
}

/** Fingerprint of everything embedded in the generated Cloudflare worker. */
export function agentFingerprint(content: SiteContent) {
  return hash(JSON.stringify({ site: content.site, agent: content.agent, pages: content.pages }));
}
