import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultContent } from "@/cms/defaults";
import { exportContent, importContent } from "@/admin/publish";
import { mediaDb } from "@/cms/idb";

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  // jsdom does not decode images; imports should still complete with an unknown size.
  class StubImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(_value: string) {
      queueMicrotask(() => this.onerror?.());
    }
  }
  globalThis.Image = StubImage as unknown as typeof Image;
});

describe("site export and import", () => {
  it("preserves admin settings and agent settings", async () => {
    const content = structuredClone(defaultContent());
    content.site.name = "Updated Island Name";
    content.site.tagline = "A new tagline";
    content.agent.greeting = "Welcome to the updated site";
    content.agent.model = "openai/gpt-4o-mini";
    const blob = await exportContent(content);
    const raw = JSON.parse(await blob.text());
    expect(raw.site.name).toBe("Updated Island Name");
    expect(raw.agent.greeting).toBe("Welcome to the updated site");
    expect(raw.agent.model).toBe("openai/gpt-4o-mini");
    expect(raw.updatedAt).not.toBe(content.updatedAt);
    const parsed = await importContent(await blob.text());
    expect(parsed.site.name).toBe("Updated Island Name");
    expect(parsed.agent.model).toBe("openai/gpt-4o-mini");
  });

  it("embeds uploaded images and restores them to the media library", async () => {
    const pixelBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (c) => c.charCodeAt(0));
    const imageId = "testpixel";
    await mediaDb.put({
      id: imageId,
      name: "pixel.png",
      type: "image/png",
      size: pixelBytes.length,
      w: 1,
      h: 1,
      created: Date.now(),
      blob: new window.Blob([pixelBytes], { type: "image/png" }),
    });

    const content = structuredClone(defaultContent());
    content.pages[0].sections[0].data.image = { src: `idb:${imageId}`, alt: "Test pixel" };
    vi.spyOn(mediaDb, "get").mockResolvedValue({
      id: imageId,
      name: "pixel.png",
      type: "image/png",
      size: pixelBytes.length,
      w: 1,
      h: 1,
      created: Date.now(),
      blob: new window.Blob([pixelBytes], { type: "image/png" }),
    });
    const exported = await exportContent(content);
    expect(exported.type).toBe("application/json");
    const text = await exported.text();
    expect(text).not.toContain("idb:testpixel");
    expect(text).toContain("data:image/png;base64,");

    vi.restoreAllMocks();
    const parsed = await importContent(text);
    const restored = (parsed.pages[0].sections[0].data.image as { src: string }).src;
    expect(restored).toMatch(/^idb:[a-z0-9]+$/);
    expect(restored).not.toBe(`idb:${imageId}`);
    const record = await mediaDb.get(restored.slice(4));
    expect(record?.id).toBe(restored.slice(4));
    expect(record?.type).toBe("image/png");
  });

  it("fails instead of silently exporting missing media", async () => {
    const content = structuredClone(defaultContent());
    content.pages[0].sections[0].data.image = { src: "idb:doesnotexist", alt: "Missing" };
    await expect(exportContent(content)).rejects.toThrow(/missing from this browser|media library/i);
  });

  it("rejects malformed, tampered, and invalid content without replacing existing state", async () => {
    const content = structuredClone(defaultContent());
    const valid = await (await exportContent(content)).text();
    await expect(importContent("not json")).rejects.toThrow(/JSON/);
    await expect(importContent("{}")).rejects.toThrow();
    const tampered = valid.replace('"name": "Cayo Coco"', '"name": null');
    expect(tampered).not.toBe(valid);
    await expect(importContent(tampered)).rejects.toThrow(/invalid|expected|not supported/i);
  });

  it("keeps embedded raster images but rejects active SVG payloads", async () => {
    const content = structuredClone(defaultContent());
    content.pages[0].sections[0].data.image = { src: "data:image/png;base64," + "A".repeat(1000), alt: "Embedded" };
    const exported = await (await exportContent(content)).text();
    expect(exported).toContain("data:image/png;base64,");

    const bad = structuredClone(content);
    bad.pages[0].sections[0].data.image = { src: "data:image/svg+xml;base64,PHN2Zy8+", alt: "Bad" };
    await expect(importContent(JSON.stringify(bad))).rejects.toThrow(/PNG, JPEG, WebP or GIF/i);
  });

  it("accepts exported embedded images larger than ordinary text fields", async () => {
    const content = structuredClone(defaultContent());
    const dataUrl = "data:image/webp;base64," + "A".repeat(250_000);
    content.pages[0].sections[0].data.image = { src: dataUrl, alt: "Large embedded image" };
    const exported = await (await exportContent(content)).text();
    expect(exported).toContain(dataUrl);
    const imported = await importContent(exported);
    const restored = (imported.pages[0].sections[0].data.image as { src: string }).src;
    expect(restored).toMatch(/^idb:[a-z0-9]+$/);
  });
});

describe("image removal", () => {
  it("keeps a removed image removed through export and re-import", async () => {
    const content = structuredClone(defaultContent());
    content.pages[0].sections[0].data.image = { src: "", alt: "" };
    const exported = JSON.parse(await (await exportContent(content)).text());
    expect(exported.pages[0].sections[0].data.image.src).toBe("");
    const imported = await importContent(JSON.stringify(exported));
    expect((imported.pages[0].sections[0].data.image as { src: string }).src).toBe("");
  });
});
