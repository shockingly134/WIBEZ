export type PushRegistrationResult = { status: "ready" | "denied" | "unsupported" | "needs_build" | "missing_project"; message: string };
export async function registerPushNotifications(_options: { askPermission?: boolean } = {}): Promise<PushRegistrationResult> {
  return { status: "unsupported", message: "Browser preview uses the in-app inbox. Push notifications need an iOS or Android development build." };
}
export async function removePushRegistration() { /* Browser has no native token. */ }
export function listenForNotificationResponses(_onOpen: (url: string) => void) { return () => {}; }
