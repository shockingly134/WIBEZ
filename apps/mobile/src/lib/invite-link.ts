import * as Linking from "expo-linking";

/** Use the installed app/Expo/web origin until an owned HTTPS invite domain exists. */
export function inviteLink(token: string) {
  const base = process.env.EXPO_PUBLIC_INVITE_BASE_URL;
  return base ? `${base.replace(/\/$/, "")}/join/${encodeURIComponent(token)}` : Linking.createURL(`/join/${encodeURIComponent(token)}`);
}
