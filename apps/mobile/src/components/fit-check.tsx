import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  FIT_VERDICT_RESPONSE_SCHEMA, FitVerdictModelOutputSchema, allInCents, mentionsHalal, mentionsPlusPlus, parseDecimalCents,
  type FitVerdict, type Suggestion,
} from "@wibez/core";
import { deviceModelStatus } from "@/ai/device-model";
import { FIT_SYSTEM_PROMPT, checkModelVerdict, codeVerdict, combine, fitPrompt, type FitLimits, type FitResult } from "@/ai/fit-check";
import { generate, hybridSupported, initHybrid } from "@/ai/firebase-ai";
import { runTask } from "@/ai/run-task";
import { readDeviceAnswers } from "@/lib/onboarding";
import { api } from "@/lib/session";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme, type Palette } from "./theme";

const LABEL: Record<FitVerdict, string> = { fits: "Works for you", stretch: "A stretch for you", clash: "Doesn't work for you", unknown: "Can't tell yet" };
const toneOf = (t: Palette, v: FitVerdict) => ({ fits: [t.greenSoft, t.green], stretch: [t.amberSoft, t.amber], clash: [t.redSoft, t.red], unknown: [t.surfaceAlt, t.muted] }[v]);

/** The venue facts the check may read: the option's own verbatim source text, never model prose. */
function venueOf(o: Suggestion) {
  const text = [o.title, o.venue_name, o.area, o.source_title, o.hours_snippet].filter(Boolean).join(" · ");
  const listed = o.price_min_cents ?? o.price_max_cents;
  return { text, perHead: listed === null ? null : allInCents(listed, mentionsPlusPlus(text)), halal: mentionsHalal(text) };
}

/**
 * Would this work for me? Private: your limits and your own words stay on
 * this device, Gemini Nano runs here (only_on_device), and only you see the
 * answer. Code checks price and halal first; the model judges your note.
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
  const venue = venueOf(option);

  async function check() {
    setOpen(true); setBusy(true); setResult(null);
    try {
      const [mine, me] = await Promise.all([api.getMyPlanningConstraints(groupId).catch(() => null), api.me().catch(() => null)]);
      const l: FitLimits = { limitCents: mine?.budget_limit_cents ?? null, comfortCents: mine?.budget_comfort_cents ?? null, halalRequired: mine?.halal_required ?? false };
      setLimits(l);
      const code = codeVerdict(l, { perHeadCents: venue.perHead, halalStated: venue.halal, venueText: venue.text });
      const device = me ? await readDeviceAnswers(me.id) : null;
      const note = [device?.about, device?.allergies && `Allergies: ${device.allergies}`, device?.food.length ? `Food: ${device.food.join(", ")}` : ""].filter(Boolean).join(". ");
      let model: FitResult | null = null;
      if (hybridSupported && note) {
        try {
          const [config, status] = await Promise.all([initHybrid(), deviceModelStatus()]);
          const r = await runTask({ task: "fit_check", system: FIT_SYSTEM_PROMPT, prompt: fitPrompt(note, venue.text), schema: FIT_VERDICT_RESPONSE_SCHEMA, parse: FitVerdictModelOutputSchema, fieldsSent: [] },
            { generate, config, online: true, device: status });
          if (r.status === "ok") model = checkModelVerdict(r.value, note, venue.text);
          setOnlyCode(r.status === "ok" ? null : r.route.reason);
        } catch {
          setOnlyCode("Private AI didn't answer");
        }
      } else setOnlyCode(note ? "Private AI isn't on in this browser" : null);
      setResult(combine(code, model));
    } finally { setBusy(false); }
  }

  const rehearse = (() => {
    if (!limits || !tryBudget.trim()) return null;
    const cents = parseDecimalCents(tryBudget.replace(/^\$/, ""));
    if (cents === null) return null;
    return combine(codeVerdict({ ...limits, limitCents: cents, comfortCents: Math.min(limits.comfortCents ?? cents, cents) },
      { perHeadCents: venue.perHead, halalStated: venue.halal, venueText: venue.text }), null);
  })();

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
        <Text style={[s.verdict, { color: ink }]}>{busy ? "Checking on this device…" : result ? LABEL[result.verdict] : ""}</Text>
        <Touchable accessibilityLabel="Close the private check" haptic="none" onPress={() => setOpen(false)} style={s.close}>
          <Ionicons name="close" size={16} color={t.muted} />
        </Touchable>
      </View>
      {result && <Text style={s.reason}>{result.reason}</Text>}
      {result?.evidence && <Text style={s.evidence}>{`"${result.evidence}"`}</Text>}
      {onlyCode && <Text style={s.small}>{`${onlyCode.replace(/; fill it in yourself$/, "")}, so only your budget and halal were checked.`}</Text>}
      {limits && (
        <View style={s.tryRow}>
          <Text style={s.small}>Try a different budget</Text>
          <View style={s.tryBox}>
            <Text style={s.small}>$</Text>
            <TextInput accessibilityLabel="Try a different budget" value={tryBudget} onChangeText={setTryBudget} keyboardType="decimal-pad" placeholder="40" placeholderTextColor={t.dim} style={s.tryInput} />
          </View>
          {rehearse && <Text style={[s.small, { color: toneOf(t, rehearse.verdict)[1] }]}>{LABEL[rehearse.verdict]}</Text>}
        </View>
      )}
      <Text style={s.small}>Only you see this. Nothing was saved or sent.</Text>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  trigger: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 40, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1.5, borderColor: t.violetSoft },
  triggerText: { ...type.smallMed, color: t.violet },
  panel: { gap: 6, padding: space.md, borderRadius: radius.md },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  verdict: { ...type.bodyMed, flex: 1 },
  close: { minWidth: 32, minHeight: 32, alignItems: "center", justifyContent: "center" },
  reason: { ...type.small, color: t.text },
  evidence: { ...type.small, color: t.muted, fontStyle: "italic" },
  small: { ...type.small, fontSize: 12.5, color: t.muted },
  tryRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  tryBox: { flexDirection: "row", alignItems: "center", borderRadius: radius.sm, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, paddingHorizontal: 8 },
  tryInput: { width: 56, ...type.small, color: t.text, paddingVertical: 4, outlineWidth: 0 } as never,
}));
