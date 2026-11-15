// DRAFT: requires review by the founder and a qualified adviser before publication.
import type { Metadata } from "next";
import Link from "next/link";
import { Closing, SiteFooter } from "@/components/marketing/closing";
import { DraftBanner } from "@/components/marketing/draft-banner";
import { pageMeta } from "@/components/marketing/page-meta";
import { SiteHeader } from "@/components/marketing/site-header";
import { contactEmail } from "@/components/marketing/site-config";

export const metadata: Metadata = pageMeta({
  title: "Website terms (draft) | WIBEZ",
  description: "Draft terms for using the WIBEZ website. Not yet in effect.",
  path: "/terms",
  noindex: true,
});

export default function TermsPage() {
  const email = contactEmail();
  return (
    <>
      <DraftBanner />
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <section className="wz-hero wz-legal-hero" aria-labelledby="terms-title">
          <div className="wz-wrap">
            <h1 id="terms-title">
              Website <span className="wz-serif">terms</span>
            </h1>
            <p className="wz-hero-copy">
              These terms are for this website only. They are a draft and are not yet in effect.
            </p>
          </div>
        </section>

        <section className="wz-section wz-legal" aria-label="Website terms text">
          <div className="wz-wrap">
            <div className="wz-legal-body">
              <h2>The site is informational</h2>
              <p>
                This website describes WIBEZ. It is not the app, and using it does not create an account.
              </p>

              <h2>The demo is a preview</h2>
              <p>
                The demo on the home page uses fictional people. It is a simplified preview of the
                planning solver, not the solver as it will run in the app.
              </p>

              <h2>Features may change</h2>
              <p>
                Anything marked &ldquo;In development&rdquo; or &ldquo;Designed, not built yet&rdquo; may
                change, or may never ship.
              </p>

              <h2>Nothing here is an offer</h2>
              <p>
                Nothing on this site is an offer of a service. The beta is invite-only, and joining the
                waitlist does not guarantee an invitation.
              </p>

              <h2>Questions</h2>
              <p>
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
              <p>What the site collects is described in the privacy notice, also a draft.</p>
              <Link className="wz-textlink wz-mono" href="/privacy">
                Privacy notice
              </Link>

              <h2>Still to settle before this is published</h2>
              <ul>
                <li>Who operates the site, and under what name.</li>
                <li>The effective date.</li>
                <li>Anything a qualified adviser asks to add.</li>
              </ul>
            </div>
          </div>
        </section>

        <Closing quiet />
      </main>
      <SiteFooter />
    </>
  );
}
