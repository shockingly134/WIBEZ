import { HybridTaskSchema, isDeviceOnly } from "@wibez/core";
import { describe, expect, it } from "vitest";
import { MODE, guardCall, mayUseCloud, routeTask, type DeviceModel, type RouteInput } from "./router";

const BUDGET = 18_000;
const config = { aiEnabled: true, cloudEnabled: true, deviceCharBudget: BUDGET };
const base: RouteInput = { task: "compose_options", online: true, device: "available", promptChars: 1_000, config };

const DEVICES: DeviceModel[] = ["available", "downloadable", "downloading", "unavailable"];
const SIZES = [0, BUDGET, BUDGET + 1, 1_000_000];

/** Every combination the router can be asked about. */
function* everyInput(): Generator<RouteInput> {
  for (const task of HybridTaskSchema.options)
    for (const online of [true, false])
      for (const device of DEVICES)
        for (const promptChars of SIZES)
          for (const aiEnabled of [true, false])
            for (const cloudEnabled of [true, false])
              yield { task, online, device, promptChars, config: { aiEnabled, cloudEnabled, deviceCharBudget: BUDGET } };
}

describe("the privacy boundary", () => {
  it("private and raw-chat tasks NEVER get a cloud route, for any input", () => {
    let checked = 0;
    for (const input of everyInput()) {
      if (!isDeviceOnly(input.task)) continue;
      const route = routeTask(input);
      expect(mayUseCloud(route), JSON.stringify({ input, route })).toBe(false);
      checked++;
    }
    expect(checked).toBe(4 * 2 * 4 * 4 * 2 * 2); // four device-only tasks, every combination
  });

  it("a device-only task with no local model falls back to manual, not the cloud", () => {
    expect(routeTask({ ...base, task: "draft_from_chat", device: "unavailable" }).kind).toBe("manual");
    expect(routeTask({ ...base, task: "fit_check", device: "unavailable", online: true }).kind).toBe("manual");
  });

  it("a downloadable model asks for setup instead of running", () => {
    expect(routeTask({ ...base, task: "fit_check", device: "downloadable" }).kind).toBe("needs_setup");
  });

  it("a device-only task works offline", () => {
    const route = routeTask({ ...base, task: "draft_from_chat", online: false });
    expect(route).toMatchObject({ kind: "model", mode: MODE.ONLY_ON_DEVICE });
  });

  it("a device-only prompt over the budget goes manual", () => {
    expect(routeTask({ ...base, task: "draft_from_chat", promptChars: BUDGET + 1 }).kind).toBe("manual");
  });
});

describe("public tasks", () => {
  it("use each task's own mode when nothing forces another", () => {
    expect(routeTask({ ...base, task: "share_note" })).toMatchObject({ mode: MODE.PREFER_ON_DEVICE });
    expect(routeTask({ ...base, task: "compose_options" })).toMatchObject({ mode: MODE.PREFER_IN_CLOUD });
    expect(routeTask({ ...base, task: "refine_options" })).toMatchObject({ mode: MODE.ONLY_IN_CLOUD });
  });

  it("all four inference modes are used", () => {
    const modes = new Set<string>();
    for (const input of everyInput()) {
      const r = routeTask(input);
      if (r.kind === "model") modes.add(r.mode);
    }
    expect([...modes].sort()).toEqual(Object.values(MODE).sort());
  });

  it("offline: the device if the prompt fits, otherwise wait for a connection", () => {
    expect(routeTask({ ...base, online: false })).toMatchObject({ mode: MODE.ONLY_ON_DEVICE });
    expect(routeTask({ ...base, online: false, promptChars: BUDGET + 1 }).kind).toBe("needs_connection");
    expect(routeTask({ ...base, online: false, device: "unavailable" }).kind).toBe("needs_connection");
  });

  it("too big for the device: cloud only", () => {
    expect(routeTask({ ...base, task: "share_note", promptChars: BUDGET + 1 })).toMatchObject({ mode: MODE.ONLY_IN_CLOUD });
  });

  it("cloud switched off: the device if it can, otherwise off", () => {
    const off = { ...config, cloudEnabled: false };
    expect(routeTask({ ...base, config: off })).toMatchObject({ mode: MODE.ONLY_ON_DEVICE });
    expect(routeTask({ ...base, config: off, device: "unavailable" }).kind).toBe("off");
  });
});

it("the kill switch stops every task", () => {
  for (const input of everyInput()) {
    if (input.config.aiEnabled) continue;
    expect(routeTask(input).kind).toBe("off");
  }
});

describe("guardCall (pre-call decision matrix)", () => {
  const MODES = Object.values(MODE);

  it("never lets a device-only task call with a cloud-capable mode, for any mode or device", () => {
    for (const task of HybridTaskSchema.options.filter(isDeviceOnly))
      for (const mode of MODES)
        for (const device of DEVICES) {
          const d = guardCall({ task, mode, device });
          if (d.action === "call") expect(d.mode).toBe(MODE.ONLY_ON_DEVICE);
        }
  });

  it("row 2: device-only, only_on_device, device available: calls, nothing corrected", () => {
    expect(guardCall({ task: "draft_from_chat", mode: MODE.ONLY_ON_DEVICE, device: "available" }))
      .toEqual({ action: "call", mode: MODE.ONLY_ON_DEVICE, corrected: false });
  });

  it("row 3: device-only, wrong mode, device available: corrected to only_on_device", () => {
    for (const mode of MODES.filter((m) => m !== MODE.ONLY_ON_DEVICE))
      expect(guardCall({ task: "fit_check", mode, device: "available" }))
        .toEqual({ action: "call", mode: MODE.ONLY_ON_DEVICE, corrected: true });
  });

  it("row 4: device-only, device not available: stops, whatever the mode", () => {
    for (const mode of MODES)
      for (const device of DEVICES.filter((d) => d !== "available"))
        expect(guardCall({ task: "draft_from_chat", mode, device }).action).toBe("stop");
  });

  it("row 1: public tasks pass through unchanged", () => {
    for (const task of HybridTaskSchema.options.filter((t) => !isDeviceOnly(t)))
      for (const mode of MODES)
        for (const device of DEVICES)
          expect(guardCall({ task, mode, device })).toEqual({ action: "call", mode, corrected: false });
  });
});

describe("cloud-only tasks", () => {
  it("never route booking_review, quote_draft, refine_options or change_check to the device, in any combination", () => {
    for (const input of everyInput()) {
      if (!["booking_review", "quote_draft", "refine_options", "change_check"].includes(input.task)) continue;
      const r = routeTask(input);
      if (r.kind === "model") expect(r.mode).toBe(MODE.ONLY_IN_CLOUD);
    }
  });
});

describe("change advice routing", () => {
  it("never sends the on-device change check to the cloud, whatever the input", () => {
    for (const input of everyInput()) {
      if (input.task !== "change_precheck") continue;
      expect(mayUseCloud(routeTask(input)), JSON.stringify(input)).toBe(false);
    }
  });
});
