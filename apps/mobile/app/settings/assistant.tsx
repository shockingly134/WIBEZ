import { useState } from "react";
import { Linking, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { AssistantAction } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import { AssistantActionReview } from "@/components/assistant-action";
import { Button, Card, ErrorNotice, Loading, Screen, Touchable } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";

export default function AssistantSettings() {
  const { t } = useTheme(), s = styles();
  const overview = useApi(() => api.assistant.overview()), memory = useApi(() => api.assistant.memory());
  const [preference, setPreference] = useState(""), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [action, setAction] = useState<AssistantAction | null>(null), [disconnecting, setDisconnecting] = useState(false);
  async function perform(operation: () => Promise<unknown>) {
    if (busy) return; setBusy(true); setError(null); setNotice(null);
    try { await operation(); await overview.reload(); await memory.reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save that change."); }
    finally { setBusy(false); }
  }
  return <Screen><ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <Text style={s.heading}>Assistant settings</Text><Text style={s.copy}>Manage calendar access and saved preferences.</Text>
    {overview.loading && !overview.data && <Loading />}
    {overview.error && <ErrorNotice message={overview.error} onRetry={overview.reload} />}
    {error && <Text accessibilityRole="alert" style={{ color: t.red }}>{error}</Text>}
    {notice && <Text accessibilityLiveRegion="polite" style={{ color: t.green }}>{notice}</Text>}
    <Card style={{ gap: 14 }}><View style={s.row}><Ionicons name="calendar-outline" size={24} color={t.blue} /><Text style={s.title}>Your main calendar</Text></View><Text style={s.copy}>Use the Google account matching your verified WIBEZ email. Plans go to your primary calendar. WIBEZ checks for conflicts and only edits entries it created. Google edits do not change group plans.</Text>
      <Text style={s.name}>{overview.data?.calendar.connected ? "Google Calendar connected" : "Google Calendar not connected"}</Text>
      {!overview.data?.calendar.configured && <Text style={s.copy}>Google Calendar is not configured yet.</Text>}
      {overview.data?.calendar.error && <Text style={{ color: t.red }}>{overview.data.calendar.error}</Text>}
      {overview.data?.calendar.connected ? <><Button label="Disconnect Google Calendar" variant="secondary" disabled={busy} onPress={() => setDisconnecting(true)} />{disconnecting && <View style={{ gap: 10 }}><Text style={s.copy}>Disconnecting removes WIBEZ access. Entries already on your calendar stay there.</Text><Button label="Confirm disconnect" variant="danger" disabled={busy} onPress={() => void perform(async () => { await api.assistant.calendar.disconnect(); setDisconnecting(false); })} /><Button label="Keep connected" variant="ghost" onPress={() => setDisconnecting(false)} /></View>}</> : <Button label={busy ? "Opening Google…" : "Connect Google Calendar"} disabled={busy || !overview.data?.calendar.configured || !overview.data?.calendar.identity_ready} onPress={() => void perform(async () => { const { url } = await api.assistant.calendar.connect(); const target = new URL(url); if (target.protocol !== "https:" || target.hostname !== "accounts.google.com") throw Error("Google returned an unexpected sign-in address."); await Linking.openURL(url); setNotice("Complete Google sign-in, then return here and refresh."); })} />}
      <Button label="Refresh connection" variant="ghost" onPress={overview.reload} />
    </Card>
    {overview.data?.calendar.connected && <Card style={{ gap: 14 }}><Text style={s.title}>Choose a plan to add</Text><Text style={s.copy}>Finalise a plan with explicit yes votes before adding it. Singapore time.</Text>{overview.data.upcoming.map((plan) => <View key={plan.id} style={{ gap: 8 }}><Text style={s.name}>{plan.title}</Text><Text style={s.copy}>{plan.start ? sgDate(plan.start) : "Date not finalised"}</Text><View style={s.row}><Button full={false} label="Review calendar entry" variant="secondary" disabled={busy || !plan.start || !["accepted", "booked", "self_serve"].includes(plan.status)} onPress={() => void perform(async () => setAction(await api.assistant.createAction({ kind: "calendar_sync", payload: { request_id: plan.id } })))} /><Button full={false} label="Remove entry" variant="ghost" disabled={busy} onPress={() => void perform(async () => { await api.assistant.calendar.remove(plan.id); setNotice("WIBEZ calendar entry removed."); })} /></View></View>)}{!overview.data.upcoming.length && <Text style={s.copy}>Your upcoming plans will appear here.</Text>}</Card>}
    {action && <AssistantActionReview groups={overview.data?.groups} action={action} onChange={setAction} />}
    <Card style={{ gap: 14 }}><View style={s.row}><Ionicons name="finger-print-outline" size={24} color={t.violet} /><Text style={s.title}>Saved preferences</Text></View><View style={s.row}><View style={{ flex: 1 }}><Text style={s.name}>Personal memory</Text><Text style={s.copy}>Off by default. Only preferences you save are remembered. Delete them at any time.</Text></View><Switch accessibilityLabel="Enable assistant personal memory" disabled={busy} value={overview.data?.memory_enabled ?? false} onValueChange={(enabled) => void perform(() => api.assistant.updateSettings({ memory_enabled: enabled }))} /></View>
      {overview.data?.memory_enabled && <><Text style={s.name}>Preference</Text><TextInput accessibilityLabel="Preference to remember" style={s.input} placeholder="For example: prefer indoor plans under S$30" placeholderTextColor={t.dim} value={preference} onChangeText={setPreference} maxLength={1000} multiline /><Button label="Save preference" disabled={busy || !preference.trim()} onPress={() => void perform(async () => { await api.assistant.remember({ content: preference.trim() }); setPreference(""); })} /></>}
      {memory.error && <ErrorNotice message={memory.error} onRetry={memory.reload} />}{memory.data?.map((item) => <View key={item.id} style={s.row}><Text style={[s.copy, { flex: 1 }]}>{item.content}</Text><Touchable accessibilityLabel={`Forget ${item.content}`} disabled={busy} onPress={() => void perform(() => api.assistant.forget(item.id))} style={s.icon}><Ionicons name="trash-outline" size={21} color={t.red} /></Touchable></View>)}{!memory.data?.length && <Text style={s.copy}>Nothing saved.</Text>}{!!memory.data?.length && <Button label="Forget all saved preferences" variant="danger" disabled={busy} onPress={() => void perform(() => api.assistant.clearMemory())} />}
    </Card>
    <Card style={{ gap: 14 }}><Text style={s.title}>Notifications</Text><Text style={s.copy}>Set previews, quiet hours, reminders and optional suggestions.</Text><Button label="Notification settings & inbox" variant="secondary" onPress={() => router.push("/settings/notifications")} /></Card>
    <Text style={s.copy}>W uses selected chats, plans and balances. You approve actions. It cannot send payments or finalise plans.</Text>
  </ScrollView></Screen>;
}
const styles = makeStyles((t) => ({ content: { padding: 22, gap: 20, maxWidth: 680, width: "100%", alignSelf: "center", paddingBottom: 50 }, heading: { ...type.display, color: t.text }, title: { ...type.heading, color: t.text, flexShrink: 1 }, name: { ...type.bodyMed, color: t.text }, copy: { ...type.small, color: t.muted, lineHeight: 22 }, row: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }, input: { padding: 14, backgroundColor: t.surfaceAlt, color: t.text, borderRadius: 14, minHeight: 70, fontSize: 16 }, icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" } }));
