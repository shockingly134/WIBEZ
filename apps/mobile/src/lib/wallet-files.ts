import { Platform } from "react-native";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

export type QrImage = { toDataURL(callback: (data: string) => void): void };
/** A QR image is useful on the same phone: bank apps can import the saved image. */
export async function saveQr(qr: QrImage | null) {
  if (!qr) throw new Error("Wait for the QR code to load, then try again.");
  const base64 = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Could not export the QR. Try again.")), 10_000);
    qr.toDataURL(data => { clearTimeout(timer); resolve(data); });
  });
  if (Platform.OS === "web") {
    const link = document.createElement("a"); link.download = "wibez-paynow.png";
    link.href = `data:image/png;base64,${base64}`; link.click();
  } else {
    if (!FileSystem.cacheDirectory || !await Sharing.isAvailableAsync()) throw new Error("Image sharing is unavailable. You can take a screenshot of this QR instead.");
    const file = `${FileSystem.cacheDirectory}wibez-paynow-${Date.now()}.png`;
    try {
      await FileSystem.writeAsStringAsync(file, base64, { encoding: FileSystem.EncodingType.Base64 });
      await Sharing.shareAsync(file, { mimeType: "image/png", dialogTitle: "Save PayNow QR" });
    } finally { await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => undefined); }
  }
}
