import { describe, expect, it, vi } from "vitest";
import { registerWithOnboarding } from "./account-registration";
const body = { signup_ticket: "verified-ticket", display_name: "New member", password: "long-test-password" };
describe("new account routing", () => {
  it("saves the new session before opening questions, preserving an invite", async () => {
    const register = vi.fn().mockResolvedValue({ token: "new-session" });
    const save = vi.fn().mockResolvedValue(undefined);
    expect(await registerWithOnboarding(register, save, body, "/join/abc")).toEqual({ pathname: "/onboarding", params: { returnTo: "/join/abc" } });
    expect(register).toHaveBeenCalledWith(body);
    expect(save).toHaveBeenCalledWith("new-session");
  });
  it("routes ordinary signup to questions before Chats, without a client feature flag", async () => {
    const route = await registerWithOnboarding(async () => ({ token: "session" }), async () => {}, body);
    expect(route.pathname).toBe("/onboarding");
    expect(route.params.returnTo).toBe("/(tabs)/groups");
  });
  it("does not route after a failed registration or session save", async () => {
    const save = vi.fn();
    await expect(registerWithOnboarding(vi.fn().mockRejectedValue(new Error("Registration failed")), save, body)).rejects.toThrow("Registration failed");
    expect(save).not.toHaveBeenCalled();
    await expect(registerWithOnboarding(async () => ({ token: "session" }), vi.fn().mockRejectedValue(new Error("Storage failed")), body)).rejects.toThrow("Storage failed");
  });
});
