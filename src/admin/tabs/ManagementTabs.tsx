import { CheckCircle2, ExternalLink, Image as ImageIcon, LayoutDashboard, Search, ShieldCheck } from "lucide-react";
import { useAdmin, type AdminTab } from "@/admin/context";
import { useCms } from "@/cms/store";
import { useMediaList } from "@/cms/idb";
import { SOCIAL_FIELD } from "@/cms/schema";
import type { SiteSettings, SocialLink } from "@/cms/types";
import { FieldsEditor, Card, inputCls, Label } from "../fields";
import { FooterTab, HeaderTab } from "./SiteTabs";

const QUICK: { tab: AdminTab; label: string; text: string }[] = [
  { tab: "homepage", label: "Homepage", text: "Hero, discovery cards, stays, stories and booking invitation" },
  { tab: "accommodation", label: "Accommodation", text: "Rooms, features, comparison and island practicalities" },
  { tab: "stories", label: "Guest stories", text: "Real photographs, optional quotes and names" },
  { tab: "booking", label: "Booking links", text: "Direct booking engine and verified partner links" },
  { tab: "media", label: "Media library", text: "Upload, review and safely manage photographs" },
  { tab: "settings", label: "Publish", text: "Preview, export and publish the current site" },
];

export function DashboardTab() {
  const { content, source } = useCms();
  const admin = useAdmin();
  const uploads = useMediaList();
  const sections = content.pages.flatMap((p) => p.sections);
  const hidden = sections.filter((s) => s.hidden).length;
  const missingSeo = content.pages.filter((p) => !p.seoDescription.trim()).length;
  const sourceText = source === "draft" ? "Local draft — not yet published" : source === "published" ? "Published content loaded" : "Built-in content";
  return (
    <div className="space-y-4 p-4">
      <div className="rounded-xl bg-zinc-950 p-5 text-white">
        <span className="grid size-10 place-items-center rounded-lg bg-emerald-600">
          <LayoutDashboard className="size-5" />
        </span>
        <h3 className="mt-4 text-lg font-semibold">Cayo Coco website</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-zinc-300">Edit the live page beside this panel. Changes save in this browser until you publish.</p>
        <button type="button" className="mt-4 inline-flex items-center gap-2 rounded-md bg-white px-3 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-100" onClick={() => admin.setPanelOpen(false)}>
          <ExternalLink className="size-3.5" /> View website
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {QUICK.map((q) => (
          <button key={q.tab} type="button" onClick={() => admin.openTab(q.tab)} className="rounded-lg border border-zinc-200 bg-white p-3 text-left transition hover:border-emerald-600 hover:bg-emerald-50/40">
            <span className="block text-[13px] font-semibold text-zinc-900">{q.label}</span>
            <span className="mt-1 block text-[11px] leading-snug text-zinc-500">{q.text}</span>
          </button>
        ))}
      </div>

      <Card title="Content overview" help="Editorial status only — no visitor analytics are shown here.">
        <dl className="grid grid-cols-2 gap-3 text-[13px]">
          <div className="rounded-lg bg-zinc-50 p-3"><dt className="text-zinc-500">Pages</dt><dd className="mt-1 text-xl font-semibold">{content.pages.length}</dd></div>
          <div className="rounded-lg bg-zinc-50 p-3"><dt className="text-zinc-500">Sections</dt><dd className="mt-1 text-xl font-semibold">{sections.length}</dd></div>
          <div className="rounded-lg bg-zinc-50 p-3"><dt className="text-zinc-500">Hidden sections</dt><dd className="mt-1 text-xl font-semibold">{hidden}</dd></div>
          <div className="rounded-lg bg-zinc-50 p-3"><dt className="text-zinc-500">Uploaded images</dt><dd className="mt-1 text-xl font-semibold">{uploads.length}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-zinc-500"><strong>Current source:</strong> {sourceText}. Last edited {new Date(content.updatedAt).toLocaleString()}.</p>
      </Card>

      <Card title="Before publishing">
        <ul className="space-y-2.5 text-[13px] text-zinc-700">
          <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-700" /> <span><strong>Direct booking:</strong> {content.site.bookingUrl ? "a booking destination is configured." : "add a direct booking URL."}</span></li>
          <li className="flex gap-2"><Search className="mt-0.5 size-4 shrink-0 text-emerald-700" /> <span><strong>SEO:</strong> {missingSeo ? `${missingSeo} page(s) still need a search description.` : "every page has a search description."}</span></li>
          <li className="flex gap-2"><ImageIcon className="mt-0.5 size-4 shrink-0 text-emerald-700" /> <span><strong>Photography:</strong> uploads are embedded when you export for publishing.</span></li>
          <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700" /> <span><strong>Guest stories:</strong> use only genuine quotations and names with permission.</span></li>
        </ul>
      </Card>
    </div>
  );
}

