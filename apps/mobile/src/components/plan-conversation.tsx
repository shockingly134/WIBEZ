import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { PLAN_MESSAGE_MAX, type ActivityRequest, type PlanMessage } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { sgTime } from "@/lib/format";
import { SUGGESTION_STATUS_LABEL } from "@/lib/change-suggestion";
import { ChangeSuggestionForm } from "./change-suggestion-form";
import { Button, Card, SectionLabel } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const AUTHOR: Record<PlanMessage["author_role"], string> = { organiser: "Organiser", admin: "WIBEZ admin", system: "WIBEZ" };

/**
 * The organiser's private conversation with the admin, with their change
 * requests. It reloads on screen focus and whenever the plan screen refreshes;
 * there is no polling of its own.
 */
export function PlanConversationPanel({ plan, refreshKey, onChanged }: {
  plan: ActivityRequest; refreshKey: number; onChanged: () => Promise<void>;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const talk = useApi(() => api.planConversation(plan.id), [plan.id]);
  const reload = talk.reload;
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Skip the first render: useApi already loads on focus.
  const seen = useRef(`${refreshKey}|${plan.updated_at}`);
  useEffect(() => {
    const next = `${refreshKey}|${plan.updated_at}`;
    if (seen.current === next) return;
    seen.current = next;
    void reload();
  }, [refreshKey, plan.updated_at, reload]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await work(); await reload(); await onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  }

  // A plan with no booking shows this only once the admin has actually written.
  if (!plan.needs_booking && !talk.data?.messages.length) return null;
  if (talk.error) return <Card><Text accessibilityRole="alert" style={s.error}>{talk.error}</Text><Button label="Reload conversation" variant="secondary" onPress={() => void reload()} /></Card>;
  if (!talk.data) return <Card><Text style={s.body}>Loading your conversation with WIBEZ\u2026</Text></Card>;
  const data = talk.data;
  const waiting = data.suggestions.find((item) => item.status === "awaiting_admin");

  return <Card style={{ gap: space.md }}>
    <SectionLabel>Private with WIBEZ admin</SectionLabel>
    <Text style={s.body}>Only you and the WIBEZ admin can see this. Other members never do.</Text>
    {data.messages.map((m) => <View key={m.id} style={s.message}>
      <Text style={s.meta}>{AUTHOR[m.author_role]} · {sgTime(m.created_at)}</Text>
      <Text style={s.text}>{m.redacted ? "Message removed" : m.body}</Text>
    </View>)}

    {data.suggestions.map((item) => <View key={item.id} style={s.request}>
      <Text accessibilityLiveRegion="polite" style={s.strong}>{SUGGESTION_STATUS_LABEL[item.status]}</Text>
      <Text style={s.body}>
        {[item.proposed_window ? sgTime(item.proposed_window.start) : null,
          item.proposed_headcount !== null ? `${item.proposed_headcount} people` : null,
          item.note].filter(Boolean).join(" · ") || "Note removed"}
      </Text>
      {item.admin_reason && <Text style={s.body}>Reason: {item.admin_reason}</Text>}
    </View>)}
    {waiting && <>
      {plan.status === "quoted" && <Text style={s.body}>Your quote stays open while the admin decides. Accepting it withdraws this request.</Text>}
      <Button label="Withdraw request" variant="secondary" disabled={busy}
        onPress={() => confirmAction("Withdraw this request?", "The plan stays as it is.", () => void run(() => api.withdrawSuggestion(plan.id, waiting.id)), "Withdraw request", { destructive: false, dismissLabel: "Keep it" })} />
    </>}

    {data.can_suggest && !asking && <Button label="Suggest a change" variant="secondary" disabled={busy} onPress={() => setAsking(true)} />}
    {data.can_suggest && asking && <ChangeSuggestionForm plan={plan} changesUsed={data.requotes.used}
      onSent={async () => { await reload(); await onChanged(); }} onClose={() => setAsking(false)} />}

    {data.can_message ? <View style={{ gap: space.sm }}>
      <TextInput accessibilityLabel="Reply to the WIBEZ admin" value={draft} onChangeText={setDraft} multiline
        maxLength={PLAN_MESSAGE_MAX} editable={!busy} placeholder="Reply to the admin" placeholderTextColor={t.muted} style={s.input} />
      <Button label={busy ? "Sending\u2026" : "Send reply"} disabled={busy || !draft.trim()}
        onPress={() => void run(async () => { await api.sendPlanMessage(plan.id, draft.trim()); setDraft(""); })} />
    </View> : <Text style={s.body}>You can reply once the admin starts a conversation. A change request or note can be sent from Review until you accept the quote.</Text>}
    {error && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.error}>{error}</Text>}
  </Card>;
}

const useStyles = makeStyles((t) => ({
  body: { ...type.small, color: t.muted, lineHeight: 21 }, strong: { ...type.bodyMed, color: t.text },
  meta: { ...type.small, color: t.muted }, text: { color: t.text, lineHeight: 21 }, error: { ...type.small, color: t.red },
  message: { gap: 2 },
  request: { gap: space.xs, padding: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt },
  input: { minHeight: 72, padding: 12, borderWidth: 1, borderColor: t.border, borderRadius: radius.md, color: t.text, backgroundColor: t.surface },
}));
