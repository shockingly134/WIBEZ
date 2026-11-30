import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  FIT_VERDICT_RESPONSE_SCHEMA, FitVerdictModelOutputSchema, parseDecimalCents,
  type FitVerdict, type Suggestion,
} from "@wibez/core";
import { deviceModelStatus } from "@/ai/device-model";
import { FIT_SYSTEM_PROMPT, checkModelVerdict, codeVerdict, combine, fitPrompt, loadFitLimits, venueForFit, type FitLimits, type FitResult } from "@/ai/fit-check";
import { generate, hybridSupported, initHybrid } from "@/ai/firebase-ai";
import { runTask } from "@/ai/run-task";
import { readDeviceAnswers } from "@/lib/onboarding";
import { api, onSessionChange } from "@/lib/session";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme, type Palette } from "./theme";

const LABEL: Record<FitVerdict, string> = { fits: "Works for you", stretch: "A stretch for you", clash: "Doesn't work for you", unknown: "Can't tell yet" };
const toneOf = (t: Palette, v: FitVerdict) => ({ fits: [t.greenSoft, t.green], stretch: [t.amberSoft, t.amber], clash: [t.redSoft, t.red], unknown: [t.surfaceAlt, t.muted] }[v]);

/**
 * Would this work for me? Saved limits are fetched from WIBEZ; personal notes
 * stay on this device. Gemini Nano runs here (only_on_device), and only you
 * see the answer. Code checks price and halal first; the model judges your note.
 * "Try a different budget" re-runs the price check and saves nothing.
 */
