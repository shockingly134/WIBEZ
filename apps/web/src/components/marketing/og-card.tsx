import { ImageResponse } from "next/og";

const INK = "#0d0a14";
const TEXT = "#fcf8ff";
const MUTED = "#bbb0c8";
const SUN = "#ffe28a";
const VIOLET = "#c2a2ff";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_ALT = "WIBEZ: someone can't afford it. Someone can't eat there. Nobody had to say so.";

function Bar({ w }: { w: number }) {
  return <div style={{ width: w, height: 58, borderRadius: 10, background: TEXT, marginRight: 22 }} />;
}

/** The shared social card: ink ground, two redaction bars, the wordmark. */
export function ogCard(): ImageResponse {
  const line = { display: "flex", alignItems: "center" } as const;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: INK,
          color: TEXT,
          padding: "64px 72px",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            fontSize: 76,
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: -2,
          }}
        >
          <div style={line}>
            <Bar w={200} />
            <span>can&apos;t afford it.</span>
          </div>
          <div style={line}>
            <Bar w={260} />
            <span>can&apos;t eat there.</span>
          </div>
          <div style={{ ...line, marginTop: 12 }}>
            <span>Nobody had to&nbsp;</span>
            <span style={{ color: SUN, fontStyle: "italic" }}>say</span>
            <span>&nbsp;so.</span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 800, letterSpacing: 6 }}>WIBEZ</div>
          <div style={{ display: "flex", fontSize: 28, color: MUTED }}>
            <span style={{ color: VIOLET }}>Invite-only beta</span>
            <span>&nbsp;·&nbsp;Singapore</span>
          </div>
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
