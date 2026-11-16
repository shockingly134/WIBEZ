import { useState } from "react";
import { Image, Platform, Text, View } from "react-native";
import { confirmAction } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, ErrorNotice, ListSkeleton } from "@/components/ui";
import { makeStyles, space, type } from "@/components/theme";

/** Private bytes are fetched only on demand and never exposed as a public URL. */
type ReceiptViewerProps = { receiptId: string; label?: string; onDeleted?: () => void };
export function ReceiptViewer(props: ReceiptViewerProps) {
  return <ReceiptViewerBody key={props.receiptId} {...props} />;
}
function ReceiptViewerBody({ receiptId, label = "View private receipt", onDeleted }: ReceiptViewerProps) {
  const styles = useStyles();
  const [opened, setOpened] = useState(false);
  const [deleted, setDeleted] = useState(false);
  if (deleted) return <Text style={styles.note}>Private receipt file deleted. The saved expense and split remain.</Text>;
  return <View style={styles.content}>
    <Button label={opened ? "Hide receipt" : label} variant="secondary" onPress={() => setOpened((value) => !value)} />
    {opened ? <ReceiptContent receiptId={receiptId} onDeleted={() => { setOpened(false); setDeleted(true); onDeleted?.(); }} /> : null}
  </View>;
}
function ReceiptContent({ receiptId, onDeleted }: { receiptId: string; onDeleted: () => void }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const receipt = useApi(() => api.walletPlus.receiptImage(receiptId), [receiptId]);
  function deleteFile() {
    confirmAction("Delete the original receipt file?", "This removes your private upload and scan. The saved expense, split and correction history remain.", async () => {
      setBusy(true); setError(null);
      try { await api.walletPlus.deleteReceipt(receiptId); onDeleted(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete this receipt. Try again."); setBusy(false); }
    }, "Delete original file");
  }
  async function openFile() {
    if (!receipt.data) return;
    setBusy(true); setError(null);
    try {
      const extension = receipt.data.mime_type === "application/pdf" ? "pdf" : receipt.data.mime_type === "image/png" ? "png" : "jpg";
      const name = `wibez-receipt-${receiptId}.${extension}`;
      if (Platform.OS === "web") {
        const bytes = Uint8Array.from(atob(receipt.data.base64), (character) => character.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: receipt.data.mime_type }));
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = name;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const FileSystem = await import("expo-file-system");
        const Sharing = await import("expo-sharing");
        if (!FileSystem.cacheDirectory || !await Sharing.isAvailableAsync()) throw new Error("File sharing is unavailable on this device.");
        const path = `${FileSystem.cacheDirectory}${name}`;
        try {
          await FileSystem.writeAsStringAsync(path, receipt.data.base64, { encoding: FileSystem.EncodingType.Base64 });
          await Sharing.shareAsync(path, { mimeType: receipt.data.mime_type, dialogTitle: "Open receipt" });
        } finally { await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => undefined); }
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open this receipt. Try again."); }
    finally { setBusy(false); }
  }
  return <View style={styles.content}>
    <Text style={styles.note}>Only you can view this uploaded file. Sharing creates a copy outside WIBEZ.</Text>
    {receipt.loading && !receipt.data ? <ListSkeleton rows={1} /> : null}
    {receipt.error ? <ErrorNotice message={receipt.error} onRetry={receipt.reload} /> : null}
    {receipt.data?.mime_type.startsWith("image/") ? <Image source={{ uri: `data:${receipt.data.mime_type};base64,${receipt.data.base64}` }} style={styles.image} resizeMode="contain" accessibilityLabel="Your uploaded receipt" /> : null}
    {receipt.data ? <Button label={busy ? "Working…" : Platform.OS === "web" ? "Download receipt" : "Open or share receipt"} variant="secondary" disabled={busy} onPress={() => void openFile()} /> : null}
    {error ? <Text accessibilityRole="alert" style={styles.note}>{error}</Text> : null}
    <Button label="Delete original file" variant="ghost" disabled={busy} onPress={deleteFile} />
  </View>;
}

const useStyles = makeStyles((t) => ({ content: { gap: space.sm }, note: { ...type.small, color: t.muted }, image: { width: "100%", height: 380, backgroundColor: t.surfaceAlt, borderRadius: 12 } }));
