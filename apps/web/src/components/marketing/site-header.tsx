import Link from "next/link";
import { Brand } from "./brand";

const SECTIONS = [
  { href: "#demo", label: "The sealed table" },
  { href: "#how", label: "How it decides" },
  { href: "#today", label: "What works today" },
] as const;

export function SiteHeader({ home = false }: { home?: boolean }) {
  return (
    <header className="wz-header">
      <div className="wz-wrap">
        <div className="wz-header-row">
          <Brand priority />
          {/* The action sits second in the DOM so Tab order matches the visual order
              (brand, action, then the nav row). */}
          {home ? (
            <a className="wz-btn" href="#demo">
              Try the demo
            </a>
          ) : (
            <a className="wz-btn" href="#waitlist">
              Waitlist
            </a>
          )}
          <nav className="wz-nav" aria-label="Main">
            {home
              ? SECTIONS.map((s) => (
                  <a key={s.href} href={s.href}>
                    {s.label}
                  </a>
                ))
              : null}
            <Link className={home ? "wz-nav-page" : undefined} href="/how-it-works">
              How it works
            </Link>
            <Link href="/about">About</Link>
          </nav>
          <p className="wz-header-tag wz-mono">Invite-only beta in Singapore</p>
        </div>
      </div>
    </header>
  );
}