export function FitCheck({ groupId, option }: { groupId: string; option: Suggestion }) {
  const s = useStyles();
  const { t } = useTheme();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FitResult | null>(null);
  const [limits, setLimits] = useState<FitLimits | null>(null);
  // Set when only the code checks ran; holds why the private model did not answer.
  const [onlyCode, setOnlyCode] = useState<string | null>(null);
  const [tryBudget, setTryBudget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  const venue = venueForFit(option);
  useEffect(() => {
    const invalidate = () => { run.current++; };
    const reset = () => { invalidate(); setOpen(false); setBusy(false); setResult(null); setLimits(null); setOnlyCode(null); setTryBudget(""); setError(null); };
    reset();
    const unsubscribe = onSessionChange(reset);
    return () => { invalidate(); unsubscribe(); };
  }, [groupId, option.id, option.version]);

  async function check() {
    const current = ++run.current;
    setOpen(true); setBusy(true); setResult(null); setLimits(null); setOnlyCode(null); setError(null);
    try {
      const [l, me] = await Promise.all([loadFitLimits(() => api.getMyPlanningConstraints(groupId)), api.me()]);
      if (current !== run.current) return;
      setLimits(l);
      const code = codeVerdict(l, venue);
      const device = await readDeviceAnswers(me.id);
      if (current !== run.current) return;
      const note = [device?.about, device?.allergies && `Allergies: ${device.allergies}`, device?.food.length ? `Food: ${device.food.join(", ")}` : ""].filter(Boolean).join(". ");
      let model: FitResult | null = null;
      if (hybridSupported && note) {
        try {
          const [config, status] = await Promise.all([initHybrid(), deviceModelStatus()]);
          if (current !== run.current) return;
          const r = await runTask({ task: "fit_check", system: FIT_SYSTEM_PROMPT, prompt: fitPrompt(note, venue.venueText), schema: FIT_VERDICT_RESPONSE_SCHEMA, parse: FitVerdictModelOutputSchema, fieldsSent: [] },
            { generate, config, online: true, device: status });
          if (current !== run.current) return;
          if (r.status === "ok") model = checkModelVerdict(r.value, note, venue.venueText);
          setOnlyCode(r.status === "ok" ? null : r.route.reason);
        } catch {
          if (current !== run.current) return;
          setOnlyCode("Private AI didn't answer");
        }
      } else setOnlyCode(note ? "Private AI isn't on in this browser" : null);
      setResult(combine(code, model));
    } catch {
      if (current === run.current) {
        setLimits(null);
        setError("Couldn't load your private check. Check your connection and try again. No fit verdict was made.");
      }
    } finally { if (current === run.current) setBusy(false); }
  }

  const rehearse = (() => {
    if (!limits || !tryBudget.trim()) return null;
    const cents = parseDecimalCents(tryBudget.trim().replace(/^\$/, ""));
    if (cents === null) return null;
    return combine(codeVerdict({ ...limits, limitCents: cents, comfortCents: Math.min(limits.comfortCents ?? cents, cents) }, venue), null);
  })();
  const invalidBudget = !!tryBudget.trim() && parseDecimalCents(tryBudget.trim().replace(/^\$/, "")) === null;

  if (!open) {
    return (
      <Touchable accessibilityLabel={`Would ${option.title} work for me? Private check on this device`} haptic="light" onPress={() => void check()} style={s.trigger}>
        <Ionicons name="lock-closed" size={14} color={t.violet} />
        <Text style={s.triggerText}>Would this work for me?</Text>
      </Touchable>
    );
  }
  const [bg, ink] = result ? toneOf(t, result.verdict) : [t.surfaceAlt, t.muted];
  return (
    <View style={[s.panel, { backgroundColor: bg }]} accessibilityLiveRegion="polite">
      <View style={s.head}>
        <Ionicons name="lock-closed" size={13} color={ink} />
        <Text style={[s.verdict, { color: ink }]}>{busy ? "Checking privately…" : result ? LABEL[result.verdict] : "Private check unavailable"}</Text>
        <Touchable accessibilityLabel="Close the private check" haptic="none" onPress={() => { run.current++; setBusy(false); setOpen(false); }} style={s.close}>
          <Ionicons name="close" size={16} color={t.muted} />
        </Touchable>
      </View>
      {error && <>
        <Text accessibilityRole="alert" style={s.reason}>{error}</Text>
        <Touchable accessibilityLabel="Retry private fit check" onPress={() => void check()} style={s.retry}><Text style={s.triggerText}>Try again</Text></Touchable>
      </>}
      {result && <Text style={s.reason}>{result.reason}</Text>}
      {result?.evidence && <Text style={s.evidence}>{`"${result.evidence}"`}</Text>}
      {onlyCode && <Text style={s.small}>{`${onlyCode.replace(/; fill it in yourself$/, "")}, so only your budget and halal were checked.`}</Text>}
      {limits && (
        <View style={s.tryRow}>
          <Text style={s.small}>Try a different budget</Text>
          <View style={s.tryBox}>
            <Text style={s.small}>$</Text>
            <TextInput accessibilityLabel="Try a different budget in Singapore dollars" value={tryBudget} onChangeText={setTryBudget} keyboardType="decimal-pad" maxLength={10} placeholder="40" placeholderTextColor={t.dim} style={s.tryInput} />
          </View>
          {rehearse && <Text style={[s.small, { color: toneOf(t, rehearse.verdict)[1] }]}>{LABEL[rehearse.verdict]}</Text>}
        </View>
      )}
      {limits && invalidBudget && <Text accessibilityLiveRegion="polite" style={s.small}>Enter a budget like 20 or 20.50.</Text>}
      <Text style={s.small}>Only you see this result. Saved limits are read from WIBEZ; your private note stays on this device. This check saves no changes.</Text>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  trigger: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 48, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1.5, borderColor: t.violetSoft },
  triggerText: { ...type.smallMed, color: t.violet },
  panel: { gap: 6, padding: space.md, borderRadius: radius.md },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  verdict: { ...type.bodyMed, flex: 1 },
  close: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  retry: { minHeight: 48, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: space.sm },
  reason: { ...type.small, color: t.text },
  evidence: { ...type.small, color: t.muted, fontStyle: "italic" },
  small: { ...type.small, fontSize: 12.5, color: t.muted },
  tryRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  tryBox: { flexDirection: "row", alignItems: "center", borderRadius: radius.sm, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, paddingHorizontal: 8 },
  tryInput: { width: 72, minHeight: 48, ...type.small, color: t.text, paddingVertical: 4 },
}));
