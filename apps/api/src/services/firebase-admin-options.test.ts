import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("firebase-admin/app", () => ({ applicationDefault: vi.fn(() => ({ kind: "adc" })), cert: vi.fn(() => ({ kind: "certificate" })) }));
import { applicationDefault, cert } from "firebase-admin/app";
import { adminConfigurationReady, firebaseAdminOptions } from "./firebase-admin-options";

const base = { projectId: "wibezhackathon", mode: "adc", clientEmail: "", privateKey: "" };
beforeEach(() => vi.clearAllMocks());
describe("Firebase Admin credential selection", () => {
  it("uses attached-identity ADC only when selected and keeps the target project explicit", () => {
    expect(adminConfigurationReady(base)).toBe(true);
    expect(firebaseAdminOptions(base)).toEqual({ projectId: "wibezhackathon", credential: { kind: "adc" } });
    expect(applicationDefault).toHaveBeenCalledTimes(1);
    expect(cert).not.toHaveBeenCalled();
  });
  it("preserves complete certificate configuration without selecting ambient ADC", () => {
    const config = { ...base, mode: "certificate", clientEmail: "synthetic@example.test", privateKey: "mock-key" };
    expect(firebaseAdminOptions(config)).toEqual({ projectId: "wibezhackathon", credential: { kind: "certificate" } });
    expect(cert).toHaveBeenCalledWith({ projectId: "wibezhackathon", clientEmail: config.clientEmail, privateKey: config.privateKey });
    expect(applicationDefault).not.toHaveBeenCalled();
  });
  it.each([
    { mode: "certificate" }, { mode: "invalid" }, { projectId: "" },
    { clientEmail: "old@example.test" }, { privateKey: "old-key" },
  ])("fails closed for incomplete, ambiguous or invalid configuration %o", override => {
    const config = { ...base, ...override };
    expect(adminConfigurationReady(config)).toBe(false);
    expect(() => firebaseAdminOptions(config)).toThrow("Firebase Admin configuration is incomplete or ambiguous.");
    expect(applicationDefault).not.toHaveBeenCalled(); expect(cert).not.toHaveBeenCalled();
  });
});
