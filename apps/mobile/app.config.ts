import type { ExpoConfig } from "expo/config";
import app from "./app.json";
export default (): ExpoConfig => ({
  ...app.expo,
  extra: {
    ...(process.env.EXPO_PUBLIC_EAS_PROJECT_ID ? { eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID } } : {}),
  },
}) as ExpoConfig;
