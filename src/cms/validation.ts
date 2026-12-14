import { z } from "zod";
import { CONTENT_VERSION, defaultContent } from "./defaults";
import { mergeDeep } from "./merge";
import { SECTION_TYPES } from "./schema";
import type { Field } from "./schema";
import { isKnownFont } from "./theme";
import type { NavLink, SectionType, SiteContent } from "./types";
import { EMAIL_RE } from "@/lib/forms";

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

const MAX_DEPTH = 16;
const MAX_NODES = 60_000;
const MAX_STRING = 200_000;
const MAX_DATA_URL = 4_000_000;
const MAX_EMBEDDED_TOTAL = 12_000_000;

/** Cheap structural checks that stop malformed documents from silently becoming defaults. */
function structureError(raw: Record<string, unknown>): string | null {
  if (!isRecord(raw.site)) return "The file must contain a site settings object.";
  if (!Array.isArray(raw.pages)) return "The file must contain a pages array.";
  if ("theme" in raw && !isRecord(raw.theme)) return "The theme must be an object.";
  if ("header" in raw && !isRecord(raw.header)) return "The header settings must be an object.";
  if ("footer" in raw && !isRecord(raw.footer)) return "The footer settings must be an object.";
  if ("agent" in raw && !isRecord(raw.agent)) return "The agent settings must be an object.";
  if ("social" in raw && !Array.isArray(raw.social)) return "The social links must be an array.";
  return null;
}

/** Rejects pathological JSON before merging it into defaults (deep recursion, huge blobs, active URLs). */
function safetyError(raw: unknown): string | null {
  let nodes = 0;
  let embeddedTotal = 0;
  const seen = new WeakSet<object>();
  const walk = (value: unknown, depth: number): string | null => {
    if (depth > MAX_DEPTH) return "The file is nested too deeply.";
    if (++nodes > MAX_NODES) return "The file contains too much data.";
    if (typeof value === "string") {
      const head = value.trimStart().toLowerCase();
      const isDataImage = /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(head);
      if (isDataImage) {
        embeddedTotal += value.length;
        if (value.length > MAX_DATA_URL) return "An embedded image is too large.";
        if (embeddedTotal > MAX_EMBEDDED_TOTAL) return "The embedded images take up too much space.";
      }
      if (!isDataImage && value.length > MAX_STRING) return "A text value is unreasonably long.";
      if (head.startsWith("javascript:") || head.startsWith("vbscript:")) return "A link uses an unsafe protocol.";
      if (head.startsWith("data:") && !isDataImage) return "Only embedded PNG, JPEG, WebP or GIF images are allowed.";
      return null;
    }
    if (typeof value === "number" && !Number.isFinite(value)) return "A number is outside the supported range.";
    if (value === null) return "Empty null values are not supported.";
    if (typeof value !== "object") return null;
    if (seen.has(value)) return "Circular data is not supported.";
    seen.add(value);
    const entries = Array.isArray(value) ? value.entries() : Object.entries(value);
    for (const [key, child] of entries) {
      const problem = walk(child, depth + 1);
      if (problem) return typeof key === "string" ? `${problem} (${key})` : problem;
    }
    seen.delete(value);
    return null;
  };
  return walk(raw, 0);
}

const safeUrl = (value: string, allowIdb = false) => {
  const v = value.trim();
  if (!v || v.startsWith("{") || v.startsWith("#") || v.startsWith("/") || v.startsWith("?")) return true;
  if (/^https?:\/\//i.test(v) || /^mailto:/i.test(v) || /^tel:/i.test(v)) return true;
  if (allowIdb && /^idb:[a-z0-9]+$/i.test(v)) return true;
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(v)) return true;
  // Relative paths such as images/hero.jpg are valid; other URI schemes are not.
  return !/^[a-z][a-z0-9+.-]*:/i.test(v);
};

function linksIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((v) => linksIn(v, out));
  } else if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === "string" && /^(?:url|src|image|bookingUrl|siteUrl|ogImage|proxyUrl|backgroundImage)$/i.test(key)) out.push(child);
      else if (child && typeof child === "object") linksIn(child, out);
    }
  }
  return out;
}

function validHttpUrl(value: string) {
  if (!value.trim()) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function colorOk(value: string) {
  return !value || /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([0-9.,%\s/-]+\)|[a-z]{3,20})$/i.test(value.trim());
}

