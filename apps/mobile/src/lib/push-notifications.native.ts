import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Crypto from "expo-crypto";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./session";

type Result = { status: "ready" | "denied" | "unsupported" | "needs_build" | "missing_project"; message: string };
const INSTALLATION_KEY = "wibez.push.installation";
let foregroundSound = false;
let foregroundBadges = false;
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowAlert: true, shouldShowBanner: true, shouldShowList: true, shouldPlaySound: foregroundSound, shouldSetBadge: foregroundBadges }) });

/** No system permission prompt until the user taps Enable in settings. The
 * root may refresh an already approved token when an identity changes. */
export async function registerPushNotifications(options: { askPermission?: boolean } = {}): Promise<Result> {
  if (!Device.isDevice || Constants.appOwnership === "expo") return { status: "needs_build", message: "Use a physical iPhone or Android phone with a WIBEZ development build. Expo Go cannot test this push setup." };
  if (Platform.OS !== "ios" && Platform.OS !== "android") return { status: "unsupported", message: "Use the in-app inbox on this device." };
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return { status: "missing_project", message: "An EAS project ID and APNs/FCM credentials must be configured before push can connect." };
  if (Platform.OS === "android") {
    const channel = (name: string, sound: boolean, vibration: boolean) => Notifications.setNotificationChannelAsync(name, { name: sound ? vibration ? "WIBEZ alerts" : "WIBEZ sound" : vibration ? "WIBEZ vibration" : "WIBEZ silent", importance: Notifications.AndroidImportance.DEFAULT, sound: sound ? "default" : null, enableVibrate: vibration, vibrationPattern: vibration ? [0, 200] : [0], showBadge: true });
    await Promise.all([channel("wibez-alerts", true, true), channel("wibez-sound", true, false), channel("wibez-vibrate", false, true), channel("wibez-silent", false, false)]);
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && options.askPermission && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return { status: "denied", message: permission.canAskAgain ? "Tap Enable push to allow WIBEZ notifications." : "Notifications are disabled. Enable them in your phone’s settings." };
  const { settings } = await api.notifications.settings();
  foregroundSound = settings.sound; foregroundBadges = settings.badges;
  if (!settings.badges) await Notifications.setBadgeCountAsync(0);
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  let installation = await AsyncStorage.getItem(INSTALLATION_KEY);
  if (!installation) { installation = Crypto.randomUUID(); await AsyncStorage.setItem(INSTALLATION_KEY, installation); }
  await api.notifications.registerDevice({ installation_id: installation, token: token.data, platform: Platform.OS });
  return { status: "ready", message: "Push is connected on this phone. Your phone’s notification and Focus settings still apply." };
}
export async function removePushRegistration() {
  const installation = await AsyncStorage.getItem(INSTALLATION_KEY);
  if (installation) await api.notifications.removeDevice(installation);
  await Notifications.setBadgeCountAsync(0);
}
export function listenForNotificationResponses(onOpen: (url: string) => void) {
  const open = () => onOpen("/settings/notifications");
  const subscription = Notifications.addNotificationResponseReceivedListener(open);
  void Notifications.getLastNotificationResponseAsync().then(async response => { if (response) { open(); await Notifications.clearLastNotificationResponseAsync(); } }).catch(() => undefined);
  return () => subscription.remove();
}
