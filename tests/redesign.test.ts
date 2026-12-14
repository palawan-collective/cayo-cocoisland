import { describe, expect, it } from "vitest";
import { defaultContent } from "@/cms/defaults";
import { normalizeContent } from "@/cms/validation";

const home = () => defaultContent().pages.find((p) => p.slug === "/")!;

describe("Phase 1 editorial homepage", () => {
  it("keeps the requested section sequence", () => {
    expect(home().sections.map((s) => s.type)).toEqual([
      "hero",
      "split",
      "discover",
      "info",
      "steps",
      "stays",
      "split",
      "showcase",
      "stories",
      "booking",
    ]);
  });

  it("leads with direct booking and the three documented stay highlights", () => {
    const hero = home().sections[0].data;
    expect(hero.buttons[0]).toMatchObject({ label: "Book your stay", url: "{booking}" });
    expect(hero.eyebrow).toContain("Barangonan Island");
    expect(hero.stats.map((s: { label: string }) => s.label)).toEqual(["Full board", "Off-grid", "Private island"]);
    expect(defaultContent().site.bookingUrl).toContain("beds24.com");
  });

  it("provides four editable photographic discovery cards with factual back content", () => {
    const discover = home().sections.find((s) => s.type === "discover")!.data;
    expect(discover.cards.map((c: { title: string }) => c.title)).toEqual(["Accommodation", "Experiences", "Cuisine", "Island Living"]);
    for (const card of discover.cards) {
      expect(card.image.src).toBeTruthy();
      expect(card.backTitle).toBeTruthy();
      expect(card.linkUrl).toMatch(/^#\//);
      expect(card.features.length).toBeGreaterThan(0);
    }
  });

  it("uses real room details without inventing rates", () => {
    const stays = home().sections.find((s) => s.type === "stays")!.data;
    expect(stays.rooms).toHaveLength(3);
    expect(stays.rooms.map((r: { name: string }) => r.name)).toContain("Ocean Suite");
    for (const room of stays.rooms) {
      expect(room.price ?? "").toBe("");
      expect(room.features.length).toBeGreaterThan(0);
    }
  });

  it("does not fabricate guest quotations, names or ratings", () => {
    const stories = home().sections.find((s) => s.type === "stories")!.data;
    expect(stories.items.length).toBeGreaterThan(0);
    for (const story of stories.items) {
      expect(story.quote).toBe("");
      expect(story.name).toBe("");
      expect(story.image.src).toBeTruthy();
    }
  });

  it("keeps unverified OTA links out of the public content", () => {
    const site = defaultContent().site;
    expect(site.bookingChannels.map((c) => c.label)).toEqual(["Booking.com", "Agoda", "Airbnb"]);
    expect(site.bookingChannels.every((c) => !c.url && !c.enabled && !c.verified)).toBe(true);
    const booking = home().sections.find((s) => s.type === "booking")!.data;
    expect(booking.buttons.map((b: { label: string }) => b.label)).toEqual(["Book your stay", "Enquire directly"]);
  });

  it("uses the requested luxury editorial palette", () => {
    const colors = defaultContent().theme.colors;
    expect(colors.ivory).toBe("#F5F0E5");
    expect(colors.shell).toBe("#EDE4D3");
    expect(colors.forest).toBe("#173F32");
    expect(colors.espresso).toBe("#30271F");
    expect(normalizeContent(defaultContent()).content).not.toBeNull();
  });
});
