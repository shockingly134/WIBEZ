/**
 * Hand-authored Lottie scenes.
 *
 * Each one has a job: mark a real moment, or show a state that should look
 * alive. Anything that does neither is chrome that happens to move, and stays
 * out.
 */
export { default as bookedAnimation } from "./booked.json";
export { default as queuedAnimation } from "./queued.json";
export { default as inviteAnimation } from "./invite.json";

/**
 * The logo, traced from the artwork by `build_logo.py` rather than redrawn.
 * Two variants for the same reason the static mark has two: the drop shadow and
 * the loop are near-black and would vanish on a dark background.
 */
export { default as logoLightAnimation } from "./logo-light.json";
export { default as logoDarkAnimation } from "./logo-dark.json";
