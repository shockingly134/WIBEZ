import { useState } from "react";
import { Image, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Button, Touchable } from "./ui";
import { type, useTheme } from "./theme";
export type PickedPhoto = { uri: string; base64: string; mime: string };
export function PhotoPicker({
  photo,
  onChange,
}: {
  photo: PickedPhoto | null;
  onChange: (value: PickedPhoto | null) => void;
}) {
  const { t } = useTheme();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function pick() {
    setError("");
    setBusy(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        base64: true,
        quality: 0.55,
        allowsEditing: true,
      });
      if (!result.canceled) {
        const asset = result.assets[0];
        if (!asset?.base64)
          throw new Error("Could not read this photo. Try JPEG or PNG.");
        if (asset.base64.length > 1398104)
          throw new Error(
            "Choose a smaller photo (up to 1 MB). Cropping it can help.",
          );
        onChange({
          uri: asset.uri,
          base64: asset.base64,
          mime: asset.base64.startsWith("/9j/")
            ? "image/jpeg"
            : asset.base64.startsWith("iVBORw0KGgo")
              ? "image/png"
              : asset.base64.startsWith("UklGR")
                ? "image/webp"
                : (asset.mimeType ?? "image/jpeg"),
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo library unavailable");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      {photo && (
        <Image
          source={{ uri: photo.uri }}
          style={{ width: "100%", height: 260, borderRadius: 24 }}
          resizeMode="cover"
        />
      )}
      <Button
        label={
          busy ? "Opening photos…" : photo ? "Change photo" : "Choose a photo"
        }
        onPress={() => void pick()}
        disabled={busy}
        variant="secondary"
      />
      {photo && (
        <Touchable
          onPress={() => onChange(null)}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text style={{ ...type.small, color: t.red }}>Remove photo</Text>
        </Touchable>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ ...type.small, color: t.red }}>
          {error}
        </Text>
      )}
    </View>
  );
}
