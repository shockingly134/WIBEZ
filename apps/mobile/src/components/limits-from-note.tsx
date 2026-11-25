import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LIMITS_NOTE_MAX, LIMITS_NOTE_RESPONSE_SCHEMA, LimitsNoteModelOutputSchema } from "@wibez/core";
import { deviceModelStatus } from "@/ai/device-model";
import { generate, hybridSupported, initHybrid, setUpDeviceModel } from "@/ai/firebase-ai";
import { LIMITS_SYSTEM_PROMPT, limitsPrompt, resolveLimits, type FilledField } from "@/ai/limits-from-note";
import { runTask } from "@/ai/run-task";
import type { LimitsForm } from "@/lib/planning-limits";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

type State =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "setup"; progress: number | null }
  | { kind: "done"; filled: FilledField[] }
  | { kind: "manual"; reason: string };

/**
 * "Fill from my words": the member describes their limits in a sentence and
 * Gemini Nano fills the form below on this device (limits_from_note is
 * only_on_device). The note is kept in this component's state only: never
 * saved, never sent. Nothing is saved until the member presses Save.
 */
export function LimitsFromNote({ form, disabled, onFill }: { form: LimitsForm; disabled?: boolean; onFill: (patch: Partial<LimitsForm>) => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const [note, setNote] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  if (!hybridSupported) return null;

  async function run() {
    if (!note.trim()) { setState({ kind: "manual", reason: "Type a sentence first, like “under $25, halal only”." }); return; }
    setState({ kind: "working" });
    try {
      const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
      const result = await runTask({
        task: "limits_from_note", system: LIMITS_SYSTEM_PROMPT, prompt: limitsPrompt(note),
        schema: LIMITS_NOTE_RESPONSE_SCHEMA, parse: LimitsNoteModelOutputSchema, fieldsSent: [],
      }, { generate, config, online: typeof navigator === "undefined" || navigator.onLine !== false, device });
      if (result.status === "ok") {
        const { patch, filled } = resolveLimits(result.value, note, form);
        if (!filled.length) { setState({ kind: "manual", reason: "Couldn't find a limit in that. Fill the form yourself." }); return; }
        onFill(patch);
        setState({ kind: "done", filled });
        return;
      }
      if (result.route.kind === "needs_setup") { setState({ kind: "setup", progress: null }); return; }
      setState({ kind: "manual", reason: result.route.reason });
    } catch {
      setState({ kind: "manual", reason: "W couldn't read that just now. Fill the form yourself." });
    }
  }

  async function setUp() {
    setState({ kind: "setup", progress: 0 });
    try {
      await setUpDeviceModel((p) => setState({ kind: "setup", progress: p }));
      await run();
    } catch {
      setState({ kind: "manual", reason: "Private AI couldn't be set up in this browser. Fill the form yourself." });
    }
  }

  const working = state.kind === "working";
  return (
    <View style={s.card}>
      <View style={s.row}>
        <View style={s.icon}><Ionicons name="sparkles" size={18} color={t.violet} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.title}>Fill from my words</Text>
          <View style={s.lock}>
            <Ionicons name="lock-closed" size={12} color={t.green} />
            <Text style={s.lockText}>Read on this device. Your words are never saved or sent.</Text>
          </View>
        </View>
      </View>
      <TextInput
        accessibilityLabel="Describe your limits in your own words"
        value={note} onChangeText={(v) => { setNote(v); if (state.kind !== "working") setState({ kind: "idle" }); }}
        editable={!disabled && !working} multiline maxLength={LIMITS_NOTE_MAX}
        placeholder="e.g. knee still bad, keep it under $25, halal only, 30 min max"
        placeholderTextColor={t.dim} style={s.input}
      />
      <View style={s.actions}>
        {state.kind === "setup" ? (
          <Touchable accessibilityLabel="Set up private AI" disabled={state.progress !== null} onPress={() => void setUp()} style={s.button}>
            <Text style={s.buttonText}>{state.progress === null ? "Set up private AI" : `${Math.round(state.progress * 100)}%`}</Text>
          </Touchable>
        ) : (
          <Touchable accessibilityLabel="Fill the form from my words" disabled={disabled || working} onPress={() => void run()} style={s.button}>
            <Text style={s.buttonText}>{working ? "Reading…" : "Fill the form"}</Text>
          </Touchable>
        )}
      </View>
      {state.kind === "done" && (
        <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
          <Text style={s.result}>Filled: {state.filled.map((f) => f.label).join(" · ")}</Text>
          <Text style={s.note}>From “{state.filled.map((f) => f.phrase).join("”, “")}”. Check them below, then Save.</Text>
        </View>
      )}
      {state.kind === "manual" && <Text accessibilityLiveRegion="polite" style={s.note}>{state.reason}</Text>}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  card: { gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: t.violetSoft },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: t.surface, alignItems: "center", justifyContent: "center" },
  title: { ...type.bodyMed, color: t.text },
  lock: { flexDirection: "row", alignItems: "center", gap: 4 },
  lockText: { ...type.small, fontSize: 12.5, color: t.muted },
  input: { backgroundColor: t.surface, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, minHeight: 72, textAlignVertical: "top", ...type.body, color: t.text },
  actions: { flexDirection: "row", justifyContent: "flex-end" },
  button: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: t.violet, alignItems: "center", justifyContent: "center" },
  buttonText: { ...type.smallMed, color: t.onViolet },
  result: { ...type.smallMed, color: t.text },
  note: { ...type.small, color: t.muted },
}));
