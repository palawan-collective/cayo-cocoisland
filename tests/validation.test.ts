import { describe, expect, it } from "vitest";
import { defaultContent } from "@/cms/defaults";
import { SECTION_TYPES } from "@/cms/schema";
import { normalizeContent } from "@/cms/validation";
import { findPage, setPageSlug } from "@/cms/ops";
import { applyTheme } from "@/cms/theme";
import type { SiteContent } from "@/cms/types";

function clone(): SiteContent {
  return structuredClone(defaultContent());
}

describe("content validation", () => {
  it("accepts the factory content and normalizes it", () => {
    const result = normalizeContent(clone());
    expect(result.content).not.toBeNull();
    expect(result.content!.pages.length).toBeGreaterThan(1);
  });

  it("does not mutate the input while normalizing", () => {
    const content = clone();
    content.site.name = "  Updated Island  ";
    const result = normalizeContent(content);
    expect(result.content!.site.name).toBe("  Updated Island  ");
    expect(content.site.name).toBe("  Updated Island  ");
    expect(result.content).not.toBe(content);
  });

  it("rejects corrupt imports instead of allowing undefined pages and sections", () => {
    const evil = { site: null, pages: [{ id: 3, slug: null, sections: "not-an-array" }] };
    const result = normalizeContent(evil);
    expect(result.content).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("rejects duplicate page slugs and repairs duplicate section ids", () => {
    const content = clone();
    content.pages[1].slug = content.pages[0].slug;
    const bad = normalizeContent(content);
    expect(bad.content).toBeNull();
    expect(bad.error).toMatch(/same address/);

    const same = clone();
    same.pages[1].sections.push({ ...same.pages[0].sections[0], id: same.pages[0].sections[0].id });
    const rejected = normalizeContent(same);
    expect(rejected.content).toBeNull();
    expect(rejected.error).toMatch(/same ID/);
  });

  it("stops recursive nesting, nested arrays, bad URLs and oversized strings", () => {
    const evil = clone() as any;
    evil.site.name = "x".repeat(2000);
    evil.site.siteUrl = "javascript:alert(1)";
    evil.pages[0].sections[0].data.obj = { a: { b: { c: { d: { e: { f: 1 } } } } } };
    let deep: unknown = "bottom";
    for (let i = 0; i < 25; i++) deep = [deep];
    evil.pages[0].sections[0].data.deep = deep;
    const bad = normalizeContent(evil);
    expect(bad.content).toBeNull();

    const content = clone();
    content.site.siteUrl = "https://example.com/x?y=1";
    const ok = normalizeContent(content);
    expect(ok.content).not.toBeNull();
  });

  it("normalizes page slugs with unique values", () => {
    const content = clone();
    const home = findPage(content, content.pages[0].id)!;
    const other = content.pages[1];
    const result = setPageSlug(content, other.id, home.slug);
    expect(result).not.toBe(home.slug);
    expect(content.pages.filter((p) => p.slug === home.slug)).toHaveLength(1);
  });
});

describe("theme", () => {
  it("rejects CSS injection in admin theme tokens", () => {
    const content = clone();
    content.theme.colors.ink = "red; } body { display:none";
    const result = normalizeContent(content);
    expect(result.content).toBeNull();

    document.documentElement.removeAttribute("style");
    applyTheme({ ...clone().theme, colors: { ...clone().theme.colors, ink: "red; } body { display:none" } });
    expect(document.documentElement.style.getPropertyValue("--color-ink")).not.toContain("display:none");
  });
});

describe("section and settings safety", () => {
  it("rejects malformed editor-created list items before they reach React", () => {
    const content = clone();
    content.pages[0].sections[0].data.stats = [{ label: "Guests", value: { nested: "object" } }];
    const result = normalizeContent(content);
    expect(result.content).toBeNull();
    expect(result.error).toMatch(/stats/);
  });

  it("rejects invalid page addresses and malformed section fields", () => {
    const badSlug = clone();
    badSlug.pages[1].slug = "#/not-a-clean-path";
    expect(normalizeContent(badSlug).content).toBeNull();

    const badButtons = clone();
    const hero = badButtons.pages[0].sections.find((section) => section.type === "hero")!;
    hero.data.buttons = { label: "not a list" };
    expect(normalizeContent(badButtons).content).toBeNull();

    const badOptionalButtonField = clone();
    const heroWithButton = badOptionalButtonField.pages[0].sections.find((section) => section.type === "hero")!;
    heroWithButton.data.buttons = [{ label: "Book", url: "#/", variant: "primary", newTab: { bad: true } }];
    expect(normalizeContent(badOptionalButtonField).content).toBeNull();
  });

  it("rejects invalid contact and agent settings", () => {
    const badEmail = clone();
    badEmail.site.email = "not-an-email";
    expect(normalizeContent(badEmail).content).toBeNull();
    badEmail.site.email = "guest@example.com?bcc=attacker@evil.example";
    expect(normalizeContent(badEmail).content).toBeNull();

    const badStaff = clone();
    badStaff.agent.staffWhatsapp = "+63 956 912 7483";
    expect(normalizeContent(badStaff).content).toBeNull();

    const badProxy = clone();
    badProxy.agent.proxyUrl = "javascript:alert(1)";
    expect(normalizeContent(badProxy).content).toBeNull();
  });
});

describe("section field shapes", () => {
  it("accepts the shape of every factory and editor-defined list/group field", () => {
    const result = normalizeContent(defaultContent());
    expect(result.error).toBeUndefined();
    for (const [type, def] of Object.entries(SECTION_TYPES)) {
      const section = def.create();
      const data = section as Record<string, unknown>;
      for (const field of def.fields) {
        if (field.kind === "heading") continue;
        if (field.newItem) data[field.key] = [field.newItem()];
        else if (field.kind === "list" && field.fields) {
          data[field.key] = [Object.fromEntries(field.fields.filter((child) => child.kind !== "heading" && child.key).map((child) => [child.key, child.kind === "toggle" ? false : child.kind === "number" || child.kind === "range" ? 0 : ""]))];
        }
      }
      const content = clone();
      content.pages[0].sections = [{ id: "shape-test", type: type as never, data }];
      const checked = normalizeContent(content);
      expect(checked.error, `${type} factory shape`).toBeUndefined();
    }
  });
});
