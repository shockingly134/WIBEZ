import { describe, expect, it } from "vitest";
import ready from "../assistant-ready.json";
import thinking from "../assistant-thinking.json";
import speaking from "../assistant-speaking.json";
import listening from "../assistant-listening.json";
import waves from "../assistant-waves.json";

describe("liquid assistant renderer contract", () => {
  it("voice ribbons remain within the crop and loop without a geometry jump", () => {
    for (const layer of waves.layers) {
      const frames = layer.shapes[0].ks!.k;
      expect(frames[0].s).toEqual(frames[frames.length - 1].s);
      for (const frame of frames) {
        for (const [x, y] of frame.s[0].v) {
          expect(Math.abs(x)).toBeLessThanOrEqual(181);
          // The app crops a centered strip from the square animation.
          expect(Math.abs(y)).toBeLessThan(40);
        }
      }
    }
  });
  it.each(Object.entries({ ready, thinking, speaking, listening }))("%s exports a transparent seamless loop with explicit mask flags", (_state, scene) => {
    expect(scene.w).toBe(400); expect(scene.h).toBe(400);
    expect(scene.assets).toHaveLength(0);
    expect(scene.layers.every(layer => layer.ty === 4)).toBe(true);
    const masked = scene.layers.filter(layer => "masksProperties" in layer);
    expect(masked).toHaveLength(3);
    for (const layer of masked) {
      // Lottie Web requires this flag before converting relative mask tangents.
      expect(layer.hasMask).toBe(true);
      for (const mask of layer.masksProperties!) {
        const frames = mask.pt.k;
        expect(frames[0].s).toEqual(frames[frames.length - 1].s);
        expect(mask.mode).toBe("a");
      }
    }
  });
});
