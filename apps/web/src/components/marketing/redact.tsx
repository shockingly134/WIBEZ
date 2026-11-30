import type { CSSProperties } from "react";

interface RedactProps {
  /** Width in ch. */
  w?: number;
  /** Stagger for the load wipe, in ms. */
  delay?: number;
  tone?: "text" | "muted" | "accent";
  /** Spoken text that the bar stands in for. */
  label?: string;
}

/** A solid bar standing in for a name or a reason. */
export function Redact({ w = 4, delay = 0, tone = "text", label }: RedactProps) {
  const style = { "--w": `${w}ch`, "--d": `${delay}ms` } as CSSProperties;
  const cls = ["wz-bar", tone === "muted" && "wz-bar--muted", tone === "accent" && "wz-bar--accent"]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <span className={cls} style={style} aria-hidden="true" />
      {label ? <span className="wz-sr">{label}</span> : null}
    </>
  );
}
