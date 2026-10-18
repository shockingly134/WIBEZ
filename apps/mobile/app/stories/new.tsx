import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { Button, Screen } from "@/components/ui";
import { PhotoPicker, type PickedPhoto } from "@/components/photo-picker";
import { type, useTheme } from "@/components/theme";
export default function NewStory() {
  const { t } = useTheme();
  const [photo, setPhoto] = useState<PickedPhoto | null>(null),
    [caption, setCaption] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function publish() {
    if (!photo || busy) return;
    setBusy(true);
    setError("");
    try {
      const uploaded = await api.uploadPhoto(photo.mime, photo.base64);
      await api.createStory(uploaded.url, caption.trim());
      router.replace("/feed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not publish");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          gap: 22,
          maxWidth: 600,
          width: "100%",
          alignSelf: "center",
        }}
      >
        <Text style={{ ...type.display, color: t.text }}>Your next story.</Text>
        <Text style={{ ...type.body, color: t.muted }}>
          Visible to the Wibez community for 24 hours.
        </Text>
        <PhotoPicker photo={photo} onChange={setPhoto} />
        <View style={{ gap: 8 }}>
          <Text style={{ ...type.smallMed, color: t.text }}>Caption</Text>
          <TextInput
            accessibilityLabel="Story caption"
            multiline
            value={caption}
            onChangeText={setCaption}
            maxLength={500}
            placeholder="A little context…"
            placeholderTextColor={t.muted}
            style={{
              ...type.body,
              color: t.text,
              padding: 16,
              borderRadius: 20,
              backgroundColor: t.surface,
              minHeight: 90,
            }}
          />
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.red }}>
            {error}
          </Text>
        )}
        <Button
          label={busy ? "Publishing…" : "Share story"}
          disabled={busy || !photo}
          onPress={() => void publish()}
        />
        <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
      </ScrollView>
    </Screen>
  );
}
