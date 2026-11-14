import { SealedTable } from "./sealed-table";

export function DemoSection() {
  return (
    <section id="demo" className="wz-section" aria-labelledby="demo-title" style={{ scrollMarginTop: 8 }}>
      <div className="wz-wrap">
        <p className="wz-label wz-mono">
          <b>01</b> / The sealed table
        </p>
        <div className="wz-grid wz-demo-head">
          <div className="wz-a">
            <h2 className="wz-h2" id="demo-title">
              Open a card. <span className="wz-serif">The group can&rsquo;t.</span>
            </h2>
          </div>
          <div className="wz-b">
            <span className="wz-tag wz-mono">In development</span>
            <p className="wz-demo-note">
              A simplified preview of the planning solver, with fictional people. Change a limit or a
              vote and the result updates.
            </p>
          </div>
        </div>
        <SealedTable />
      </div>
    </section>
  );
}
