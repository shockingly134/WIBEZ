import Link from "next/link";
import { Brand } from "./brand";

export function Closing() {
  return (
    <section className="wz-closing" aria-labelledby="closing-title">
      <div className="wz-wrap">
        <div className="wz-grid">
          <div className="wz-a">
            <h2 id="closing-title">
              Say it to WIBEZ. The group <span className="wz-serif">only</span> hears the plan.
            </h2>
          </div>
          <div className="wz-b">
            {/* Placeholder: the capture endpoint does not exist yet, so there is no form. */}
            <div id="waitlist" className="wz-waitlist">
              <p className="wz-kicker wz-mono">Placeholder</p>
              <strong>The waitlist opens soon.</strong>
              <p>WIBEZ is an invite-only beta in Singapore for now.</p>
            </div>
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
          <Link href="/feed">Feed</Link>
          <span className="wz-footer-year wz-mono">{new Date().getFullYear()}</span>
        </div>
      </div>
    </footer>
  );
}
