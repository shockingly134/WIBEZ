import Link from "next/link";
import { Brand } from "./brand";
import { apiUrl, waitlistEnabled } from "./site-config";
import { WaitlistForm } from "./waitlist-form";

export function Closing({ quiet = false }: { quiet?: boolean }) {
  return (
    <section
      className={`wz-closing${quiet ? " wz-closing--quiet" : ""}`}
      aria-labelledby="closing-title"
    >
      <div className="wz-wrap">
        <div className="wz-grid">
          <div className="wz-a">
            <h2 id="closing-title">
              Say it to WIBEZ. The group <span className="wz-serif">only</span> hears the plan.
            </h2>
          </div>
          <div className="wz-b">
            {waitlistEnabled() ? (
              <WaitlistForm apiUrl={apiUrl()} />
            ) : (
              <div id="waitlist" className="wz-waitlist">
                <p className="wz-kicker wz-mono">Soon</p>
                <strong>The waitlist opens soon.</strong>
                <p>WIBEZ is an invite-only beta in Singapore for now.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function SiteFooter() {
  return (
    <footer className="wz-footer">
      <div className="wz-wrap">
        <div className="wz-footer-row">
          <Brand />
          <span>Singapore</span>
          <span className="wz-footer-tag wz-mono">Invite-only beta · Singapore</span>
          <nav className="wz-footer-nav" aria-label="Footer">
            <Link href="/how-it-works">How it works</Link>
            <Link href="/about">About</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/feed">Feed</Link>
          </nav>
          <span className="wz-footer-year wz-mono">{new Date().getFullYear()}</span>
        </div>
      </div>
    </footer>
  );
}
