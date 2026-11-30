import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { Stack, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { notificationCategories, notificationSettingsSchema, type NotificationCategory, type NotificationSettings } from "@wibez/core";
import { Button, Card, Screen, Touchable } from "@/components/ui";
import { makeStyles, useTheme } from "@/components/theme";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { registerPushNotifications, removePushRegistration } from "@/lib/push-notifications";

const labels: Record<NotificationCategory, string> = { plan: "Plans & reminders", chat: "Group messages", expense: "Expenses & budgets", assistant: "AI assistant" };
export default function NotificationsScreen() {
  const { t } = useTheme(); const s = useStyles();
  const source = useApi(() => api.notifications.settings());
  const inbox = useApi(() => api.notifications.inbox());
  const [draft, setDraft] = useState<NotificationSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState<string | null>(null);
  useEffect(() => { if (source.data && !dirty) setDraft(source.data.settings); }, [source.data, dirty]);
  const change = <K extends keyof NotificationSettings>(key: K, value: NotificationSettings[K]) => { setDirty(true); setDraft(old => old ? { ...old, [key]: value } : null); };
  async function save() {
    const parsed = notificationSettingsSchema.safeParse(draft);
    if (!parsed.success) { setMessage("Use 24-hour times such as 22:00 and 08:00."); return; }
    setBusy(true); setMessage(null);
    try {
      await api.notifications.updateSettings(parsed.data);
      setMessage("Preferences saved.");
      try { await registerPushNotifications(); } catch { setMessage("Preferences saved. Push could not reconnect; try Enable push again."); }
      await source.reload(); setDirty(false);
    }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save preferences."); }
    finally { setBusy(false); }
  }
  async function push(enable: boolean) {
    setBusy(true); setMessage(null);
    try { if (enable) { const result = await registerPushNotifications({ askPermission: true }); setMessage(result.message); } else { await removePushRegistration(); setMessage("Push disconnected on this phone. Your in-app inbox remains available."); } await source.reload(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not connect notifications."); } finally { setBusy(false); }
  }
  const toggle = (label: string, value: boolean, onChange: (next: boolean) => void, hint?: string) => <View style={s.row}><View style={s.flex}><Text style={s.label}>{label}</Text>{hint ? <Text style={s.hint}>{hint}</Text> : null}</View><Switch accessibilityLabel={label} disabled={busy} value={value} onValueChange={onChange} trackColor={{ false: t.border, true: t.brand }} /></View>;
  const choices = (values: readonly string[], selected: string, onSelect: (next: string) => void) => <View style={s.choices}>{values.map(value => <Touchable key={value} disabled={busy} selected={value === selected} accessibilityLabel={value.replaceAll("_", " ")} onPress={() => onSelect(value)} style={[s.choice, { backgroundColor: selected === value ? t.violetSoft : t.surfaceAlt }]}><Text style={{ color: selected === value ? t.violet : t.muted, fontWeight: "600", textTransform: "capitalize" }}>{value.replaceAll("_", " ")}</Text></Touchable>)}</View>;
  return <Screen><Stack.Screen options={{ title: "Notifications" }} /><ScrollView contentContainerStyle={s.content}>
    <View style={s.heading}><Ionicons name="notifications-outline" size={28} color={t.brand} /><Text style={s.title}>Notification preferences</Text><Text style={s.hint}>Choose alerts, timing and lock-screen previews.</Text></View>
    {message ? <Card tone="brand"><Text accessibilityLiveRegion="polite" style={s.label}>{message}</Text></Card> : null}
    {source.error ? <Card><Text style={s.label}>{source.error}</Text><Button label="Try again" onPress={() => void source.reload()} /></Card> : null}
    {!draft && source.loading ? <ActivityIndicator color={t.brand} /> : null}
    <Card><Text style={s.section}>Delivery</Text><Text style={s.hint}>{Platform.OS === "web" ? "Use the inbox in this browser. Push needs a device build." : "Push uses your phone’s permissions. Focus mode and Android channels can override these preferences."}</Text>{!source.data?.delivery.push_configured ? <Text style={s.hint}>Push is not configured. Inbox updates still work.</Text> : null}<Button label="Enable push on this phone" disabled={busy || Platform.OS === "web"} onPress={() => void push(true)} /><Button label="Disconnect this phone" variant="ghost" disabled={busy || Platform.OS === "web"} onPress={() => void push(false)} />{Platform.OS !== "web" ? <Button label="Open phone settings" variant="ghost" onPress={() => void Linking.openSettings()} /> : null}<Button label="Send test update" variant="secondary" disabled={busy} onPress={async () => { setBusy(true); try { await api.notifications.testNotification(); setMessage("Test queued. Quiet hours and category settings still apply."); await inbox.reload(); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not send test."); } finally { setBusy(false); } }} /></Card>
    {draft ? <>
      <Card><Text style={s.section}>Alert categories</Text>{notificationCategories.map(category => <View key={category} style={s.setting}><Text style={s.label}>{labels[category]}</Text>{choices(["immediate", "digest", "off"], draft.categories[category], value => change("categories", { ...draft.categories, [category]: value as "immediate" | "digest" | "off" }))}</View>)}<Text style={s.hint}>Digest arrives daily at 7pm Singapore time, subject to quiet hours. Off disables new notifications in that category.</Text></Card>
      <Card><Text style={s.section}>Lock screen & feedback</Text>{choices(["title_only", "full"], draft.preview, value => change("preview", value as "title_only" | "full"))}<Text style={s.hint}>Title only hides private details. Full previews may reveal plan names on your lock screen.</Text>{toggle("Sound", draft.sound, value => change("sound", value))}{toggle("Vibration", draft.vibration, value => change("vibration", value), "Android channels support separate controls. iOS vibration follows system settings.")}{toggle("App badges", draft.badges, value => change("badges", value))}</Card>
      <Card><Text style={s.section}>Quiet hours · Singapore time</Text>{toggle("Pause alerts overnight", draft.quiet_enabled, value => change("quiet_enabled", value))}<View style={s.choices}><View style={s.flex}><Text style={s.hint}>From (24h)</Text><TextInput accessibilityLabel="Quiet hours start" editable={!busy} style={s.input} value={draft.quiet_start} onChangeText={value => change("quiet_start", value)} maxLength={5} placeholder="22:00" placeholderTextColor={t.muted} /></View><View style={s.flex}><Text style={s.hint}>Until (24h)</Text><TextInput accessibilityLabel="Quiet hours end" editable={!busy} style={s.input} value={draft.quiet_end} onChangeText={value => change("quiet_end", value)} maxLength={5} placeholder="08:00" placeholderTextColor={t.muted} /></View></View><Text style={s.hint}>Allow selected categories through WIBEZ quiet hours. This cannot bypass your phone’s Focus or Do Not Disturb.</Text>{notificationCategories.map(category => <View key={category}>{toggle(labels[category], draft.quiet_bypass.includes(category), value => change("quiet_bypass", value ? [...draft.quiet_bypass, category] : draft.quiet_bypass.filter(item => item !== category)))}</View>)}</Card>
      <Card><Text style={s.section}>Plan reminders</Text><Text style={s.hint}>Reminders go only to members who explicitly voted yes. Changes and cancellations update the schedule.</Text>{[[1440, "24 hours before"], [60, "1 hour before"], [30, "30 minutes before"], [15, "15 minutes before"]].map(([minutes, label]) => <View key={minutes}>{toggle(String(label), draft.reminder_minutes.includes(Number(minutes)), value => change("reminder_minutes", value ? [...draft.reminder_minutes, Number(minutes)] : draft.reminder_minutes.filter(item => item !== minutes)))}</View>)}</Card>
      <Card><Text style={s.section}>AI suggestions</Text>{toggle("Proactive AI suggestions", draft.proactive_enabled, value => change("proactive_enabled", value), "Off by default. Uses only your permitted WIBEZ context.")}<Text style={s.label}>Maximum per day</Text>{choices(["1", "2", "3", "5"], String(draft.proactive_daily_cap), value => change("proactive_daily_cap", Number(value)))}</Card>
      <Button label={busy ? "Saving…" : "Save preferences"} disabled={busy} onPress={() => void save()} />
    </> : null}
    {source.data?.groups.length ? <Card><Text style={s.section}>Group controls</Text>{source.data.groups.map(group => <View key={group.id} style={s.row}><Text style={[s.label, s.flex]}>{group.name}</Text><Switch accessibilityLabel={`Mute ${group.name}`} value={group.muted} disabled={groupBusy !== null} onValueChange={async muted => { setGroupBusy(group.id); try { await api.notifications.muteGroup(group.id, muted); await source.reload(); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update group."); } finally { setGroupBusy(null); } }} trackColor={{ false: t.border, true: t.brand }} /></View>)}<Text style={s.hint}>Mute alerts without hiding messages.</Text></Card> : null}
    <View style={s.row}><Text style={[s.section, s.flex]}>Inbox {inbox.data?.unread_count ? `· ${inbox.data.unread_count} unread` : ""}</Text><Touchable accessibilityLabel="Mark all notifications read" onPress={async () => { try { await api.notifications.markRead("all"); await inbox.reload(); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update inbox."); } }} style={s.smallButton}><Text style={{ color: t.brandText }}>Read all</Text></Touchable></View>
    {inbox.error ? <Card><Text style={s.label}>{inbox.error}</Text><Button label="Retry inbox" variant="secondary" onPress={() => void inbox.reload()} /></Card> : null}
    {inbox.loading && !inbox.data ? <ActivityIndicator color={t.brand} /> : null}
    {inbox.data?.items.map(item => <Touchable key={item.id} accessibilityLabel={`${item.read_at ? "Read" : "Unread"}: ${item.title}`} onPress={async () => { try { await api.notifications.markRead(item.id); await inbox.reload(); if (item.url) router.push(item.url as never); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not open notification."); } }}><Card tone={item.read_at ? undefined : "brand"}><Text style={s.label}>{item.title}</Text><Text style={s.hint}>{item.body}</Text><Text style={s.date}>{new Date(item.created_at).toLocaleString("en-SG", { timeZone: "Asia/Singapore", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} SGT</Text></Card></Touchable>)}
    {inbox.data && !inbox.data.items.length ? <Card><Text style={s.label}>No notifications.</Text><Text style={s.hint}>Plan reminders, group updates, and budget warnings appear here.</Text></Card> : null}
  </ScrollView></Screen>;
}
const useStyles = makeStyles(t => ({
  content: { padding: 20, paddingBottom: 48, gap: 18, maxWidth: 640, width: "100%", alignSelf: "center" }, heading: { gap: 10, paddingVertical: 12 }, title: { color: t.text, fontSize: 26, fontWeight: "600" },
  section: { color: t.text, fontSize: 18, fontWeight: "600", marginBottom: 10 }, label: { color: t.text, fontSize: 15, fontWeight: "600" }, hint: { color: t.muted, fontSize: 13, lineHeight: 20, marginVertical: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52 }, flex: { flex: 1 }, choices: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginVertical: 8 }, choice: { paddingHorizontal: 14, paddingVertical: 13, borderRadius: 18, minHeight: 46 }, setting: { marginVertical: 10 },
  input: { borderWidth: 1, borderColor: t.border, color: t.text, borderRadius: 14, padding: 14, fontSize: 18, minHeight: 50, backgroundColor: t.surfaceAlt }, smallButton: { padding: 12, minHeight: 44 }, date: { color: t.muted, fontSize: 11, marginTop: 8 },
}));
