import { useEffect } from "react";
import type { SiteSettings } from "@/cms/types";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const SCRIPT_ID = "cc-analytics";
let loadedId = "";

/** Loads GA4 only when the visitor host matches the admin-configured production site URL. */
export function useAnalytics(site: SiteSettings, path: string) {
  useEffect(() => {
    const id = site.analyticsId.trim();
    let productionHost: string;
    try {
      productionHost = site.siteUrl.trim() ? new URL(site.siteUrl).hostname : "";
    } catch {
      productionHost = "";
    }
    if (!/^G-[A-Z0-9]{4,20}$/i.test(id) || !productionHost || window.location.hostname !== productionHost) return;
    if (loadedId !== id) {
      document.getElementById(SCRIPT_ID)?.remove();
      const script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
      document.head.appendChild(script);

      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() {
        // Google's snippet expects the Arguments object, not a rest array.
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("config", id, { send_page_view: false });
      loadedId = id;
    }

    // This is a hash-routed site: track each in-app page after metadata updates.
    window.gtag?.("event", "page_view", {
      page_path: `${window.location.pathname}${window.location.hash}`,
      page_location: window.location.href,
      page_title: document.title,
    });
  }, [site.analyticsId, site.siteUrl, path]);
}