function validatedFields(content: SiteContent): string | null {
  const s = content.site;
  const short: [string, string, number][] = [
    ["site name", s.name, 120],
    ["full site name", s.fullName, 200],
    ["tagline", s.tagline, 300],
    ["email", s.email, 320],
    ["phone", s.phone, 80],
    ["WhatsApp number", s.whatsappNumber, 30],
    ["WhatsApp display", s.whatsappDisplay, 80],
    ["WhatsApp message", s.whatsappMessage, 1000],
    ["address", s.address, 500],
    ["site URL", s.siteUrl, 2048],
    ["booking URL", s.bookingUrl, 2048],
    ["social image", s.ogImage, 2048],
    ["analytics ID", s.analyticsId, 40],
    ["street address", s.streetAddress, 300],
    ["town / municipality", s.addressLocality, 200],
    ["region / province", s.addressRegion, 200],
    ["postal code", s.postalCode, 30],
    ["country code", s.addressCountry, 10],
  ];
  for (const [label, value, max] of short) {
    if (value.length > max) return `The ${label} is too long.`;
  }
  const a = content.agent;
  if (a.name.length > 100 || a.model.length > 200 || a.proxyUrl.length > 2048) return "An agent setting is too long.";
  if (a.fallbacks.length > 12 || a.fallbacks.some((m) => m.length > 200)) return "An agent fallback model is too long.";
  if (a.staffWhatsapp && !/^\d{7,15}$/.test(a.staffWhatsapp)) return "The staff WhatsApp number must contain 7–15 digits, without spaces or +.";
  if (a.proxyUrl && !validHttpUrl(a.proxyUrl)) return "The public chat endpoint must be a valid http(s) URL.";
  if (a.persona.length > 20_000 || a.extraKnowledge.length > 100_000) return "The agent knowledge is too long.";
  for (const key of ["greeting", "subtitle", "launcherLabel", "handoffLabel", "handoffReply", "handoffNotifiedReply", "nonTextReply", "errorReply"] as const) {
    if (a[key].length > 3000) return `The agent ${key} is too long.`;
  }
  if (a.quickReplies.length > 20 || a.quickReplies.some((q) => q.length > 500)) return "Too many or overly long quick replies.";
  if (a.temperature < 0 || a.temperature > 2) return "Agent temperature must be between 0 and 2.";
  if (a.maxTokens < 16 || a.maxTokens > 4000) return "Agent reply length must be between 16 and 4000 tokens.";

  for (const [key, value] of Object.entries(content.theme.colors)) {
    if (!colorOk(value)) return `The theme colour “${key}” is not a valid CSS colour.`;
  }
  if (!colorOk(content.theme.buttons.primary) || !colorOk(content.theme.buttons.primaryText)) return "A theme button colour is not valid.";
  if (![content.theme.fonts.heading, content.theme.fonts.body].every((f) => /^[a-z0-9 ]{2,50}$/i.test(f) && isKnownFont(f))) return "A theme font is not in the available font list.";
  if (content.theme.fonts.headingWeight < 100 || content.theme.fonts.headingWeight > 900) return "The heading font weight is not valid.";
  if (content.theme.fonts.headingScale < 0.5 || content.theme.fonts.headingScale > 2 || content.theme.fonts.bodyScale < 0.5 || content.theme.fonts.bodyScale > 2) {
    return "A font scale is outside the supported range.";
  }
  if (content.theme.layout.container < 600 || content.theme.layout.container > 2400) return "The layout width is outside the supported range.";
  if (content.theme.layout.spacing < 0.5 || content.theme.layout.spacing > 2) return "The layout spacing is outside the supported range.";
  if (content.theme.layout.imageRadius < 0 || content.theme.layout.imageRadius > 200) return "The image radius is outside the supported range.";

  if (s.analyticsId && !/^G-[A-Z0-9]{4,20}$/i.test(s.analyticsId)) return "The analytics ID must look like G-XXXXXXXXXX, or be empty.";
  if (s.email && !EMAIL_RE.test(s.email)) return "The enquiries email address is not valid.";
  if (s.whatsappNumber && !/^\d{7,15}$/.test(s.whatsappNumber)) return "The WhatsApp number must contain 7–15 digits, without spaces or +.";
  if (s.siteUrl && !validHttpUrl(s.siteUrl)) return "The website address must be a valid http(s) URL.";
  if (s.ogImage && !validHttpUrl(s.ogImage) && !s.ogImage.startsWith("idb:") && !/^data:image\//.test(s.ogImage)) return "The social sharing image must be a valid http(s) URL.";
  if (s.bookingUrl && !validHttpUrl(s.bookingUrl) && !s.bookingUrl.startsWith("{") && !s.bookingUrl.startsWith("#")) return "The booking link must be a valid http(s) URL.";
  if (s.inquiryRooms.length > 100 || s.inquiryRooms.some((room) => room.length > 300)) return "There are too many or overly long room options.";

  for (const link of linksIn(content)) {
    if (!safeUrl(link, true)) return `A link uses an unsupported or unsafe address: ${link.slice(0, 80)}`;
  }
  if (content.pages.length > 200) return "The content contains too many pages.";
  for (const page of content.pages) {
    if (page.title.length > 300 || page.seoTitle.length > 300 || page.seoDescription.length > 1000) return `The settings for “${page.title || page.slug}” are too long.`;
    if (page.sections.length > 300) return "A page contains too many sections.";
  }
  return null;
}

function fieldSample(field: Field): unknown {
  switch (field.kind) {
    case "heading":
      return undefined;
    case "list": {
      // Use every editor field, not just the defaults of a newly-added row:
      // optional fields such as button icons must also be type-checked.
      if (!field.fields?.length && field.newItem) return [field.newItem()];
      const item: Record<string, unknown> = {};
      for (const child of field.fields ?? []) {
        const sample = fieldSample(child);
        if (sample !== undefined) item[child.key] = sample;
      }
      return [item];
    }
    case "strings":
      return [""];
    case "image":
      return { src: "", alt: "", w: 0, h: 0, pos: "", caption: "" };
    case "images":
      return [{ src: "", alt: "", w: 0, h: 0, pos: "", caption: "" }];
    case "group": {
      const group: Record<string, unknown> = {};
      for (const child of field.fields ?? []) {
        const sample = fieldSample(child);
        if (sample !== undefined) group[child.key] = sample;
      }
      return group;
    }
    case "toggle":
      return false;
    case "number":
    case "range":
      return 0;
    case "select":
      return field.num ? 0 : "";
    default:
      return "";
  }
}

/**
 * Section data has a different shape for every section type. Check the fields that
 * the admin can create so a malformed import cannot turn a list into an object (or
 * a text value into a nested structure) and crash the public renderer.
 */
function sectionShapeError(value: unknown, sample: unknown, path: string): string | null {
  if (Array.isArray(sample)) {
    if (!Array.isArray(value)) return `${path} must be a list.`;
    if (!sample.length) return null;
    for (let i = 0; i < value.length; i++) {
      const problem = sectionShapeError(value[i], sample[0], `${path}[${i}]`);
      if (problem) return problem;
    }
    return null;
  }
  if (isRecord(sample)) {
    if (!isRecord(value)) return `${path} must be an object.`;
    for (const [key, childSample] of Object.entries(sample)) {
      if (!(key in value)) continue;
      const problem = sectionShapeError(value[key], childSample, `${path}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  if (typeof sample === "string" && typeof value !== "string") return `${path} must be text.`;
  if (typeof sample === "number" && (typeof value !== "number" || !Number.isFinite(value))) return `${path} must be a number.`;
  if (typeof sample === "boolean" && typeof value !== "boolean") return `${path} must be true or false.`;
  return null;
}

const sectionTypeSchema = z.enum(Object.keys(SECTION_TYPES) as [SectionType, ...SectionType[]]);

const imageSchema = z
  .object({
    src: z.string(),
    alt: z.string().default(""),
    w: z.number().finite().optional(),
    h: z.number().finite().optional(),
    pos: z.string().optional(),
    caption: z.string().optional(),
  });

const navLinkSchema: z.ZodType<NavLink> = z.lazy(() =>
  z.object({
    label: z.string(),
    url: z.string(),
    description: z.string().optional(),
    children: z.array(navLinkSchema).optional(),
  }).strip(),
);

const siteSchema = z
  .object({
    name: z.string(),
    fullName: z.string(),
    tagline: z.string(),
    email: z.string(),
    phone: z.string(),
    whatsappNumber: z.string(),
    whatsappDisplay: z.string(),
    whatsappMessage: z.string(),
    address: z.string(),
    streetAddress: z.string(),
    addressLocality: z.string(),
    addressRegion: z.string(),
    postalCode: z.string(),
    addressCountry: z.string(),
    bookingUrl: z.string(),
    siteUrl: z.string(),
    ogImage: z.string(),
    bookingChannels: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        url: z.string(),
        note: z.string().optional(),
        enabled: z.boolean(),
        verified: z.boolean(),
      }),
    ),
    analyticsId: z.string(),
    inquiryRooms: z.array(z.string()),
  });

const themeSchema = z
  .object({
    colors: z
      .object({
        ivory: z.string(),
        shell: z.string(),
        sand: z.string(),
        stone: z.string(),
        line: z.string(),
        ink: z.string(),
        muted: z.string(),
        espresso: z.string(),
        "espresso-deep": z.string(),
        forest: z.string(),
        "forest-deep": z.string(),
        clay: z.string(),
        bark: z.string(),
      }),
    fonts: z
      .object({
        heading: z.string(),
        body: z.string(),
        headingWeight: z.number().finite(),
        headingScale: z.number().finite(),
        bodyScale: z.number().finite(),
        headingUppercase: z.boolean(),
      }),
    buttons: z
      .object({
        shape: z.enum(["square", "soft", "rounded", "pill"]),
        uppercase: z.boolean(),
        tracking: z.number().finite(),
        weight: z.number().finite(),
        size: z.enum(["sm", "md", "lg"]),
        primary: z.string(),
        primaryText: z.string(),
        shadow: z.boolean(),
      }),
    layout: z
      .object({
        container: z.number().finite(),
        spacing: z.number().finite(),
        imageRadius: z.number().finite(),
        animations: z.boolean(),
      }),
  });

const headerSchema = z
  .object({
    logo: imageSchema,
    showLogoImage: z.boolean(),
    title: z.string(),
    subtitle: z.string(),
    nav: z.array(navLinkSchema),
    book: z.object({ show: z.boolean(), label: z.string(), url: z.string() }),
    transparentOnHero: z.boolean(),
    announcement: z.object({ enabled: z.boolean(), text: z.string(), url: z.string() }),
  });

const footerSchema = z
  .object({
    about: z.string(),
    showContactDetails: z.boolean(),
    showSocial: z.boolean(),
    contactForm: z.object({ show: z.boolean(), title: z.string(), text: z.string() }),
    newsletter: z.object({ show: z.boolean(), title: z.string(), text: z.string() }),
    columns: z.array(
      z.object({
        title: z.string(),
        links: z.array(z.object({ label: z.string(), url: z.string() })),
      }),
    ),
    copyright: z.string(),
    bottomLink: z.object({ label: z.string(), url: z.string() }),
  });

const agentSchema = z
  .object({
    enabled: z.boolean(),
    name: z.string(),
    subtitle: z.string(),
    greeting: z.string(),
    launcherLabel: z.string(),
    quickReplies: z.array(z.string()),
    persona: z.string(),
    useSiteKnowledge: z.boolean(),
    extraKnowledge: z.string(),
    model: z.string(),
    fallbacks: z.array(z.string()),
    temperature: z.number().finite(),
    maxTokens: z.number().finite(),
    proxyUrl: z.string(),
    handoff: z.boolean(),
    handoffLabel: z.string(),
    staffWhatsapp: z.string(),
    handoffReply: z.string(),
    handoffNotifiedReply: z.string(),
    nonTextReply: z.string(),
    errorReply: z.string(),
  });

const sectionSchema = z
  .object({
    id: z.string().min(1),
    type: sectionTypeSchema,
    hidden: z.boolean().optional(),
    anchor: z.string().optional(),
    tone: z.enum(["ivory", "shell", "espresso", "deep", "forest"]).optional(),
    spacing: z.enum(["normal", "compact", "flush"]).optional(),
    data: z.record(z.string(), z.unknown()),
  });

const pageSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().startsWith("/"),
    title: z.string(),
    seoTitle: z.string(),
    seoDescription: z.string(),
    sections: z.array(sectionSchema),
  });

const contentSchema = z
  .object({
    version: z.number().finite(),
    updatedAt: z.string(),
    site: siteSchema,
    theme: themeSchema,
    header: headerSchema,
    footer: footerSchema,
    social: z.array(z.object({ icon: z.string(), label: z.string(), url: z.string() })),
    pages: z.array(pageSchema).min(1, "Add at least one page."),
    agent: agentSchema,
  });

/**
 * Fills defaults into array-held objects too. This is what lets older published
 * files gain fields added to page settings, sections and the agent later on.
 */
function prepare(raw: unknown): unknown {
  const merged = mergeDeep(defaultContent(), raw) as SiteContent;
  if (!isRecord(raw) || !Array.isArray(raw.pages)) return merged;

  merged.pages = raw.pages.map((page) => {
    if (!isRecord(page)) return page;
    const title = typeof page.title === "string" ? page.title : "";
    const preparedPage: Record<string, unknown> = {
      ...page,
      seoTitle: typeof page.seoTitle === "string" ? page.seoTitle : title,
      seoDescription: typeof page.seoDescription === "string" ? page.seoDescription : "",
    };
    if (!Array.isArray(page.sections)) return preparedPage;
    preparedPage.sections = page.sections.map((section) => {
      if (!isRecord(section) || typeof section.type !== "string" || !(section.type in SECTION_TYPES) || !isRecord(section.data)) return section;
      const def = SECTION_TYPES[section.type as SectionType];
      return { ...section, data: mergeDeep(def.create(), section.data) };
    });
    return preparedPage;
  }) as SiteContent["pages"];
  return merged;
}

function checkIds(pages: SiteContent["pages"]): string | null {
  const pageIds = new Set<string>();
  const slugs = new Set<string>();
  const sectionIds = new Set<string>();
  const idPattern = /^[a-z0-9][a-z0-9_-]*$/i;
  const slugPattern = /^\/(?:[a-z0-9]+(?:[-/][a-z0-9]+)*)?$/i;
  let hasHome = false;
  for (const page of pages) {
    if (!idPattern.test(page.id) || page.id.length > 128) return "A page has an invalid ID.";
    if (!slugPattern.test(page.slug) || page.slug.length > 200) return `The page address “${page.slug.slice(0, 80)}” is not valid.`;
    if (pageIds.has(page.id)) return `Two pages use the same ID “${page.id}”.`;
    if (slugs.has(page.slug)) return `Two pages use the same address “${page.slug}”.`;
    pageIds.add(page.id);
    slugs.add(page.slug);
    if (page.slug === "/") hasHome = true;
    for (const section of page.sections) {
      if (!idPattern.test(section.id) || section.id.length > 128) return "A section has an invalid ID.";
      if (sectionIds.has(section.id)) return `Two sections use the same ID “${section.id}”.`;
      sectionIds.add(section.id);
      if (section.anchor && (section.anchor.length > 120 || /[\s?#]/.test(section.anchor))) return `A section anchor “${section.anchor.slice(0, 80)}” is not valid.`;
    }
  }
  return hasHome ? null : "The content must include a home page at “/”.";
}

export type NormalizeResult = { content: SiteContent | null; error?: string };

/** Validates untrusted imports/published JSON and upgrades older content with current defaults. */
export function normalizeContent(raw: unknown): NormalizeResult {
  if (!isRecord(raw)) return { content: null, error: "The file must contain a JSON object." };
  const structure = structureError(raw);
  if (structure) return { content: null, error: structure };
  const safety = safetyError(raw);
  if (safety) return { content: null, error: safety };
  const parsed = contentSchema.safeParse(prepare(raw));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.join(".") : "content";
    return { content: null, error: `Invalid ${where}: ${issue?.message ?? "unrecognised data"}` };
  }
  const idError = checkIds(parsed.data.pages);
  if (idError) return { content: null, error: idError };
  for (const page of parsed.data.pages) {
    for (const section of page.sections) {
      const def = SECTION_TYPES[section.type];
      const factory = def.create();
      const fields = new Map(def.fields.filter((field) => field.kind !== "heading").map((field) => [field.key, field]));
      for (const [key, value] of Object.entries(section.data)) {
        const field = fields.get(key);
        const sample = field ? fieldSample(field) : factory[key];
        if (sample === undefined) continue;
        const shape = sectionShapeError(value, sample, `Section “${section.type}” field “${key}”`);
        if (shape) return { content: null, error: shape };
      }
    }
  }
  const content = parsed.data as unknown as SiteContent;
  const fields = validatedFields(content);
  if (fields) return { content: null, error: fields };
  content.version = CONTENT_VERSION;
  return { content };
}

/** Backwards-compatible helper used when loading drafts and published content. */
export function migrate(raw: unknown): SiteContent | null {
  return normalizeContent(raw).content;
}
