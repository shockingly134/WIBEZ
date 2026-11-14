import { Redact } from "./redact";

export function Hero() {
  return (
    <section className="wz-hero" aria-labelledby="hero-title">
      <div className="wz-wrap">
        <div className="wz-grid">
          <div className="wz-main">
            <h1 id="hero-title">
              <Redact w={4.2} delay={150} label="Someone" /> can&rsquo;t afford it.{" "}
              <Redact w={5.6} delay={450} label="Someone" /> can&rsquo;t eat there.{" "}
              Nobody had to <span className="wz-serif">say</span> so.
            </h1>
            <p className="wz-hero-copy">
              Tell WIBEZ your limits privately. <strong>The group only sees a plan that works</strong>,
              and nobody learns whose limit shaped it.
            </p>
            <div className="wz-hero-actions">
              <span className="wz-tag wz-mono">In development</span>
              <span className="wz-mono" style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                The solver is built and tested but not yet in the app. The preview below is a simplified version of it.
              </span>
            </div>
          </div>
          <aside className="wz-aside" aria-label="What a sealed record looks like">
            <div className="wz-record wz-mono">
              <header>
                <span>Sealed record</span>
                <span>Fictional</span>
              </header>
              <dl>
                <div>
                  <dt>budget ceiling</dt>
                  <dd>
                    <Redact w={6} delay={900} tone="violet" label="hidden" />
                  </dd>
                </div>
                <div>
                  <dt>diet</dt>
                  <dd>
                    <Redact w={9} delay={1050} tone="violet" label="hidden" />
                  </dd>
                </div>
                <div>
                  <dt>travel</dt>
                  <dd>
                    <Redact w={4} delay={1200} tone="violet" label="hidden" />
                  </dd>
                </div>
              </dl>
              <p>The design: seen by the engine only.</p>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
