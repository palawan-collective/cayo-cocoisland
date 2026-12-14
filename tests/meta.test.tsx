import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useMeta } from "@/lib/useMeta";
import { CmsProvider } from "@/cms/store";
import { RouterProvider } from "@/lib/router";
import { defaultContent } from "@/cms/defaults";

function Meta({ title, description }: { title: string; description: string }) {
  useMeta({ title, description });
  return null;
}

function renderMeta(content = defaultContent()) {
  return render(
    <RouterProvider>
      <CmsProvider initial={content} source="published">
        <Meta title="Stay" description="A quiet island stay" />
      </CmsProvider>
    </RouterProvider>,
  );
}

beforeEach(() => {
  window.location.hash = "";
  document.head.innerHTML = "";
  document.title = "";
});

describe("metadata", () => {
  it("derives titles, canonical URLs and structured data from current admin settings", async () => {
    const content = defaultContent();
    content.site.fullName = "Cayo Coco Test Resort";
    content.site.siteUrl = "https://example.com/";
    content.site.email = "stay@example.com";
    content.site.ogImage = "https://cdn.example.com/hero.jpg";
    content.social = [{ icon: "brand:instagram", label: "Instagram", url: "https://instagram.example.com/cayo" }];
    window.location.hash = "#/stay";
    renderMeta(content);
    await waitFor(() => expect(document.title).toContain("Cayo Coco Test Resort"));
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://example.com/#/stay");
    expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute("content", "https://example.com/#/stay");
    expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute("content", "https://cdn.example.com/hero.jpg");
    expect(document.querySelector('meta[name="twitter:image"]')).toHaveAttribute("content", "https://cdn.example.com/hero.jpg");
    const ld = JSON.parse(document.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld.name).toBe("Cayo Coco Test Resort");
    expect(ld.email).toBe("stay@example.com");
    expect(ld.url).toBe("https://example.com/");
    expect(ld.sameAs).toEqual(["https://instagram.example.com/cayo"]);
    expect(ld.telephone).toBe(content.site.whatsappDisplay);
  });

  it("removes stale social images when admin clears them", async () => {
    const content = defaultContent();
    content.site.ogImage = "https://cdn.example.com/old.jpg";
    content.header.logo = { src: "", alt: "", w: 100, h: 100 };
    renderMeta(content);
    await waitFor(() => expect(document.querySelector('meta[property="og:image"]')).toBeInTheDocument());

    content.site.ogImage = "";
    renderMeta(content);
    await waitFor(() => expect(document.querySelector('meta[property="og:image"]')).not.toBeInTheDocument());
    expect(document.querySelector('meta[name="twitter:image"]')).not.toBeInTheDocument();
    const ld = JSON.parse(document.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld.image).toBeUndefined();
  });

  it("falls back to the current origin instead of hardcoding a production domain", async () => {
    const content = defaultContent();
    content.site.siteUrl = "";
    window.location.hash = "#/";
    renderMeta(content);
    await waitFor(() => expect(document.querySelector('link[rel="canonical"]')).toBeInTheDocument());
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", `${window.location.origin}/`);
  });
});
