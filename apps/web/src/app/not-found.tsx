import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/marketing/closing";
import { fontVars } from "@/components/marketing/fonts";
import { Redact } from "@/components/marketing/redact";
import { SiteHeader } from "@/components/marketing/site-header";
import "./(marketing)/marketing.css";

export const metadata: Metadata = {
  title: "Page not found | WIBEZ",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <div className={`wz-root ${fontVars}`}>
      <a className="wz-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <section className="wz-hero" aria-labelledby="nf-title">
          <div className="wz-wrap">
            <div className="wz-grid">
              <div className="wz-main">
                <p className="wz-label wz-mono">
                  <b>404</b> / Not found
                </p>
                <h1 id="nf-title">
                  This page is <Redact w={5} delay={200} label="missing" /> or{" "}
                  <span className="wz-serif">never existed.</span>
                </h1>
                <p className="wz-hero-copy">Check the address, or go back to the start.</p>
                <div className="wz-hero-actions">
                  <Link className="wz-btn" href="/">
                    Back to the home page
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
