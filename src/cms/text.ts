import type { SiteSettings } from "./types";

/**
 * Placeholders that can be used in editable copy. They keep contact details and
 * booking links consistent when Admin → Contact & social changes.
 *
 * Supported: {name} {fullName} {tagline} {email} {phone} {whatsapp}
 *            {address} {bookingUrl} {siteUrl}
 */
export function fillSiteText(value: string, site: SiteSettings): string {
  const replacements: [string, string][] = [
    ["{fullName}", site.fullName],
    ["{name}", site.name],
    ["{tagline}", site.tagline],
    ["{email}", site.email],
    ["{phone}", site.phone || site.whatsappDisplay],
    ["{whatsapp}", site.whatsappDisplay || site.whatsappNumber],
    ["{address}", site.address],
    ["{bookingUrl}", site.bookingUrl],
    ["{siteUrl}", site.siteUrl],
  ];
  return replacements.reduce((text, [token, replacement]) => text.split(token).join(replacement), value);
}

const URL_VALUE_KEYS = new Set(["url", "src", "image", "bookingurl", "siteurl", "ogimage", "proxyurl", "backgroundimage"]);
const isUrlValueKey = (key: string) => URL_VALUE_KEYS.has(key.toLowerCase()) || /(?:url|src)$/i.test(key);

/** Deep-copies section data while replacing placeholders in human-readable fields only. */
export function fillSectionData<T>(value: T, site: SiteSettings, key = ""): T {
  if (typeof value === "string") return (isUrlValueKey(key) ? value : fillSiteText(value, site)) as T;
  if (Array.isArray(value)) return value.map((item) => fillSectionData(item, site, key)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) out[childKey] = fillSectionData(child, site, childKey);
    return out as T;
  }
  return value;
}
