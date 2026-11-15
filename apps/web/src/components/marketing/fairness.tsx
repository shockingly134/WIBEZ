import type { CSSProperties } from "react";

/** Illustrative weights only. Index 2 is the seat that keeps giving way. */
const OUTINGS: readonly { name: string; weights: readonly number[]; settled: boolean }[] = [
  { name: "1", weights: [12, 12, 12, 12, 12], settled: false },
  { name: "2", weights: [12, 12, 28, 12, 12], settled: false },
  { name: "3", weights: [12, 12, 44, 12, 12], settled: false },
  { name: "4", weights: [12, 12, 62, 12, 12], settled: false },
  { name: "5", weights: [12, 12, 78, 12, 12], settled: true },
  { name: "6", weights: [12, 12, 20, 12, 12], settled: false },
];

export function Fairness() {
  return (
    <section className="wz-section wz-fair" aria-labelledby="fair-title">
      <div className="wz-wrap">
        <p className="wz-label wz-mono">
          <b>04</b> / Over time
        </p>
        <div className="wz-grid">
          <figure
            className="wz-vis wz-reveal"
            role="img"
            aria-label="Six outings. One seat's bar grows each time that seat gives way, until outing five, where the plan fits that seat. At outing six the bar is low again."
          >
            <div className="wz-outings" aria-hidden="true">
              {OUTINGS.map((o, oi) => (
                <div className="wz-outing" key={o.name}>
                  <div className="wz-outing-mark" data-on={o.settled} />
                  <div className="wz-seats">
                    {o.weights.map((w, si) => (
                      <span
                        key={si}
                        className={`wz-seat${si === 2 ? " wz-seat--hot" : ""}`}
                        style={{ "--h": `${w}%`, "--i": oi } as CSSProperties}
                      />
                    ))}
                  </div>
                  <span className="wz-outing-name wz-mono">Outing {o.name}</span>
                </div>
              ))}
            </div>
            <figcaption className="wz-mono" aria-hidden="true">
              <span className="wz-key">
                <i style={{ background: "var(--cyan)" }} /> a seat that gave way
              </span>
              <span className="wz-key">
                <i style={{ background: "var(--sun)" }} /> the plan fits it
              </span>
              <span>Illustration of the design. The group would never see it.</span>
            </figcaption>
          </figure>

          <div className="wz-txt">
            <span className="wz-tag wz-mono">In development</span>
            <h2 className="wz-h2" id="fair-title">
              It remembers who <span className="wz-serif">gave way</span> last time.
            </h2>
            <p>
              Someone takes the pricier option, or the long trip, so the plan works. The design is for
              that to be counted. The next time options are close, the weight would tip towards them,
              so the group never has to keep score out loud. This part is not built yet.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
