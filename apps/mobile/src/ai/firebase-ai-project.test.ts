import { describe, expect, it } from "vitest";
import { resolveAiFirebaseProject } from "./firebase-ai-project";
const existing = { apiKey: "existing-public-key", projectId: "existing-paid", appId: "1:123:web:abc" };
const free = { apiKey: "free-public-firebase-key", projectId: "wibez-ai-test", appId: "1:456:web:def" };
describe("separate AI project", () => {
  it("preserves existing behavior unless an AI project is explicitly configured", () => {
    expect(resolveAiFirebaseProject({}, existing)).toEqual({ separate: false, options: existing });
  });
  it("uses all public settings from the AI project without mutating login configuration", () => {
    expect(resolveAiFirebaseProject(free, existing)).toEqual({ separate: true, options: free });
    expect(existing.projectId).toBe("existing-paid");
  });
  it("refuses partial settings instead of silently charging the original project", () => {
    for (const input of [{ projectId: free.projectId }, { apiKey: free.apiKey, projectId: free.projectId }, { appId: free.appId }]) {
      expect(() => resolveAiFirebaseProject(input, existing)).toThrow("incomplete");
    }
  });
  it("requires a Firebase web app ID rather than a Gemini secret key configuration", () => {
    expect(() => resolveAiFirebaseProject({ ...free, appId: "not-a-web-app-id" }, existing)).toThrow("Firebase web app");
  });
});