export function BookingLinksTab() {
  const { content, update } = useCms();
  const site = content.site;
  const setSite = (next: SiteSettings) => update((d) => void (d.site = next));
  return (
    <div className="space-y-4 p-4">
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-950">
        <p className="font-semibold">Direct reservations come first.</p>
        <p className="mt-1">Every <code>{" {booking} "}</code> button uses the direct booking engine below. Add partner links only when you have copied the genuine resort listing URL and verified it.</p>
      </div>
      <Card title="Direct booking engine" help="This is the primary BOOK YOUR STAY destination and opens in a new tab.">
        <FieldsEditor
          fields={[
            { kind: "url", key: "bookingUrl", label: "Direct booking URL", help: "The verified Beds24, booking engine or direct reservation URL." },
          ]}
          value={site}
          onChange={setSite}
        />
        {site.bookingUrl ? (
          <a href={site.bookingUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 underline underline-offset-4">
            Test direct destination <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </Card>
      <Card title="Booking.com, Agoda & Airbnb" help="Blank and unverified links are never shown on the public website. Enable a channel only after verifying the URL.">
        <FieldsEditor
          fields={[
            {
              kind: "list",
              key: "bookingChannels",
              label: "Partner channels",
              itemTitle: "label",
              addLabel: "Add booking channel",
              newItem: () => ({ id: `channel-${Date.now()}`, label: "New channel", url: "", note: "", enabled: false, verified: false }),
              fields: [
                { kind: "text", key: "label", label: "Channel name" },
                { kind: "url", key: "url", label: "Verified listing URL", help: "Paste the resort’s real listing; leave blank if none exists." },
                { kind: "text", key: "note", label: "Internal note (optional)" },
                { kind: "toggle", key: "enabled", label: "Show on website" },
                { kind: "toggle", key: "verified", label: "I have verified this destination" },
              ],
            },
          ]}
          value={site}
          onChange={setSite}
        />
      </Card>
    </div>
  );
}

export function NavigationFooterTab() {
  return (
    <div className="divide-y divide-zinc-200">
      <section>
        <div className="px-4 pt-4">
          <h3 className="text-sm font-semibold">Navigation & branding</h3>
          <p className="mt-1 text-xs text-zinc-500">Logo, menu structure and direct-booking button.</p>
        </div>
        <HeaderTab />
      </section>
      <section>
        <div className="px-4 pt-4">
          <h3 className="text-sm font-semibold">Footer</h3>
          <p className="mt-1 text-xs text-zinc-500">Forest/timber closing section, contact, newsletter, links and policy.</p>
        </div>
        <FooterTab />
      </section>
    </div>
  );
}

export function SeoSocialTab() {
  const { content, update } = useCms();
  return (
    <div className="space-y-4 p-4">
      <Card title="Search & social defaults" help="Page titles and descriptions are edited below. Existing page URLs are preserved.">
        <FieldsEditor
          fields={[
            { kind: "text", key: "siteUrl", label: "Website address", help: "Used for canonical URLs and structured data." },
            { kind: "text", key: "ogImage", label: "Social sharing image URL", help: "Absolute https:// image used when pages are shared." },
            { kind: "text", key: "analyticsId", label: "Google Analytics measurement ID (optional)" },
          ]}
          value={content.site}
          onChange={(v: SiteSettings) => update((d) => void (d.site = v))}
        />
      </Card>
      <Card title="Social profiles" help="Shown in the footer and contact sections.">
        <FieldsEditor fields={[SOCIAL_FIELD]} value={{ social: content.social }} onChange={(v: { social: SocialLink[] }) => update((d) => void (d.social = v.social))} />
      </Card>
      <Card title="Page search snippets">
        <div className="space-y-4">
          {content.pages.map((page) => (
            <div key={page.id} className="rounded-lg border border-zinc-200 p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] font-semibold text-zinc-900">{page.title}</p>
                <span className="text-[11px] text-zinc-400">#{page.slug}</span>
              </div>
              <div className="mt-2">
                <Label htmlFor={`seo-title-${page.id}`}>Search title</Label>
                <input id={`seo-title-${page.id}`} className={inputCls} value={page.seoTitle} onChange={(e) => update((d) => { const p = d.pages.find((x) => x.id === page.id); if (p) p.seoTitle = e.target.value; })} />
                <p className="mt-1 text-[11px] text-zinc-500">{page.seoTitle.length}/60 characters</p>
              </div>
              <div className="mt-2">
                <Label htmlFor={`seo-desc-${page.id}`}>Search description</Label>
                <textarea id={`seo-desc-${page.id}`} rows={3} className={inputCls} value={page.seoDescription} onChange={(e) => update((d) => { const p = d.pages.find((x) => x.id === page.id); if (p) p.seoDescription = e.target.value; })} />
                <p className="mt-1 text-[11px] text-zinc-500">{page.seoDescription.length}/160 characters</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
