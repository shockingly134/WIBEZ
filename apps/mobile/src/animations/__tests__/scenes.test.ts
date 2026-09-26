import { describe, it, expect } from "vitest";
import booked from "../booked.json";
import queued from "../queued.json";
import invite from "../invite.json";
import logoLight from "../logo-light.json";
import logoDark from "../logo-dark.json";

/**
 * Structural checks on the hand-authored Lottie scenes.
 *
 * A malformed scene does not throw and does not fail a typecheck — it renders
 * nothing, or renders a layer that never appears, and the only way to notice is
 * to catch the right frame by eye. That cost two verification rounds while
 * building these: an animated property carrying a single keyframe silently
 * dropped the whole layer.
 */
const SCENES = { booked, queued, invite, logoLight, logoDark } as Record<string, any>;

/** Walks every `{ a: 1, k: [...] }` animated property in a scene. */
function animatedProps(node: unknown, path = "", found: [string, any][] = []) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => animatedProps(v, `${path}[${i}]`, found));
    return found;
  }
  if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (o.a === 1 && Array.isArray(o.k)) found.push([path, o]);
    for (const [key, v] of Object.entries(o)) {
      animatedProps(v, path ? `${path}.${key}` : key, found);
    }
  }
  return found;
}

describe.each(Object.entries(SCENES))("%s", (name, scene) => {
  it("has the top-level fields a player needs", () => {
    for (const key of ["v", "fr", "ip", "op", "w", "h", "nm", "assets", "layers"]) {
      expect(scene, `${name} is missing ${key}`).toHaveProperty(key);
    }
    expect(scene.fr).toBeGreaterThan(0);
    expect(scene.op).toBeGreaterThan(scene.ip);
    expect(scene.layers.length).toBeGreaterThan(0);
  });

  it("is square and transparent, so it drops onto any surface", () => {
    expect(scene.w).toBe(scene.h);
    // A background layer would be a solid (ty 1); these are shapes only.
    expect(scene.layers.every((l: any) => l.ty === 4)).toBe(true);
  });

  it("never animates a property with a single keyframe", () => {
    // This is the bug that silently dropped the invite scene's link stroke.
    for (const [path, prop] of animatedProps(scene)) {
      expect(prop.k.length, `${name}.${path} has ${prop.k.length} keyframe(s)`)
        .toBeGreaterThan(1);
    }
  });

  it("keeps every keyframe inside the scene's own duration", () => {
    for (const [path, prop] of animatedProps(scene)) {
      for (const k of prop.k) {
        expect(k.t, `${name}.${path} keyframe at ${k.t}`)
          .toBeLessThanOrEqual(scene.op);
        expect(k.t).toBeGreaterThanOrEqual(scene.ip);
      }
    }
  });

  it("orders keyframes forward in time", () => {
    for (const [path, prop] of animatedProps(scene)) {
      const times = prop.k.map((k: any) => k.t);
      expect(times, `${name}.${path}`).toEqual([...times].sort((a, b) => a - b));
    }
  });

  it("gives every layer a frame range that actually plays", () => {
    for (const l of scene.layers) {
      expect(l.op, `${name} layer ${l.nm}`).toBeGreaterThan(l.ip);
      expect(l.ip).toBeGreaterThanOrEqual(scene.ip);
    }
  });

  it("gives every shape group a transform, which players require last", () => {
    for (const l of scene.layers) {
      for (const group of l.shapes ?? []) {
        if (group.ty !== "gr") continue;
        const last = group.it[group.it.length - 1];
        expect(last?.ty, `${name} layer ${l.nm} group ends with ${last?.ty}`).toBe("tr");
      }
    }
  });

  it("paints every shape — an unstyled path renders as nothing", () => {
    for (const l of scene.layers) {
      for (const group of l.shapes ?? []) {
        if (group.ty !== "gr") continue;
        const kinds = group.it.map((i: any) => i.ty);
        const hasGeometry = kinds.some((k: string) => k === "el" || k === "sh");
        if (!hasGeometry) continue;
        expect(kinds.some((k: string) => k === "fl" || k === "st"),
               `${name} layer ${l.nm} has geometry with no fill or stroke`).toBe(true);
      }
    }
  });
});

describe("scene roles", () => {
  it("the booked mark plays once, so it reads as an event", () => {
    // Looping a celebration turns a moment into wallpaper.
    expect(booked.op).toBeLessThan(120);
  });

  it("the waiting and empty scenes loop without a visible jump", () => {
    /**
     * Only opacity has to return to where it started. A scale that ends
     * somewhere else is fine — and deliberate, for the rings that expand and
     * fade — because nothing is on screen to snap back. Asserting on every
     * property would fail those rings for a discontinuity nobody can see.
     */
    for (const [name, scene] of [["queued", queued], ["invite", invite]] as const) {
      for (const [path, prop] of animatedProps(scene)) {
        if (!path.endsWith(".o") && !path.includes(".o.")) continue;
        const first = prop.k[0];
        const last = prop.k[prop.k.length - 1];
        expect(JSON.stringify(first.s), `${name}.${path} jumps on loop`)
          .toBe(JSON.stringify(last.s));
      }
    }
  });

  it("fades out anything whose scale does not return, so the snap is hidden", () => {
    // The ring pulses expand and are never reset; that is only acceptable
    // because they are fully transparent by the time the loop comes round.
    for (const layer of queued.layers as any[]) {
      const scale = layer.ks.s;
      if (scale.a !== 1) continue;
      const first = JSON.stringify(scale.k[0].s);
      const last = JSON.stringify(scale.k[scale.k.length - 1].s);
      if (first === last) continue;
      const opacity = layer.ks.o;
      expect(opacity.a, `${layer.nm} ends at a different scale but has fixed opacity`).toBe(1);
      expect(opacity.k[opacity.k.length - 1].s[0], `${layer.nm} snaps back while visible`)
        .toBe(0);
    }
  });
});
