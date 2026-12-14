import { useEffect } from "react";
import { useCms } from "@/cms/store";
import { cdn, isCdnPath } from "./media";
import { fillSiteText } from "@/cms/text";
import { useRoute } from "./router";

function setMeta(selector: string, attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function removeMeta(selector: string) {
  document.head.querySelector(selector)?.remove();
}

function setLink(rel: string, href: string) {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement("link");
    el.rel = rel;
    document.head.appendChild(el);
  }
  el.href = href;
}

function absoluteImage(raw: string, siteUrl: string) {
  const value = raw.trim();
  if (!value || value.startsWith("idb:") || value.startsWith("data:")) return "";
  if (isCdnPath(value)) return cdn(value, 1200);
  try {
    return new URL(value, `${siteUrl.replace(/\/+$/, "")}/`).toString();
  } catch {
    return "";
  }
}

/** Keeps browser, social and structured-data metadata in sync with the admin-edited site. */
export function useMeta({ title, description }: { title: string; description: string }) {
  const { content } = useCms();
  const { path } = useRoute();
  const { site, social, header } = content;

  useEffect(() => {
    const suffix = site.fullName.trim();
    const cleanTitle = fillSiteText(title, site).trim() || site.name;
    const full = !suffix || cleanTitle.includes(suffix) ? cleanTitle : `${cleanTitle} | ${suffix}`;
    const summary = fillSiteText(description, site).trim() || site.tagline.trim();
    const base = (site.siteUrl.trim() || window.location.origin).replace(/\/+$/, "");
    const canonical = path === "/" ? `${base}/` : `${base}/#${encodeURI(path)}`;
    const image = absoluteImage(site.ogImage || header.logo?.src || "", base);

    document.title = full;
    setMeta('meta[name="description"]', "name", "description", summary);
    setMeta('meta[property="og:title"]', "property", "og:title", full);
    setMeta('meta[property="og:description"]', "property", "og:description", summary);
    setMeta('meta[property="og:site_name"]', "property", "og:site_name", site.fullName);
    setMeta('meta[property="og:url"]', "property", "og:url", canonical);
    setMeta('meta[property="og:type"]', "property", "og:type", "website");
    setMeta('meta[name="twitter:card"]', "name", "twitter:card", "summary_large_image");
    setMeta('meta[name="twitter:title"]', "name", "twitter:title", full);
    setMeta('meta[name="twitter:description"]', "name", "twitter:description", summary);
    if (image) {
      setMeta('meta[property="og:image"]', "property", "og:image", image);
      setMeta('meta[name="twitter:image"]', "name", "twitter:image", image);
    } else {
      // Do not leave stale images behind when an admin removes the social image.
      removeMeta('meta[property="og:image"]');
      removeMeta('meta[property="og:image:width"]');
      removeMeta('meta[property="og:image:height"]');
      removeMeta('meta[property="og:image:alt"]');
      removeMeta('meta[name="twitter:image"]');
    }
    setLink("canonical", canonical);

    const icon = absoluteImage(header.logo?.src || "", base);
    for (const rel of ["icon", "apple-touch-icon"]) {
      let link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (icon) {
        if (!link) {
          link = document.createElement("link");
          link.rel = rel;
          document.head.appendChild(link);
        }
        link.href = icon;
      } else {
        link?.remove();
      }
    }

    const data = {
      "@context": "https://schema.org",
      "@type": "Resort",
      name: site.fullName,
      url: `${base}/`,
      description: site.tagline,
      email: site.email,
      telephone: site.phone || site.whatsappDisplay || undefined,
      image: image || undefined,
      address: {
        "@type": "PostalAddress",
        streetAddress: site.streetAddress,
        addressLocality: site.addressLocality,
        addressRegion: site.addressRegion,
        postalCode: site.postalCode,
        addressCountry: site.addressCountry,
      },
      sameAs: social.map((s) => s.url).filter((url) => /^https?:\/\//i.test(url)),
    };
    if (image) {
      setMeta('meta[property="og:image:alt"]', "property", "og:image:alt", site.ogImage ? full : header.logo?.alt || full);
    }
    let script = document.head.querySelector<HTMLScriptElement>('script[type="application/ld+json"]');
    if (!script) {
      script = document.createElement("script");
      script.type = "application/ld+json";
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(data);
  }, [title, description, content, path, site, social, header.logo?.src, header.logo?.alt]);
}
