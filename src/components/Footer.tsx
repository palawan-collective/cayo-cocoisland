import { ArrowUpRight, PanelBottom } from "lucide-react";
import { useAdmin } from "@/admin/context";
import { useCms } from "@/cms/store";
import { Icon } from "@/cms/icons";
import { whatsappLink } from "@/cms/links";
import { fillSiteText } from "@/cms/text";
import { ContactForm, NewsletterForm } from "./Forms";
import { SmartLink } from "./SmartLink";
import { Container, Logo, buttonClass } from "./ui";

const socialCls = "grid size-11 place-items-center rounded-full border border-ivory/25 text-ivory transition-colors hover:border-sand hover:bg-sand hover:text-forest-deep";

export function Footer() {
  const { content } = useCms();
  const { footer, site, social } = content;
  const admin = useAdmin();
  const text = (value: string) => fillSiteText(value, site);
  const columns = footer.columns.filter((c) => c.title || c.links.length);
  const copyright = text(footer.copyright).split("{year}").join(String(new Date().getFullYear()));
  return (
    <footer data-fab-hide className="on-dark relative bg-forest text-ivory" aria-labelledby="footer-heading">
      <h2 id="footer-heading" className="sr-only">
        Contact {site.name} and site information
      </h2>
      {admin.isAdmin ? (
        <button type="button" onClick={() => admin.openTab("navigation")} className="admin-ui absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-md bg-white/95 px-2.5 py-1.5 text-xs font-medium text-zinc-900 shadow-lg hover:bg-white">
          <PanelBottom className="size-3.5" /> Edit footer
        </button>
      ) : null}

      <Container className="pt-16 md:pt-20">
        <div className="grid gap-8 border-b border-ivory/15 pb-12 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-8">
            <p className="text-eyebrow font-semibold uppercase text-sand">Cayo Coco · Linapacan, Palawan</p>
            <p className="mt-4 max-w-3xl font-serif text-[clamp(2.4rem,1.5rem+3vw,4.5rem)] leading-[1.02] tracking-[-0.02em]">{text(site.tagline)}.</p>
          </div>
          <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
            {footer.bottomLink.label ? (
              <SmartLink url={footer.bottomLink.url} className={buttonClass("light", "min-h-12")}>
                {text(footer.bottomLink.label)}
                <ArrowUpRight className="size-4" aria-hidden />
              </SmartLink>
            ) : null}
            {site.email ? (
              <a href={`mailto:${site.email}`} className={buttonClass("outlineLight", "min-h-12")}>
                Enquire directly
              </a>
            ) : null}
          </div>
        </div>

        <div className="grid gap-12 border-b border-ivory/15 py-14 lg:grid-cols-12 lg:gap-10">
          <div className={footer.contactForm.show ? "lg:col-span-4" : "lg:col-span-5"}>
            <Logo light />
            {footer.about ? <p className="mt-6 max-w-sm whitespace-pre-line leading-relaxed text-ivory/75">{text(footer.about)}</p> : null}
            {footer.showContactDetails ? (
              <dl className="mt-8 grid gap-5 text-[0.9375rem]">
                {site.email ? (
                  <div>
                    <dt className="text-eyebrow font-semibold uppercase text-sand">Enquiries</dt>
                    <dd className="mt-1.5">
                      <a href={`mailto:${site.email}`} className="underline-offset-4 hover:underline">
                        {site.email}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {site.whatsappNumber ? (
                  <div>
                    <dt className="text-eyebrow font-semibold uppercase text-sand">WhatsApp</dt>
                    <dd className="mt-1.5">
                      <a href={whatsappLink(site)} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">
                        {site.whatsappDisplay || site.whatsappNumber}
                      </a>
                      <span className="mt-1 block text-sm text-ivory/60">There is no phone signal on the island — WhatsApp is the best way to reach us.</span>
                    </dd>
                  </div>
                ) : null}
                {site.address ? (
                  <div>
                    <dt className="text-eyebrow font-semibold uppercase text-sand">Address</dt>
                    <dd className="mt-1.5 whitespace-pre-line text-ivory/85">{site.address}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            {footer.showSocial && social.length ? (
              <ul className="mt-8 flex flex-wrap gap-3" aria-label="Social media">
                {social.map((so, i) => (
                  <li key={i}>
                    <SmartLink url={so.url} ariaLabel={`${so.label} (opens in a new tab)`} className={socialCls}>
                      <Icon name={so.icon} className="size-5" />
                    </SmartLink>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {footer.contactForm.show ? (
            <div className="lg:col-span-7 lg:col-start-6">
              {footer.contactForm.title ? <h3 className="font-serif text-h3">{text(footer.contactForm.title)}</h3> : null}
              {footer.contactForm.text ? <p className="mt-3 max-w-xl text-ivory/70">{text(footer.contactForm.text)}</p> : null}
              <div className="mt-8">
                <ContactForm dark idPrefix="footer-contact" />
              </div>
            </div>
          ) : null}
        </div>

        <div className="grid gap-12 py-12 lg:grid-cols-12 lg:gap-10">
          {footer.newsletter.show ? (
            <div className="lg:col-span-4">
              {footer.newsletter.title ? <h3 className="font-serif text-h3">{text(footer.newsletter.title)}</h3> : null}
              {footer.newsletter.text ? <p className="mt-3 text-ivory/70">{text(footer.newsletter.text)}</p> : null}
              <div className="mt-6">
                <NewsletterForm dark idPrefix="footer-newsletter" />
              </div>
            </div>
          ) : null}
          {columns.length ? (
            <nav aria-label="Footer" className={footer.newsletter.show ? "grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7 lg:col-start-6" : "grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-12 lg:grid-cols-4"}>
              {columns.map((col, i) => (
                <div key={i}>
                  {col.title ? <h3 className="text-eyebrow font-semibold uppercase text-sand">{text(col.title)}</h3> : null}
                  <ul className="mt-4 grid gap-1">
                    {col.links
                      .filter((l) => l.label)
                      .map((l, j) => (
                        <li key={j}>
                          <SmartLink url={l.url} className="inline-flex min-h-10 items-center text-ivory/80 underline-offset-4 transition-colors hover:text-ivory hover:underline">
                            {text(l.label)}
                          </SmartLink>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </nav>
          ) : null}
        </div>
      </Container>
      <div className="bg-espresso-deep">
        <Container className="flex flex-col gap-3 py-6 pb-24 text-sm text-ivory/60 sm:pb-6 md:flex-row md:items-center md:justify-between">
          <p>{copyright}</p>
          {footer.bottomLink.label ? (
            <SmartLink url={footer.bottomLink.url} className="font-semibold text-ivory underline-offset-4 hover:underline">
              {text(footer.bottomLink.label)}
            </SmartLink>
          ) : null}
        </Container>
      </div>
    </footer>
  );
}
