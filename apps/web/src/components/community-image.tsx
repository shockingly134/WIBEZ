"use client";

import { useState } from "react";

/** Keep unavailable uploads from leaving a broken image in a shared post. */
export function CommunityImage({ src, alt = "", className, initials }: {
  src?: string | null; alt?: string; className: string; initials?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || src === failed) return <div role={initials ? undefined : "img"} aria-label={initials ? undefined : "Photo unavailable"}
    className={`wz-image-fallback ${className}`}>{initials ?? "Photo unavailable"}</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" decoding="async" className={className} onError={() => setFailed(src)} />;
}
