import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { CHAT_BRIEF_RESPONSE_SCHEMA, ChatBriefModelOutputSchema } from "@wibez/core";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";
import type { AiConfig } from "@/ai/ai-config";
import { devOnlyFlag } from "@/ai/dev-flags";
import { deviceModelStatus } from "@/ai/device-model";
import { currentAiProject, generate, hybridSupported, initHybrid, setUpDeviceModel } from "@/ai/firebase-ai";
import { ledgerTotals, readLedger } from "@/ai/ledger";
import { routeTask, type DeviceModel } from "@/ai/router";
import { checkCloudGemini } from "@/ai/provider-check";
import { api } from "@/lib/session";
import { runTask } from "@/ai/run-task";

/**
 * Day 1 spike screen: proves Firebase AI Logic loads in the web build and
 * shows what this browser supports. Dev-only (CLAUDE.md rule 11): needs a dev
 * build AND EXPO_PUBLIC_HYBRID_DEV=true. Not the judges' capability screen.
 */
export const HYBRID_DEV_ENABLED = devOnlyFlag(__DEV__, process.env.EXPO_PUBLIC_HYBRID_DEV);

const SAMPLE_CHAT = [
  "Ali: eh this sat free? long time never hang out",
  "Mei: sat ok but i broke leh, below $30 can?",
  "Raj: karaoke anyone? 5 of us right",
].join("\n");

export default function HybridCheck() {
  const { t } = useTheme(), s = styles();
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [device, setDevice] = useState<DeviceModel>("unavailable");
  const [progress, setProgress] = useState<number | null>(null);
  const [output, setOutput] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [cloudOutput, setCloudOutput] = useState("");
  const [tavilyOutput, setTavilyOutput] = useState("");

  useEffect(() => {
    if (!HYBRID_DEV_ENABLED) return;
    void initHybrid().then(setConfig).catch(error => setOutput(error instanceof Error ? error.message : "Firebase AI setup failed."));
    void deviceModelStatus().then(setDevice);
  }, []);

  if (!HYBRID_DEV_ENABLED) return <Screen><Text style={s.copy}>Not available in this build.</Text></Screen>;

  const draftRoute = config && routeTask({ task: "draft_from_chat", online: true, device, promptChars: SAMPLE_CHAT.length, config });

  async function tryDraft() {
    if (!config) return;
    setBusy(true); setOutput("");
    const result = await runTask({
      task: "draft_from_chat",
      system: "Extract planning details from this group chat. Copy phrases exactly as written. Use an empty string when something is not mentioned. Never include anyone's name.",
      prompt: SAMPLE_CHAT,
      schema: CHAT_BRIEF_RESPONSE_SCHEMA,
      parse: ChatBriefModelOutputSchema,
      fieldsSent: ["chat"],
    }, { generate, config, online: navigator.onLine, device });
    setOutput(JSON.stringify(result, null, 2));
    setBusy(false);
  }

  /** This diagnostic forces cloud inference and rejects any device result. */
  async function tryCloud() {
    if (!config) return;
    setBusy(true); setCloudOutput("Testing cloud Gemini…");
    try { setCloudOutput(JSON.stringify(await checkCloudGemini(generate, config, navigator.onLine), null, 2)); }
    finally { setBusy(false); }
  }

  async function tryTavily() {
    setBusy(true); setTavilyOutput("Testing Tavily through the API…");
    try { setTavilyOutput(JSON.stringify(await api.testTavily(), null, 2)); }
    catch (error) { setTavilyOutput(JSON.stringify({ status: "failed", provider: "tavily", error: error instanceof Error ? error.message : "Search test failed." }, null, 2)); }
    finally { setBusy(false); }
  }

  async function download() {
    setProgress(0);
    try { await setUpDeviceModel(setProgress); setDevice(await deviceModelStatus()); }
    catch (e) { setOutput(e instanceof Error ? e.message : String(e)); }
  }

  const totals = ledgerTotals(readLedger());
  return <Screen><ScrollView contentContainerStyle={s.content}>
    <Text style={s.heading}>Hybrid AI check (dev)</Text>
    <Card style={{ gap: 8 }}>
      <Text style={s.copy}>AI Firebase project: {config ? currentAiProject() : "loading…"}</Text>
      <Text style={s.copy}>Cloud backend: {process.env.EXPO_PUBLIC_AI_BACKEND === "agent" ? "Agent Platform" : "Gemini Developer API"}</Text>
      <Text style={s.copy}>Hybrid supported here: {String(hybridSupported)}</Text>
      <Text style={s.copy}>On-device model: {device}</Text>
      <Text style={s.copy}>Remote Config: {config ? JSON.stringify(config) : "loading…"}</Text>
      <Text style={s.copy}>Draft from chat would route to: {draftRoute ? `${draftRoute.kind}${draftRoute.kind === "model" ? ` (${draftRoute.mode})` : ""} — ${draftRoute.reason}` : "…"}</Text>
      <Text style={s.copy}>Ledger: {totals.total} actions, {totals.onDevice} on device, {totals.inCloud} in cloud, {totals.manual} manual</Text>
    </Card>
    {device === "downloadable" && <Button label={progress === null ? "Set up private AI" : `Downloading ${Math.round(progress * 100)}%`} onPress={() => void download()} />}
    <Button label={busy ? "Running…" : "Try Draft from chat on the sample"} disabled={busy || !config} onPress={() => void tryDraft()} />
    <Text style={s.copy}>Cloud test: only_in_cloud. A device response fails this test; there is no fallback.</Text>
    <Button label="Test cloud Gemini (no device fallback)" variant="secondary" disabled={busy || !config} onPress={() => void tryCloud()} />
    {!!cloudOutput && <Card><Text accessibilityRole="header" style={s.copy}>Cloud Gemini result</Text><Text selectable accessibilityLiveRegion="polite" style={[s.copy, { color: t.text, fontFamily: "monospace" }]}>{cloudOutput}</Text></Card>}
    <Text style={s.copy}>Tavily test sends one public venue query through the API. Its key stays on the server.</Text>
    <Button label="Test Tavily search" variant="secondary" disabled={busy} onPress={() => void tryTavily()} />
    {!!tavilyOutput && <Card><Text accessibilityRole="header" style={s.copy}>Tavily result</Text><Text selectable accessibilityLiveRegion="polite" style={[s.copy, { color: t.text, fontFamily: "monospace" }]}>{tavilyOutput}</Text></Card>}
    <Card><Text style={s.copy}>Sample chat:{"\n"}{SAMPLE_CHAT}</Text></Card>
    {!!output && <Card><Text selectable style={[s.copy, { color: t.text, fontFamily: "monospace" }]}>{output}</Text></Card>}
    <View style={{ height: 40 }} />
  </ScrollView></Screen>;
}

const styles = makeStyles((t) => ({
  content: { padding: 20, gap: 14 },
  heading: { ...type.title, color: t.text },
  copy: { ...type.body, color: t.muted },
}));
