import { useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api, isSignedIn, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Avatar, Button, ErrorNotice, Loading, Screen } from "@/components/ui";
import { space, type, useTheme } from "@/components/theme";

export default function JoinGroup() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const { t } = useTheme();
  const preview = useApi(() => api.previewInvite(token!), [token]);
  const signedIn = useSyncExternalStore(onSessionChange, isSignedIn, isSignedIn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function accept() {
    if (!signedIn) { router.push({ pathname: "/sign-in", params: { returnTo: `/join/${token}` } }); return; }
    if (busy) return;
    setBusy(true); setError(null);
    try { const result = await api.acceptInvite(token!); router.replace(`/groups/${result.group.id}/chat`); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not join this group"); }
    finally { setBusy(false); }
  }
  if (!preview.data && preview.loading) return <Screen><Loading /></Screen>;
  if (preview.error) return <Screen><ErrorNotice message={preview.error} onRetry={preview.reload} /></Screen>;
  const invite = preview.data;
  return <Screen><View style={{ padding: space.lg, gap: space.lg }}>
    <Avatar name={invite?.group.name ?? "Group"} url={invite?.group.avatar_url} size={72} />
    <Text style={{ ...type.title, color: t.text }}>{invite?.group.name}</Text>
    <Text style={{ ...type.body, color: t.muted }}>{invite?.group.member_count} members · Chat and plan activities together.</Text>
    {!invite?.valid && <Text style={{ ...type.body, color: t.red }}>This invite is unavailable. Ask a group admin for a new link.</Text>}
    {error && <Text accessibilityRole="alert" style={{ ...type.body, color: t.red }}>{error}</Text>}
    <Button label={busy ? "Joining…" : signedIn ? "Join group" : "Sign in to join"} disabled={busy || !invite?.valid} onPress={() => void accept()} />
  </View></Screen>;
}
