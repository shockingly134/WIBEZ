import { applicationDefault, cert, type AppOptions } from "firebase-admin/app";

export type AdminConfiguration = {
  projectId: string; mode: string; clientEmail: string; privateKey: string;
};

/** Explicit mode: incomplete certificates must never fall back to ambient ADC. */
export function adminConfigurationReady(config: AdminConfiguration): boolean {
  if (!config.projectId) return false;
  if (config.mode === "adc") return !config.clientEmail && !config.privateKey;
  return config.mode === "certificate" && !!config.clientEmail && !!config.privateKey;
}

export function firebaseAdminOptions(config: AdminConfiguration): AppOptions {
  if (!adminConfigurationReady(config)) throw new Error("Firebase Admin configuration is incomplete or ambiguous.");
  return {
    projectId: config.projectId,
    credential: config.mode === "adc" ? applicationDefault() : cert({
      projectId: config.projectId, clientEmail: config.clientEmail, privateKey: config.privateKey,
    }),
  };
}
