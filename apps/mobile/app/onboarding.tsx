import { useEffect, useRef, useState } from "react";
import { Animated, Easing, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChoiceTile, PriceTag, PrivateNote, SingaporeMap, ToggleRow } from "@/components/onboarding-parts";
import { BudgetRange } from "@/components/budget-range";
import { LocationPicker } from "@/components/location-picker";
import { Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { useReducedMotion } from "@/lib/motion";
import {
  ABOUT_CHIPS, EXTRA_PRIORITIES, COPY, EMPTY_DRAFT, FOOD_OPTIONS, MATTERS_OPTIONS, SPEND_OPTIONS, STEPS, TRAVEL_OPTIONS,
  deviceAnswers, draftFrom, markOnboarding, readDeviceAnswers, saveDeviceAnswers, stepProblem, toProfileInput, toggle, toggleFood,
  travelChoicesFrom, type Draft,
} from "@/lib/onboarding";
import { api } from "@/lib/session";
import { safeAuthReturn } from "@/lib/email-verification";

/**
 * The first-run questions: six short screens, asked once after sign-up.
 * District is the only required answer. What you pick is saved to your
 * account (sealed: only you and the ranking engine read it) and becomes the
 * default limits for every group. Your address, food notes beyond halal and
 * anything you type in your own words stay on this device.
 */
export default function Onboarding() {
  const s = useStyles();
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  // Opened from Profile to edit: leave back to Profile, and "Do this later" reads as Cancel.
  const params = useLocalSearchParams<{ from?: string; returnTo?: string }>();
  const editing = params.from === "profile";
  const leave = () => router.replace((editing ? "/(tabs)/profile" : safeAuthReturn(params.returnTo)) as Href);
  const [userId, setUserId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [index, setIndex] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const transitionBusy = useRef(false);
  const direction = useRef(1);
  const enter = useRef(new Animated.Value(1)).current;
  const step = STEPS[index]!;
  const last = index === STEPS.length - 1;

  useEffect(() => {
    let live = true;
    void (async () => {
      const me = await api.me().catch(() => null);
      if (!me || !live) return;
      setUserId(me.id);
      const [profile, local] = await Promise.all([api.getMyPlanningProfile().catch(() => null), readDeviceAnswers(me.id)]);
      if (live) setDraft(draftFrom(profile, local));
    })();
    return () => { live = false; };
  }, []);

  // One authored moment: each question slides up and in from where the last left off.
  useEffect(() => {
    if (reduced) { enter.setValue(1); return; }
    enter.setValue(0);
    Animated.timing(enter, { toValue: 1, duration: 420, easing: Easing.out(Easing.exp), useNativeDriver: true }).start();
  }, [index, reduced, enter]);

  useEffect(() => {
    if (step !== "spend") return;
    setDraft(d => {
      const comfort = d.comfortAmount !== undefined ? Number(d.comfortAmount) : (SPEND_OPTIONS.find(o => o.value === d.spend)?.comfortCents ?? 2000) / 100;
      const limit = d.hardLimit === "" ? Math.max(50, comfort) : Number(d.hardLimit);
      return { ...d, comfortAmount: String(Math.min(comfort, limit)), hardLimit: String(limit) };
    });
  }, [step]);

  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setProblem(null); };

  function move(to: number) {
    if (transitionBusy.current) return;
    direction.current = to > index ? 1 : -1;
    setProblem(null);
    if (reduced) { setIndex(to); scroll.current?.scrollTo({ y: 0, animated: false }); return; }
    transitionBusy.current = true;
    Animated.timing(enter, { toValue: 0, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => { setIndex(to); scroll.current?.scrollTo({ y: 0, animated: false }); transitionBusy.current = false; });
  }

  async function next() {
    if (step === "spend" && draft.comfortAmount === undefined) set({ comfortAmount: String((SPEND_OPTIONS.find(o => o.value === draft.spend)?.comfortCents ?? 2000) / 100), hardLimit: draft.hardLimit || "50" });
    const p = stepProblem(step, draft);
    if (p) { setProblem(p); return; }
    if (!last) { move(index + 1); return; }
    // Before saving, make sure nothing earlier is missing (the district is required).
    const missing = STEPS.findIndex((x) => stepProblem(x, draft) !== null);
    if (missing >= 0) { setIndex(missing); setProblem(stepProblem(STEPS[missing]!, draft)); return; }
    setSaving(true);
    try {
      await api.putMyPlanningProfile(toProfileInput(draft));
      if (userId) { await saveDeviceAnswers(userId, deviceAnswers(draft)); await markOnboarding(userId, "done"); }
      leave();
    } catch {
      setProblem("Couldn't save your answers. Check your connection and try again.");
      setSaving(false);
    }
  }

  async function later() {
    if (userId && !editing) await markOnboarding(userId, "later");
    leave();
  }

  const back = () => { if (index > 0) { move(index - 1); } };
  const copy = COPY[step];
  const count = step === "travel" ? (draft.travelChoices ?? travelChoicesFrom(draft.travel)).length : step === "food" ? draft.food.length : step === "matters" ? draft.matters.length + (draft.extraPriorities?.length ?? 0) : 0;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[s.root, { paddingTop: insets.top + space.md }]}>
      <View style={s.frame}>
        <View style={s.top}>
          <Touchable accessibilityLabel="Back" disabled={index === 0} onPress={back} style={[s.round, index === 0 && { opacity: 0.35 }]}>
            <Ionicons name="arrow-back" size={18} color={t.text} />
          </Touchable>
          <View style={s.bar} accessible accessibilityRole="progressbar" accessibilityLabel={`Question ${index + 1} of ${STEPS.length}`}>
            {STEPS.map((x, i) => <View key={x} style={[s.seg, i <= index && s.segOn]} />)}
          </View>
          {step === "home"
            ? <Touchable accessibilityLabel={editing ? "Cancel" : COPY.later} haptic="none" onPress={() => void later()} style={s.skip}><Text style={s.skipText}>{editing ? "Cancel" : COPY.later}</Text></Touchable>
            : <Touchable accessibilityLabel={COPY.skip} haptic="none" onPress={() => void next()} style={s.skip}><Text style={s.skipText}>{COPY.skip}</Text></Touchable>}
        </View>

        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          <Animated.View style={{ gap: space.lg, opacity: enter, transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [direction.current * 32, 0] }) }] }}>
            <View style={{ gap: 6 }}>
              <Text accessibilityRole="header" style={s.title}>{copy.title}</Text>
              {step !== "about" && <Text style={s.sub}>{copy.sub}{COPY.picked(count)}</Text>}
            </View>

            {step === "home" && (
              <>
                <LocationPicker address={draft.address} onAddress={(address) => set({ address })} />
                <SingaporeMap value={draft.region} onChange={(region) => set({ region })} />
                <Field icon="train" label={COPY.station} value={draft.station} placeholder={COPY.stationPlaceholder} onChange={(station) => set({ station })} />
                <Field icon="home" label={COPY.address} value={draft.address} placeholder={COPY.addressPlaceholder} dashed onChange={(address) => set({ address })} />
                <PrivateNote>{COPY.addressLock}</PrivateNote>
              </>
            )}

            {step === "travel" && (
              <>
                <View style={s.grid}>
                  {TRAVEL_OPTIONS.map((o) => (
                    <ChoiceTile key={o.value} {...o} multi on={(draft.travelChoices ?? travelChoicesFrom(draft.travel)).includes(o.value)} onPress={() => set({ travelChoices: toggle(draft.travelChoices ?? travelChoicesFrom(draft.travel), o.value) })} />
                  ))}
                </View>
                <Field icon="create" label={COPY.other} value={draft.travelOther} placeholder={COPY.other} dashed onChange={(travelOther) => set({ travelOther })} />
              </>
            )}

            {step === "spend" && (
              <>
                <BudgetRange comfort={draft.comfortAmount !== undefined ? Number(draft.comfortAmount) : (SPEND_OPTIONS.find(o => o.value === draft.spend)?.comfortCents ?? 2000) / 100} limit={draft.hardLimit === "" ? 50 : Number(draft.hardLimit) || 0} onChange={(comfort, limit) => set({ comfortAmount: String(comfort), hardLimit: String(limit) })} />
              </>
            )}

            {step === "food" && (
              <>
                <View style={s.grid}>
                  {FOOD_OPTIONS.map((o) => (
                    <ChoiceTile key={o.value} {...o} hint="" multi on={draft.food.includes(o.value)} onPress={() => set({ food: toggleFood(draft.food, o.value) })} />
                  ))}
                </View>
                {draft.food.includes("allergies") && (
                  <Field icon="medkit" label={COPY.allergies} value={draft.allergies} placeholder="Peanuts, shellfish" onChange={(allergies) => set({ allergies })} />
                )}

              </>
            )}

            {step === "matters" && (
              <>
                <View style={s.grid}>
                  {MATTERS_OPTIONS.map((o) => (
                    <ChoiceTile key={o.value} {...o} multi hint="" on={draft.matters.includes(o.value)} onPress={() => set({ matters: toggle(draft.matters, o.value) })} />
                  ))}
                </View>
                <View style={s.grid}>{EXTRA_PRIORITIES.map(o => <ChoiceTile key={o.value} {...o} multi on={(draft.extraPriorities ?? []).includes(o.value)} onPress={() => set({ extraPriorities: toggle(draft.extraPriorities ?? [], o.value) })} />)}</View>
                <ToggleRow label={COPY.lateOk} on={draft.lateOk} onPress={() => set({ lateOk: !draft.lateOk })} />
              </>
            )}

            {step === "about" && (
              <>
                <View style={s.wRow}>
                  <View style={s.wMark}><Text style={s.wText}>W</Text></View>
                  <View style={s.wBubble}><Text style={s.wBubbleText}>{copy.sub}</Text></View>
                </View>
                <TextInput accessibilityLabel={copy.title} value={draft.about} onChangeText={(about) => set({ about })} multiline
                  placeholder="Bad knee, so no long walks. I start work at 7 on weekdays." placeholderTextColor={t.dim} style={s.youBubble} />
                <View style={s.chips}>
                  {ABOUT_CHIPS.map((c) => (
                    <Touchable key={c} accessibilityLabel={`Add ${c}`} disabled={draft.about.includes(c)} haptic="light" onPress={() => set({ about: draft.about.trim() ? `${draft.about.trim()}. ${c}` : c })} style={s.chip}>
                      <Text style={s.chipText}>{`+ ${c}`}</Text>
                    </Touchable>
                  ))}
                </View>
                <PrivateNote>{COPY.wordsLock}</PrivateNote>
              </>
            )}

            {problem && (
              <View accessibilityRole="alert" style={s.problem}>
                <Ionicons name="alert-circle" size={16} color={t.red} />
                <Text style={s.problemText}>{problem}</Text>
              </View>
            )}
          </Animated.View>
        </ScrollView>

        <View style={[s.footer, { paddingBottom: insets.bottom + space.md }]}>
          <Touchable accessibilityLabel={last ? (editing ? "Save" : COPY.finish) : COPY.continue} haptic="medium" disabled={saving} onPress={() => void next()} style={s.cta}>
            <Text style={s.ctaText}>{saving ? COPY.saving : last ? (editing ? "Save" : COPY.finish) : COPY.continue}</Text>
          </Touchable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function Field({ icon, label, value, placeholder, onChange, dashed }: {
  icon: string; label: string; value: string; placeholder?: string; onChange: (v: string) => void; dashed?: boolean;
}) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View style={[s.field, dashed && { borderStyle: "dashed" }]}>
      <Ionicons name={icon as never} size={18} color={t.violet} />
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={label}
        placeholderTextColor={t.dim} style={s.fieldInput} />
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  root: { flex: 1, backgroundColor: t.bg },
  frame: { flex: 1, width: "100%", maxWidth: 600, alignSelf: "center" },
  top: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.sm },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" },
  bar: { flex: 1, flexDirection: "row", gap: 4 },
  seg: { flex: 1, height: 6, borderRadius: 3, backgroundColor: t.border },
  segOn: { backgroundColor: t.violet },
  skip: { minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" },
  skipText: { ...type.smallMed, color: t.muted },
  content: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xl },
  title: { ...type.display, fontSize: 30, lineHeight: 35, color: t.text },
  sub: { ...type.body, color: t.muted },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: space.sm },
  field: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface },
  fieldInput: { flex: 1, ...type.body, color: t.text, paddingVertical: space.sm },
  limitRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  limitLabel: { ...type.bodyMed, color: t.muted },
  dots: { flex: 1, borderBottomWidth: 1.5, borderStyle: "dashed", borderColor: t.border },
  limitBox: { flexDirection: "row", alignItems: "center", borderRadius: radius.sm, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface, paddingHorizontal: 10, minHeight: 44 },
  limitDollar: { ...type.bodyMed, color: t.text },
  limitInput: { width: 64, ...type.bodyMed, color: t.text, paddingVertical: 6, paddingLeft: 2, outlineWidth: 0 } as never,
  wRow: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  wMark: { width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: t.blue, alignItems: "center", justifyContent: "center" },
  wText: { fontWeight: "600", color: t.blue },
  wBubble: { flex: 1, backgroundColor: t.surfaceAlt, borderRadius: 18, borderTopLeftRadius: 6, padding: space.md },
  wBubbleText: { ...type.body, color: t.text },
  youBubble: {
    minHeight: 120, ...type.body, color: t.text, textAlignVertical: "top", backgroundColor: t.surface, padding: space.md,
    borderWidth: 1, borderColor: t.border, borderRadius: 18, borderTopRightRadius: 6,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: t.violetSoft, justifyContent: "center" },
  chipText: { ...type.smallMed, color: t.violet },
  problem: { flexDirection: "row", gap: 6, alignItems: "center", backgroundColor: t.redSoft, borderRadius: radius.md, padding: space.sm },
  problemText: { ...type.small, color: t.red, flex: 1 },
  footer: { paddingHorizontal: space.lg, paddingTop: space.sm },
  cta: { minHeight: 56, borderRadius: radius.md, backgroundColor: t.brand, alignItems: "center", justifyContent: "center" },
  ctaText: { ...type.heading, color: t.onBrand },
}));
