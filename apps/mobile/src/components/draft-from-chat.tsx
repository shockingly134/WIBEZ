import { useState } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ChatBriefModelOutputSchema, CHAT_BRIEF_RESPONSE_SCHEMA, type ChatBrief } from "@wibez/core";
import { deviceModelStatus } from "@/ai/device-model";
import { DRAFT_SYSTEM_PROMPT, chatTranscript, resolveBrief } from "@/ai/draft-from-chat";
import { generate, hybridSupported, initHybrid, setUpDeviceModel } from "@/ai/firebase-ai";
import { runTask } from "@/ai/run-task";
import { EXAMPLES_RESERVE_CHARS, pickExamples, promptWithExamples } from "@/ai/singlish-examples";
import { activityLabel } from "@/lib/plan-activities";
import { money } from "@/lib/format";
import { api } from "@/lib/session";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

type State =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "setup"; progress: number | null }
  | { kind: "done"; summary: string }
  | { kind: "manual"; reason: string };

/** "Karaoke · Sat 28 Nov evening · 5 people · S$30.00", from only what the chat gave. */
function summarise(b: ChatBrief): string {
  const parts: string[] = [];
  if (b.activity_type) parts.push(activityLabel(b.activity_type));
  if (b.windows.length) parts.push(b.windows.map((w) => `${w.date.slice(5)} ${w.slot}`).join(", "));
  if (b.headcount) parts.push(`${b.headcount} people`);
  if (b.budget_cap_cents) parts.push(`${money(b.budget_cap_cents)} each`);
  return parts.length ? parts.join(" · ") : "Nothing clear in the chat yet. Fill it in below.";
}

/**
 * Draft from chat: Gemini Nano reads the group's recent chat on this device
 * (only_on_device: the chat and names never leave it) and fills the
 * composer. The model only points at phrases; resolveBrief() checks them
 * against the chat and computes the values.
 */
export function DraftFromChat({ groupId, onBrief }: { groupId: string; onBrief: (brief: ChatBrief) => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const [state, setState] = useState<State>({ kind: "idle" });

  if (!hybridSupported) return null;

  async function run() {
    setState({ kind: "working" });
    try {
      const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
      const messages = await api.messages(groupId, { limit: 50 });
      const now = Date.now();
      // Room is held back for the Singlish examples only when they are switched on.
      const chat = chatTranscript(messages, now, config.deviceCharBudget - (config.draftExamples ? EXAMPLES_RESERVE_CHARS : 0));
      if (!chat) { setState({ kind: "manual", reason: "No recent chat to read yet. Fill it in below." }); return; }
      const prompt = promptWithExamples(chat, pickExamples(chat, config.draftExamples), config.deviceCharBudget);
      const result = await runTask({
        task: "draft_from_chat", system: DRAFT_SYSTEM_PROMPT, prompt,
        schema: CHAT_BRIEF_RESPONSE_SCHEMA, parse: ChatBriefModelOutputSchema, fieldsSent: [],
      }, { generate, config, online: typeof navigator === "undefined" || navigator.onLine !== false, device });
      if (result.status === "ok") {
        const names = [...new Set(messages.map((m) => m.author_name))];
        const brief = resolveBrief(result.value, chat, now, names);
        onBrief(brief);
        setState({ kind: "done", summary: summarise(brief) });
        return;
      }
      if (result.route.kind === "needs_setup") { setState({ kind: "setup", progress: null }); return; }
      setState({ kind: "manual", reason: result.route.reason });
    } catch {
      setState({ kind: "manual", reason: "Couldn't read the chat just now. Fill it in below." });
    }
  }

  async function setUp() {
    setState({ kind: "setup", progress: 0 });
    try {
      await setUpDeviceModel((p) => setState({ kind: "setup", progress: p }));
      await run();
    } catch {
      setState({ kind: "manual", reason: "Private AI couldn't be set up in this browser. Fill it in below." });
    }
  }

  const working = state.kind === "working";
  return (
    <View style={s.card}>
      <View style={s.row}>
        <View style={s.icon}><Ionicons name="sparkles" size={18} color={t.violet} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.title}>Draft from chat</Text>
          <View style={s.lock}>
            <Ionicons name="lock-closed" size={12} color={t.green} />
            <Text style={s.lockText}>Reads your chat on this device. Nothing is sent.</Text>
          </View>
        </View>
        {state.kind === "setup" ? (
          <Touchable accessibilityLabel="Set up private AI" disabled={state.progress !== null} onPress={() => void setUp()} style={s.button}>
            <Text style={s.buttonText}>{state.progress === null ? "Set up private AI" : `${Math.round(state.progress * 100)}%`}</Text>
          </Touchable>
        ) : (
          <Touchable accessibilityLabel="Draft this plan from the group chat" disabled={working} onPress={() => void run()} style={s.button}>
            <Text style={s.buttonText}>{working ? "Reading…" : state.kind === "done" ? "Again" : "Draft"}</Text>
          </Touchable>
        )}
      </View>
      {state.kind === "done" && <Text accessibilityLiveRegion="polite" style={s.result}>{`Filled from your chat: ${state.summary}`}</Text>}
      {state.kind === "manual" && <Text accessibilityLiveRegion="polite" style={s.note}>{state.reason}</Text>}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  card: { gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: t.violetSoft, marginBottom: space.lg },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: t.surface, alignItems: "center", justifyContent: "center" },
  title: { ...type.bodyMed, color: t.text },
  lock: { flexDirection: "row", alignItems: "center", gap: 4 },
  lockText: { ...type.small, fontSize: 12.5, color: t.muted },
  button: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: t.violet, alignItems: "center", justifyContent: "center" },
  buttonText: { ...type.smallMed, color: t.onViolet },
  result: { ...type.small, color: t.text },
  note: { ...type.small, color: t.muted },
}));
