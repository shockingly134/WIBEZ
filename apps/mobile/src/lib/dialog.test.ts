import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmAction, notify } from "./dialog";

const platform = vi.hoisted(() => ({ OS: "web" as "web" | "ios" }));
const alert = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({ Platform: platform, Alert: { alert } }));


afterEach(() => { vi.unstubAllGlobals(); alert.mockReset(); platform.OS = "web"; });

describe("dialogs work on web as well as native (B50)", () => {
  it("notify shows a browser alert on web, where React Native's Alert does nothing", () => {
    const browserAlert = vi.fn();
    vi.stubGlobal("alert", browserAlert);
    notify("Could not delete", "Try again");
    expect(browserAlert).toHaveBeenCalledWith("Could not delete\n\nTry again");
    expect(alert).not.toHaveBeenCalled();
  });

  it("confirmAction runs the action on web only when the person confirms", async () => {
    const onConfirm = vi.fn();
    vi.stubGlobal("confirm", vi.fn(() => false));
    confirmAction("Delete your account?", "This cannot be undone.", onConfirm);
    expect(onConfirm).not.toHaveBeenCalled();
    vi.stubGlobal("confirm", vi.fn(() => true));
    confirmAction("Delete your account?", "This cannot be undone.", onConfirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("uses the native Alert with a cancel and a destructive button on phones", () => {
    platform.OS = "ios";
    confirmAction("Delete your account?", "This cannot be undone.", () => {}, "Delete", { dismissLabel: "Keep it" });
    const buttons = alert.mock.calls[0]![2] as { text: string; style: string }[];
    expect(buttons.map((b) => [b.text, b.style])).toEqual([["Keep it", "cancel"], ["Delete", "destructive"]]);
  });

  it("no screen calls Alert.alert directly, so no dialog is silently dropped on web", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(join(root, "app"));
    walk(join(root, "src"));
    const offenders = files
      .filter((f) => !f.endsWith(join("src", "lib", "dialog.ts")))
      .filter((f) => /\bAlert\.alert\(/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });
});
