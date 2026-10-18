import { Platform } from "react-native";
import { firebasePublicConfig } from "@wibez/core";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, sendSignInLinkToEmail } from "firebase/auth";

export async function sendFirebaseEmailLink(email: string, purpose: "registration" | "recovery") {
  const webUrl = process.env.EXPO_PUBLIC_AUTH_WEB_URL?.trim()
    || (Platform.OS === "web" ? "http://localhost:3000" : "");
  if (!webUrl) throw new Error("Set EXPO_PUBLIC_AUTH_WEB_URL to the WIBEZ web app to verify email.");
  const target = new URL("/login/complete", webUrl);
  if (target.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(target.hostname)) {
    throw new Error("Email verification web URL must use HTTPS.");
  }
  target.searchParams.set("purpose", purpose);
  const app = getApps().length ? getApp() : initializeApp(firebasePublicConfig);
  await sendSignInLinkToEmail(getAuth(app), email, { url: target.toString(), handleCodeInApp: true });
}
