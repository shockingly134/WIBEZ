import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SHARE_NOTE_MAX, SHARE_NOTE_TEMPLATE, TASK_CLOUD_FIELDS, cleanShareNote } from "@wibez/core";
import { deviceModelStatus } from "@/ai/device-model";
import { generate, hybridSupported, initHybrid } from "@/ai/firebase-ai";
import { runTask } from "@/ai/run-task";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const NOTE_SCHEMA = { type: "object", properties: { line: { type: "string" } }, required: ["line"] } as const;
const parseNote = { safeParse: (v: unknown) => (typeof (v as { line?: unknown })?.line === "string" ? { success: true as const, data: (v as { line: string }).line } : { success: false as const }) };

/**
 * An optional one-line intro posted with the options. "Write it for me" runs
 * share_note (prefer_on_device: free and fast here; the options are public, so
 * the cloud is an allowed fallback). Code strips every number and currency
 * sign (rule 8), and the line stays editable. When no model can run
 * (offline with no on-device model, AI off, no usable answer) an empty note
 * gets SHARE_NOTE_TEMPLATE, a fixed line that needs no model.
 */
export function ShareNote({ titles, value, onChange }: { titles: string[]; value: string; onChange: (v: string) => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<"on_device" | "in_cloud" | "template" | null>(null);
  // Why no note was written (off, offline, unusable answer). Typing your own always works.
  const [why, setWhy] = useState<string | null>(null);

  async function write() {
    setBusy(true); setWhy(null);
    try {
      const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
      const r = await runTask({
        task: "share_note",
        system: "Write one short, friendly line inviting a Singapore friend group to vote on these outing options. No numbers, prices, times or names. Under 20 words.",
        prompt: `Options: ${titles.join("; ")}`, schema: NOTE_SCHEMA, parse: parseNote, fieldsSent: [...TASK_CLOUD_FIELDS.share_note],
      }, { generate, config, online: typeof navigator === "undefined" || navigator.onLine !== false, device });
      if (r.status === "ok") { onChange(cleanShareNote(String(r.value ?? ""))); setWhere(r.source); }
      else fallBack(`${r.route.reason}.`);
    } catch {
      fallBack("W couldn't write a note just now.");
    } finally { setBusy(false); }
  }

  /** No model answer: an empty note gets the fixed line; a note the sharer typed is kept. */
  function fallBack(reason: string) {
    if (value.trim()) { setWhere(null); setWhy(`${reason} Your note is kept.`); return; }
    onChange(SHARE_NOTE_TEMPLATE); setWhere("template"); setWhy(reason);
  }

  return (
    <View style={s.wrap}>
      <View style={s.row}>
        <TextInput accessibilityLabel="A note with the options (optional)" value={value} onChangeText={(v) => onChange(v.slice(0, SHARE_NOTE_MAX))}
          placeholder="Add a note for the group (optional)" placeholderTextColor={t.dim} style={s.input} />
        {hybridSupported && (
          <Touchable accessibilityLabel="Write the note for me" disabled={busy} onPress={() => void write()} style={s.button}>
            <Ionicons name="sparkles" size={14} color={t.violet} />
            <Text style={s.buttonText}>{busy ? "Writing…" : "Write it"}</Text>
          </Touchable>
        )}
      </View>
      {why && <Text accessibilityLiveRegion="polite" style={s.small}>{why}</Text>}
      {where && <Text style={s.small}>{where === "template" ? "A plain line, no AI · edit it as you like" : where === "on_device" ? "Written on this device · numbers removed" : "Written by cloud Gemini from the option titles · numbers removed"}</Text>}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  wrap: { gap: 4, marginBottom: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  input: { flex: 1, minHeight: 44, ...type.body, color: t.text, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface },
  button: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: t.violetSoft },
  buttonText: { ...type.smallMed, color: t.violet },
  small: { ...type.small, fontSize: 12, color: t.muted },
}));
