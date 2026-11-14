import { Brand } from "./brand";

export function SiteHeader() {
  return (
    <header className="wz-header">
      <div className="wz-wrap">
        <div className="wz-header-row">
          <Brand priority />
          <nav className="wz-nav" aria-label="Page sections">
            <a href="#demo">The sealed table</a>
            <a href="#how">How it decides</a>
            <a href="#today">What works today</a>
          </nav>
          <a className="wz-btn" href="#demo">
            Try the demo
          </a>
          <p className="wz-header-tag wz-mono">Invite-only beta · Singapore</p>
        </div>
      </div>
    </header>
  );
}
