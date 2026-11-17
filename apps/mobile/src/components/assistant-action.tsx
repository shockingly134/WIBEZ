import { useEffect, useState } from "react";
import { Switch, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { parseDecimalCents, type AssistantAction } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgTime as sgDate, money as sgMoney } from "@/lib/format";
import { activityLabel } from "@/lib/plan-activities";
import { Button } from "./ui";
import { useTheme } from "./theme";
import { useAssistantStyles } from "./assistant-design";

export function AssistantActionReview({ action, onChange, groups = [] }: { action: AssistantAction; onChange: (action: AssistantAction) => void; groups?: { id: string; name: string }[] }) {
  const { t } = useTheme(), s = useAssistantStyles();
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [calendarPreview, setCalendarPreview] = useState<{ start: string; end: string; busy: { start: string; end: string }[] } | null>(null);
  const [acceptConflicts, setAcceptConflicts] = useState(false);
  const [timeDraft, setTimeDraft] = useState<{ start: string; end: string }[]>([]);
  const payload = action.payload;
  const targetPlan = useApi(() => typeof payload.request_id === "string" ? api.getRequest(payload.request_id) : Promise.resolve(null), [payload.request_id]);
  const targetGroupId = typeof payload.group_id === "string" ? payload.group_id : targetPlan.data?.group_id;
  const targetGroup = groups.find(group => group.id === targetGroupId)?.name;
  const proposedPlan = payload.plan && typeof payload.plan === "object" ? payload.plan as Record<string, unknown> : {};
  const currentPlan = action.kind === "plan_update" ? targetPlan.data : null;
  const plan: Record<string, unknown> = { ...(currentPlan ? { title: currentPlan.title, activity_type: currentPlan.activity_type, description: currentPlan.description, preferred_windows: currentPlan.preferred_windows, headcount_requested: currentPlan.headcount_requested, budget_per_head_cents: currentPlan.budget_per_head_cents, venue_preference: currentPlan.venue_preference, notes: currentPlan.notes, needs_booking: currentPlan.needs_booking } : {}), ...proposedPlan };
  const title = { group_message: "Message to your group", plan_create: "A new plan", plan_update: "Update this plan", calendar_sync: "Add to your main calendar", expense_draft: "An expense to review" }[action.kind];
  const windows = Array.isArray(plan.preferred_windows) ? plan.preferred_windows as { start: string; end: string }[] : [];
  useEffect(() => {
    if (action.kind !== "calendar_sync" || action.status !== "draft") return;
    let current = true;
    void api.assistant.calendar.preview({ request_id: String(action.payload.request_id) }).then((preview) => { if (current) setCalendarPreview(preview); }).catch((e) => { if (current) setError(e instanceof Error ? e.message : "Could not check calendar conflicts."); });
    return () => { current = false; };
  }, [action.kind, action.status, action.payload.request_id]);
  async function run(operation: () => Promise<AssistantAction>) {
    if (busy) return; setBusy(true); setError(null);
    try {
      const result = await operation(); onChange(result); setEditing(false);
      if (result.kind === "expense_draft" && result.status === "applied") router.push({ pathname: "/wallet/compose", params: { group_id: String(result.payload.group_id), description: String(result.payload.description), amount: (Number(result.payload.total_cents) / 100).toFixed(2), paid_by: String(result.payload.paid_by ?? "") } });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not apply that action."); }
    finally { setBusy(false); }
  }
  function edit() {
    setDraft(action.kind === "group_message" ? { body: payload.body } : action.kind === "expense_draft" ? { description: payload.description, amount: (Number(payload.total_cents) / 100).toFixed(2) } : { ...plan, budget: plan.budget_per_head_cents == null ? "" : (Number(plan.budget_per_head_cents) / 100).toFixed(2) });
    setEditing(true);
    const local = (iso: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
    setTimeDraft(windows.map((window) => ({ start: local(window.start), end: local(window.end) })));
  }
  function save() {
    let next: Record<string, unknown>;
    if (action.kind === "group_message") next = { ...payload, body: draft.body };
    else if (action.kind === "expense_draft") {
      const cents = parseDecimalCents(String(draft.amount ?? ""));
      if (cents === null || cents <= 0) { setError("Enter a valid amount in SGD."); return; }
      next = { ...payload, description: draft.description, total_cents: cents };
    } else {
      const { budget, ...fields } = draft;
      const cents = budget === "" ? null : parseDecimalCents(String(budget));
      if (budget !== "" && cents === null) { setError("Enter a valid budget in SGD."); return; }
      const times = [];
      for (const [index, window] of timeDraft.entries()) {
        const parse = (value: string) => /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(value) ? new Date(value.replace(" ", "T") + ":00+08:00") : new Date(NaN);
        const start = parse(window.start), end = parse(window.end);
        const local = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || local(start) !== window.start || local(end) !== window.end) { setError("Check each date and time. Use YYYY-MM-DD HH:mm in Singapore time, with the end after the start."); return; }
        times.push({ ...windows[index], start: start.toISOString(), end: end.toISOString() });
      }
      next = { ...payload, plan: { ...fields, budget_per_head_cents: cents, preferred_windows: times } };
    }
    void run(() => api.assistant.updateAction(action.id, { revision: action.revision, payload: next }));
  }
  const field = (key: string, label: string, numeric = false, multiline = false) => <View key={key} style={{ gap: 6 }}><Text style={s.secondary}>{label}</Text><TextInput accessibilityLabel={label} style={s.draftInput} multiline={multiline} keyboardType={numeric ? "decimal-pad" : "default"} value={String(draft[key] ?? "")} onChangeText={(value) => setDraft((current) => ({ ...current, [key]: key === "headcount_requested" ? Number(value) : value }))} /></View>;
  return <View style={s.action}>
    <View style={s.row}><Ionicons name="sparkles-outline" size={21} color={t.blue} /><Text style={s.cardLabel}>{action.status === "draft" ? "REVIEW BEFORE APPLYING" : action.status.toUpperCase()}</Text></View><Text style={s.cardTitle}>{title}</Text>
    {targetGroupId && <Text style={s.secondary}>Group: {targetGroup ?? "No longer available"}</Text>}
    {targetPlan.data && <Text style={s.name}>{targetPlan.data.title}</Text>}
    {editing ? <View style={{ gap: 12 }}>{action.kind === "group_message" ? field("body", "Message", false, true) : action.kind === "expense_draft" ? <>{field("description", "Description")}{field("amount", "Total (SGD)", true)}</> : <>{field("title", "Plan title")}{field("activity_type", "Activity")}{field("description", "Description", false, true)}{field("venue_preference", "Place")}{field("headcount_requested", "People", true)}{field("budget", "Budget per person (SGD)", true)}{field("notes", "Notes", false, true)}<View style={s.row}><Text style={[s.secondary, { flex: 1 }]}>Booking needed</Text><Switch value={Boolean(draft.needs_booking)} onValueChange={(value) => setDraft((d) => ({ ...d, needs_booking: value }))} /></View>{timeDraft.map((window, index) => <View key={index} style={{ gap: 6 }}><Text style={s.secondary}>Time option {index + 1} · Singapore (YYYY-MM-DD HH:mm)</Text>{(["start", "end"] as const).map((key) => <TextInput key={key} accessibilityLabel={`${key} of time option ${index + 1}`} style={s.draftInput} value={timeDraft[index]?.[key] ?? ""} onChangeText={(value) => setTimeDraft((current) => current.map((w, i) => i === index ? { ...w, [key]: value } : w))} />)}<Button label="Remove time option" variant="ghost" onPress={() => setTimeDraft((times) => times.filter((_, i) => i !== index))} /></View>)}<Button label="Add time option" variant="secondary" onPress={() => setTimeDraft((times) => [...times, { start: "", end: "" }])} /></>}</View> : <>
      {action.kind === "group_message" && <Text style={s.messageText}>{String(payload.body)}</Text>}
      {action.kind === "expense_draft" && <Text style={s.messageText}>{String(payload.description)} · {sgMoney(Number(payload.total_cents))}</Text>}
      {(action.kind === "plan_create" || action.kind === "plan_update") && <><Text style={s.messageText}>{String(plan.title ?? "Plan changes")}</Text>{!!plan.description && <Text style={s.secondary}>{String(plan.description)}</Text>}<Text style={s.secondary}>{plan.activity_type ? activityLabel(String(plan.activity_type)) : ""} · {String(plan.venue_preference ?? "Place to be decided")} · {Number(plan.headcount_requested ?? 0)} people</Text>{plan.budget_per_head_cents != null && <Text style={s.secondary}>{sgMoney(Number(plan.budget_per_head_cents))} per person</Text>}{windows.map((w, i) => <Text key={i} style={s.secondary}>{sgDate(w.start)} – {sgDate(w.end)}</Text>)}{!!plan.notes && <Text style={s.secondary}>{String(plan.notes)}</Text>}<Text style={s.secondary}>Members vote explicitly. Only the organiser finalises.</Text></>}
    </>}
    {action.kind === "calendar_sync" && <><Text style={s.secondary}>Uses your primary Google calendar. Only WIBEZ-created entries are updated.</Text>{calendarPreview ? <><Text style={s.messageText}>{sgDate(calendarPreview.start)} – {sgDate(calendarPreview.end)}</Text>{calendarPreview.busy.length ? <><Text style={{ color: t.amber }}>This overlaps {calendarPreview.busy.length} other calendar commitment(s).</Text>{calendarPreview.busy.map((window, index) => <Text key={index} style={s.secondary}>{sgDate(window.start)} – {sgDate(window.end)}</Text>)}<View style={s.row}><Text style={[s.secondary, { flex: 1 }]}>Add it despite these conflicts</Text><Switch accessibilityLabel="Acknowledge calendar conflicts" value={acceptConflicts} onValueChange={setAcceptConflicts} /></View></> : <Text style={s.secondary}>No calendar conflicts found.</Text>}</> : <Text style={s.secondary}>Checking your calendar…</Text>}</>}
    {(error || action.error) && <Text style={{ color: t.red }} accessibilityRole="alert">{error ?? action.error}</Text>}
    {action.status === "draft" && <View style={{ gap: 8 }}>{editing ? <Button label="Save draft edits" disabled={busy} onPress={save} /> : <Button label={busy ? "Applying…" : action.kind === "expense_draft" ? "Review split & save" : "Approve this action"} disabled={busy || (Boolean(targetGroupId) && !targetGroup) || (action.kind === "calendar_sync" && (!calendarPreview || (calendarPreview.busy.length > 0 && !acceptConflicts)))} onPress={() => void run(() => api.assistant.approveAction(action.id, action.revision, acceptConflicts))} />}<View style={s.row}>{action.kind !== "calendar_sync" && <Button full={false} label={editing ? "Cancel edit" : "Edit draft"} variant="ghost" disabled={busy} onPress={() => editing ? setEditing(false) : edit()} />}<Button full={false} label="Dismiss" variant="ghost" disabled={busy} onPress={() => void run(() => api.assistant.rejectAction(action.id))} /></View></View>}
  </View>;
}
