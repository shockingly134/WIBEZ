function GlyphLimits() {
  return (
    <svg viewBox="0 0 88 88" aria-hidden="true" focusable="false">
      <rect x="6" y="6" width="76" height="76" rx="12" className="g-line-stroke" fill="none" strokeWidth="1.5" strokeDasharray="4 4" />
      <rect x="18" y="22" width="52" height="9" rx="4.5" className="g-violet" />
      <rect x="18" y="40" width="34" height="9" rx="4.5" className="g-violet" />
      <rect x="18" y="58" width="44" height="9" rx="4.5" className="g-violet" />
    </svg>
  );
}

function GlyphSolver() {
  const dots = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => ({ x: 22 + c * 22, y: 22 + r * 22, k: `${r}${c}` })));
  return (
    <svg viewBox="0 0 88 88" aria-hidden="true" focusable="false">
      {dots.map((d) => (
        <circle key={d.k} cx={d.x} cy={d.y} r="3.5" className="g-line" />
      ))}
      <polyline
        points="22,22 44,44 44,22 66,66"
        fill="none"
        className="g-cyan-stroke"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="66" cy="66" r="6" className="g-cyan" />
    </svg>
  );
}

function GlyphCheck() {
  return (
    <svg viewBox="0 0 88 88" aria-hidden="true" focusable="false">
      <rect x="12" y="30" width="64" height="12" rx="6" className="g-text" />
      <rect x="12" y="50" width="40" height="12" rx="6" className="g-line" />
      <circle cx="58" cy="46" r="22" fill="none" className="g-cyan-stroke" strokeWidth="3" />
      <path d="M48 46 l7 7 l13 -15" fill="none" className="g-cyan-stroke" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function GlyphGroup() {
  return (
    <svg viewBox="0 0 88 88" aria-hidden="true" focusable="false">
      <rect x="10" y="12" width="68" height="64" rx="12" fill="none" className="g-sun-stroke" strokeWidth="2.5" />
      <rect x="22" y="26" width="44" height="8" rx="4" className="g-sun" />
      <rect x="22" y="42" width="30" height="8" rx="4" className="g-line" />
      <rect x="22" y="58" width="38" height="8" rx="4" className="g-line" />
    </svg>
  );
}

export function HowItDecides() {
  return (
    <section id="how" className="wz-section" aria-labelledby="how-title" style={{ scrollMarginTop: 8 }}>
      <div className="wz-wrap">
        <p className="wz-label wz-mono">
          <b>02</b> / How it decides
        </p>
        <div className="wz-grid wz-how-head">
          <div className="wz-a">
            <span className="wz-tag wz-mono" style={{ marginBottom: 20 }}>
              In development
            </span>
            <h2 className="wz-h2" id="how-title">
              Four steps. The last one <span className="wz-serif">never sees</span> the first.
            </h2>
          </div>
        </div>

        <ol className="wz-pipe wz-reveal">
          <li className="wz-stage">
            <GlyphLimits />
            <span className="wz-stage-n wz-mono">01</span>
            <h3>Private limits</h3>
            <p>This is how it will work: each person tells WIBEZ their budget, diet and distance on their own, and nobody else sees them.</p>
          </li>
          <li className="wz-stage">
            <GlyphSolver />
            <span className="wz-stage-n wz-mono">02</span>
            <h3>Deterministic solver</h3>
            <p>The solver is built: plain arithmetic scores every option against every limit. Same inputs, same answer.</p>
          </li>
          <li className="wz-stage">
            <GlyphCheck />
            <span className="wz-stage-n wz-mono">03</span>
            <h3>Attribution check</h3>
            <p>Designed, not built yet: the result will be checked so that it does not point at a person.</p>
          </li>
          <li className="wz-stage wz-stage--wall">
            <GlyphGroup />
            <span className="wz-wall-label wz-mono">No private records past this line</span>
            <span className="wz-stage-n wz-mono">04</span>
            <h3>The group</h3>
            <p>The group will see a plan, and nothing about who shaped it.</p>
          </li>
        </ol>

        <div className="wz-how-foot">
          <p>
            The design: the assistant that talks to the group is only ever handed the plan. It is
            never given private records, so it has nothing to repeat.
          </p>
        </div>
      </div>
    </section>
  );
}
