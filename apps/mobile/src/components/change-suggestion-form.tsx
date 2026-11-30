import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import * as Crypto from "expo-crypto";
import { SUGGESTION_NOTE_MAX, chosenTime, withDefaultEnd, type ActivityRequest, type SubmittedChangeSuggestion } from "@wibez/core";
import { startChangeAdvice } from "@/ai/change-check";
import { deviceModelStatus } from "@/ai/device-model";
import { generate, hybridSupported, initHybrid } from "@/ai/firebase-ai";
import { api } from "@/lib/session";
import { NOTE_PRIVACY, changeForm, readChangeForm, type ChangeForm } from "@/lib/change-suggestion";
import { Button } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/** W's advice for the admin. The request is already sent, so this is not awaited. */
function adviseAdmin(plan: ActivityRequest, sent: SubmittedChangeSuggestion) {
  const time = chosenTime(plan);
  const window = time ? withDefaultEnd(time) : null;
  void startChangeAdvice(api, sent.ai_check, {
    suggestionId: sent.id, venue: plan.venue_preference, activity: plan.activity_type,
    window: window ? { start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() } : null,
    headcount: plan.headcount_requested, proposedWindow: sent.proposed_window, proposedHeadcount: sent.proposed_headcount, note: sent.note,
  }, {
    hybridSupported,
    load: async () => {
      const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
      return { generate, config, device, online: typeof navigator === "undefined" || navigator.onLine !== false };
    },
  });
}

/** Ask the admin for a different time or number, or just tell them something. */
export function ChangeSuggestionForm({ plan, changesUsed, onSent, onClose }: {
  plan: ActivityRequest; changesUsed: number; onSent: () => Promise<void>; onClose: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const [form, setForm] = useState<ChangeForm>(() => changeForm(plan));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A retry of the same details reuses the key; any edit is a new request.
  const key = useRef(Crypto.randomUUID());
  const set = (patch: Partial<ChangeForm>) => { key.current = Crypto.randomUUID(); setError(null); setForm((f) => ({ ...f, ...patch })); };

  async function send() {
    const { body, problem } = readChangeForm(plan, changesUsed, form, key.current);
    if (!body) { setError(problem ?? "Check the details."); return; }
    setBusy(true); setError(null);
    try { adviseAdmin(plan, await api.suggestChange(plan.id, body)); key.current = Crypto.randomUUID(); await onSent(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  }

  const input = (label: string, field: keyof ChangeForm, extra: object = {}) => <>
    <Text style={s.body}>{label}</Text>
    <TextInput accessibilityLabel={label} value={form[field]} onChangeText={(value) => set({ [field]: value })}
      editable={!busy} placeholderTextColor={t.muted} style={s.input} {...extra} />
  </>;

  return <View style={{ gap: space.sm }}>
    <Text style={s.strong}>Same venue. Same activity.</Text>
    <Text style={s.body}>Change the time or the number of people, or leave them and write a note. Nothing changes until the admin approves.</Text>
    {input("Start · Singapore time", "start", { placeholder: "YYYY-MM-DD HH:mm" })}
    {input("End · Singapore time", "end", { placeholder: "YYYY-MM-DD HH:mm" })}
    {input("Exact number of people", "headcount", { keyboardType: "number-pad" })}
    {input("Note to the admin (optional)", "note", { multiline: true, maxLength: SUGGESTION_NOTE_MAX, style: [s.input, { minHeight: 96 }] })}
    <Text style={s.body}>{form.note.length}/{SUGGESTION_NOTE_MAX}. {NOTE_PRIVACY}</Text>
    <Text style={s.body}>An approved change of time or number uses one of this plan\u2019s three changes. A note on its own uses one only if the admin says it needs a new price.</Text>
    {error && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.error}>{error}</Text>}
    <Button label={busy ? "Sending\u2026" : "Send to admin"} disabled={busy} onPress={() => void send()} />
    <Button label="Keep current details" variant="ghost" disabled={busy} onPress={onClose} />
  </View>;
}

const useStyles = makeStyles((t) => ({
  body: { ...type.small, color: t.muted, lineHeight: 21 }, strong: { ...type.bodyMed, color: t.text }, error: { ...type.small, color: t.red },
  input: { minHeight: 48, padding: 12, borderWidth: 1, borderColor: t.border, borderRadius: radius.md, color: t.text, backgroundColor: t.surface },
}));
