import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { CHAT_BRIEF_RESPONSE_SCHEMA, ChatBriefModelOutputSchema } from "@wibez/core";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";
import { devOnlyFlag } from "@/ai/dev-flags";
import { DRAFT_SYSTEM_PROMPT, resolveBrief } from "@/ai/draft-from-chat";
import { EVAL_NOW, FIXTURES, scoreBrief, toCsv, type EvalField } from "@/ai/eval/fixtures";
import { generate, initHybrid } from "@/ai/firebase-ai";
import { MODE, type Mode } from "@/ai/router";
import { pickExamples, promptWithExamples } from "@/ai/singlish-examples";

/**
 * Draft from chat eval (dev only, CLAUDE.md rule 11: needs a dev build AND
 * EXPO_PUBLIC_HYBRID_EVAL=true). Runs the 20 made-up Singlish fixtures on
 * Gemini Nano, on Nano with 3 Singlish examples in front (what the app does
 * by default), and on cloud Gemini; scores each field and prints a CSV. The
 * examples are kept apart from the fixtures (singlish-examples.test.ts), so
 * the second run is not shown the answers.
 * The fixtures are invented, so sending them to the cloud here is fine; real
 * chats never take this path.
 */
export const HYBRID_EVAL_ENABLED = devOnlyFlag(__DEV__, process.env.EXPO_PUBLIC_HYBRID_EVAL);

type Row = { fixture: number; model: string; ms: number; valid: boolean; score: Record<EvalField, boolean> };

export default function HybridEval() {
  const s = useStyles();
  const { t } = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  if (!HYBRID_EVAL_ENABLED) return <Screen><Text style={s.copy}>Not available in this build.</Text></Screen>;

  async function run(mode: Mode, label: string, examples = 0) {
    setBusy(label);
    await initHybrid();
    const out: Row[] = [];
    for (const [i, f] of FIXTURES.entries()) {
      const start = Date.now();
      let valid = false;
      let actual = resolveBrief({ activity_phrase: "", day_phrases: [], headcount_phrase: "", budget_phrase: "", description: "" }, f.chat, EVAL_NOW);
      try {
        const prompt = promptWithExamples(f.chat, pickExamples(f.chat, examples), 18_000);
        const r = await generate({ mode, system: DRAFT_SYSTEM_PROMPT, prompt, schema: CHAT_BRIEF_RESPONSE_SCHEMA });
        const parsed = ChatBriefModelOutputSchema.safeParse(JSON.parse(r.text));
        valid = parsed.success;
        if (parsed.success) actual = resolveBrief(parsed.data, f.chat, EVAL_NOW);
      } catch { /* counted as invalid */ }
      out.push({ fixture: i + 1, model: label, ms: Date.now() - start, valid, score: scoreBrief(f.expect, actual) });
      setRows((prev) => [...prev.filter((p) => !(p.model === label && p.fixture === i + 1)), out.at(-1)!]);
    }
    setBusy(null);
  }

  const summary = (label: string) => {
    const mine = rows.filter((r) => r.model === label);
    if (!mine.length) return "not run";
    const pct = (n: number) => `${Math.round((n / mine.length) * 100)}%`;
    const ms = mine.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(mine.length / 2)];
    const fields = (["activity_type", "windows", "headcount", "budget_cap_cents"] as EvalField[]).map((f) => `${f} ${pct(mine.filter((r) => r.score[f]).length)}`).join(" · ");
    return `valid ${pct(mine.filter((r) => r.valid).length)} · median ${ms} ms · ${fields}`;
  };

  return <Screen><ScrollView contentContainerStyle={s.content}>
    <Text style={s.heading}>Draft from chat eval (dev)</Text>
    <Button label={busy === "nano" ? "Running on device…" : "Run 20 on Gemini Nano"} disabled={!!busy} onPress={() => void run(MODE.ONLY_ON_DEVICE, "nano")} />
    <Button label={busy === "nano+examples" ? "Running on device…" : "Run 20 on Nano + Singlish examples"} variant="secondary" disabled={!!busy} onPress={() => void run(MODE.ONLY_ON_DEVICE, "nano+examples", 3)} />
    <Button label={busy === "cloud" ? "Running in cloud…" : "Run 20 on cloud Gemini"} variant="secondary" disabled={!!busy} onPress={() => void run(MODE.ONLY_IN_CLOUD, "cloud")} />
    <Card style={{ gap: 6 }}>
      <Text style={s.copy}>Nano: {summary("nano")}</Text>
      <Text style={s.copy}>Nano + examples: {summary("nano+examples")}</Text>
      <Text style={s.copy}>Cloud: {summary("cloud")}</Text>
    </Card>
    {rows.length > 0 && <Card><Text selectable style={[s.copy, { color: t.text, fontFamily: "monospace" }]}>{toCsv(rows)}</Text></Card>}
    <View style={{ height: 40 }} />
  </ScrollView></Screen>;
}

const useStyles = makeStyles((t) => ({
  content: { padding: 20, gap: 14 },
  heading: { ...type.title, color: t.text },
  copy: { ...type.body, color: t.muted },
}));
