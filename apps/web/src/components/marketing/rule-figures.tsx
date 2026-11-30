/** One small diagram per solver rule. Decorative: the rule text carries the meaning. */

const SVG_PROPS = {
  viewBox: "0 0 160 96",
  "aria-hidden": true,
  focusable: false,
} as const;

/** A hard limit is a line. An option that crosses it is struck out for that member. */
export function FigureVeto() {
  return (
    <svg {...SVG_PROPS}>
      <rect x="8" y="14" width="64" height="12" rx="6" className="g-text" />
      <rect x="8" y="42" width="112" height="12" rx="6" className="g-line" />
      <rect x="8" y="70" width="48" height="12" rx="6" className="g-text" />
      <line x1="88" y1="4" x2="88" y2="92" className="g-accent-stroke" strokeWidth="3" strokeDasharray="5 4" />
      <path d="M96 38 L128 58 M128 38 L96 58" className="g-accent-stroke" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

/** A soft preference shortens a score bar. The option stays on the table. */
export function FigureSoft() {
  return (
    <svg {...SVG_PROPS}>
      <rect x="8" y="16" width="144" height="14" rx="7" fill="none" className="g-line-stroke" strokeWidth="1.5" />
      <rect x="8" y="16" width="136" height="14" rx="7" className="g-text" />
      <rect x="8" y="41" width="144" height="14" rx="7" fill="none" className="g-line-stroke" strokeWidth="1.5" />
      <rect x="8" y="41" width="104" height="14" rx="7" className="g-text" />
      <rect x="8" y="66" width="144" height="14" rx="7" fill="none" className="g-line-stroke" strokeWidth="1.5" />
      <rect x="8" y="66" width="72" height="14" rx="7" className="g-text" />
    </svg>
  );
}

/** Each person is one mark, however much they say. */
export function FigureVotes() {
  const people = [22, 56, 90, 124];
  return (
    <svg {...SVG_PROPS}>
      {people.map((x) => (
        <g key={x}>
          <circle cx={x + 8} cy="24" r="8" className="g-text" />
          <rect x={x} y="38" width="16" height="22" rx="8" className="g-text" />
          <rect x={x + 1} y="70" width="14" height="14" rx="3" className="g-accent" />
        </g>
      ))}
      <path d="M22 90 H140" className="g-line-stroke" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

/** Two rings: everyone inside, or most inside at a lower cost. */
export function FigureInclude() {
  const all = [28, 46, 64, 28, 46];
  const allY = [30, 30, 30, 62, 62];
  return (
    <svg {...SVG_PROPS}>
      <rect x="8" y="12" width="76" height="72" rx="14" fill="none" className="g-accent-stroke" strokeWidth="3" />
      {all.map((x, i) => (
        <circle key={`a${i}`} cx={x} cy={allY[i]} r="6" className="g-accent" />
      ))}
      <rect x="96" y="12" width="56" height="72" rx="14" fill="none" className="g-text-stroke" strokeWidth="2.5" strokeDasharray="6 4" />
      {[110, 134, 110, 134].map((x, i) => (
        <circle key={`b${i}`} cx={x} cy={i < 2 ? 34 : 62} r="6" className="g-text" />
      ))}
    </svg>
  );
}

/** Every option struck through. The honest result is an empty answer. */
export function FigureNone() {
  return (
    <svg {...SVG_PROPS}>
      {[18, 42, 66].map((y) => (
        <g key={y}>
          <rect x="8" y={y} width="120" height="12" rx="6" className="g-line" />
          <line x1="8" y1={y + 6} x2="128" y2={y + 6} className="g-accent-stroke" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      ))}
      <circle cx="144" cy="48" r="7" fill="none" className="g-text-stroke" strokeWidth="2.5" strokeDasharray="3 3" />
    </svg>
  );
}
