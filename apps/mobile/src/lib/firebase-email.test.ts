import { afterEach, describe, expect, it, vi } from "vitest";
const firebase = vi.hoisted(() => ({ auth: { app: { options: { projectId: "test-project" } } }, send: vi.fn(), valid: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("firebase/app", () => ({ getApps: () => [{}], getApp: () => ({}), initializeApp: vi.fn() }));
vi.mock("firebase/auth", () => ({ getAuth: () => firebase.auth, sendSignInLinkToEmail: firebase.send, isSignInWithEmailLink: firebase.valid, signInWithEmailLink: firebase.signIn, signOut: firebase.signOut }));
import { sendFirebaseEmailLink, verifyFirebaseEmailLink } from "./firebase-email";
import { emailVerificationContext, emailVerificationTarget } from "./email-verification";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("main app email verification", () => {
  it("uses the current app origin even with a legacy website URL configured", async () => {
    vi.stubGlobal("window", { location: { origin: "http://localhost:8081" } });
    vi.stubEnv("EXPO_PUBLIC_AUTH_WEB_URL", "http://localhost:3000");
    await sendFirebaseEmailLink("person@example.com", "registration", "/join/group-token");
    expect(firebase.send).toHaveBeenCalledWith(firebase.auth, "person@example.com", { url: "http://localhost:8081/auth/complete?purpose=registration&returnTo=%2Fjoin%2Fgroup-token", handleCodeInApp: true });
  });
  it("keeps deployed signup on its HTTPS origin", () => {
    expect(emailVerificationTarget("https://app.example.com", "recovery")).toBe("https://app.example.com/auth/complete?purpose=recovery");
    expect(() => emailVerificationTarget("http://app.example.com", "registration")).toThrow("HTTPS");
    expect(() => emailVerificationTarget("javascript:alert(1)", "registration")).toThrow();
  });
  it("reads direct and Firebase-wrapped callbacks without accepting external return destinations", () => {
    const url = emailVerificationTarget("http://localhost:8081", "recovery", "/join/abc");
    expect(emailVerificationContext(url)).toEqual({ purpose: "recovery", returnTo: "/join/abc" });
    expect(emailVerificationContext(`https://project.firebaseapp.com/__/auth/action?continueUrl=${encodeURIComponent(url)}`)).toEqual({ purpose: "recovery", returnTo: "/join/abc" });
    expect(emailVerificationContext("http://localhost:8081/auth/complete?returnTo=https://evil.example")).toEqual({ purpose: "registration", returnTo: "/(tabs)/groups" });
  });
  it("exchanges the actual email link for proof, then clears the Firebase session", async () => {
    const link = "http://localhost:8081/auth/complete?mode=signIn&oobCode=test";
    firebase.valid.mockReturnValue(true);
    firebase.signOut.mockResolvedValue(undefined);
    firebase.signIn.mockResolvedValue({ user: { getIdToken: async () => "firebase-proof" } });
    expect(await verifyFirebaseEmailLink(" person@example.com ", link)).toBe("firebase-proof");
    expect(firebase.signIn).toHaveBeenCalledWith(firebase.auth, "person@example.com", link);
    expect(firebase.signOut).toHaveBeenCalledWith(firebase.auth);
  });
  it("rejects invalid links before contacting Firebase sign-in", async () => {
    firebase.valid.mockReturnValue(false);
    await expect(verifyFirebaseEmailLink("person@example.com", "http://localhost:8081/auth/complete")).rejects.toThrow("invalid or expired");
    expect(firebase.signIn).not.toHaveBeenCalled();
  });
  it("does not misreport Firebase project setup errors as a successful email send", async () => {
    vi.stubGlobal("window", { location: { origin: "http://localhost:8081" } });
    firebase.send.mockRejectedValue({ code: "auth/configuration-not-found" });
    await expect(sendFirebaseEmailLink("person@example.com", "registration")).rejects.toThrow("test-project");
  });
});
