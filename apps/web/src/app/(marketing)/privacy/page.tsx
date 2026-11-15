// DRAFT: requires review by the founder and a qualified adviser before publication.
import type { Metadata } from "next";
import Link from "next/link";
import { Closing, SiteFooter } from "@/components/marketing/closing";
import { DraftBanner } from "@/components/marketing/draft-banner";
import { pageMeta } from "@/components/marketing/page-meta";
import { SiteHeader } from "@/components/marketing/site-header";
import { contactEmail } from "@/components/marketing/site-config";

export const metadata: Metadata = pageMeta({
  title: "Privacy notice (draft) | WIBEZ",
  description: "Draft privacy notice for the WIBEZ website and its waitlist. Not yet in effect.",
  path: "/privacy",
  noindex: true,
});

export default function PrivacyPage() {
  const email = contactEmail();
  return (
    <>
      <DraftBanner />
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <section className="wz-hero wz-legal-hero" aria-labelledby="privacy-title">
          <div className="wz-wrap">
            <h1 id="privacy-title">
              Privacy <span className="wz-serif">notice</span>
            </h1>
            <p className="wz-hero-copy">
              This notice covers what this website does. It is a draft and is not yet in effect.
            </p>
          </div>
        </section>

        <section className="wz-section wz-legal" aria-label="Privacy notice text">
          <div className="wz-wrap">
            <div className="wz-legal-body">
              <h2>The waitlist</h2>
              <p>
                If the waitlist is open, this site asks for an email address. It is collected for one
                purpose: to invite that person to the WIBEZ beta.
              </p>
              <p>The address is not sold. It is not shared for marketing.</p>

              <h2>Removal</h2>
              <p>
                You can ask for your address to be removed at any time.{" "}
                {email
                  ? "Write to this address:"
                  : "A contact address will be published before the waitlist opens."}
              </p>
              {email ? (
                <p>
                  <a className="wz-textlink wz-mono" href={`mailto:${email}`}>
                    {email}
                  </a>
                </p>
              ) : null}

              <h2>The app</h2>
              <p>
                The WIBEZ app has its own in-app privacy information. This notice does not cover the
                app.
              </p>

              <h2>Still to settle before this is published</h2>
              <ul>
                <li>How long waitlist addresses are kept.</li>
                <li>Which services store or send the email.</li>
                <li>The effective date, and who operates the site.</li>
              </ul>
              <p>The website terms are also a draft.</p>
              <Link className="wz-textlink wz-mono" href="/terms">
                Website terms
              </Link>
            </div>
          </div>
        </section>

        <Closing quiet />
      </main>
      <SiteFooter />
    </>
  );
}
