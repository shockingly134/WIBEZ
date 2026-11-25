import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, Switch, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { confirmAction, notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import {
  DEFAULT_LIMITS_FORM, PRIORITY_CHOICES, describeLimitsError, formFromServer, isDirty,
  planningLimitsEnabled, toPayload, travelOptions,
  type LimitsErrors, type LimitsForm,
} from "@/lib/planning-limits";
import { Button, Card, Empty, ErrorNotice, Loading, Screen, Touchable } from "@/components/ui";
import { LimitsFromNote } from "@/components/limits-from-note";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * "My private limits" for one group. Only the signed-in member's own row is ever
 * read or written. Nothing uses these yet; the copy says so and promises no
 * behaviour. The whole screen is behind PLANNING_LIMITS_ENABLED on the server
 * and EXPO_PUBLIC_PLANNING_LIMITS_ENABLED here.
 */

type Phase = "loading" | "ready" | "error" | "disabled";

export default function PrivateLimitsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTheme();
  const s = useStylesSheet();
  const navigation = useNavigation();
  const { fontScale } = useWindowDimensions();
  const stack = fontScale >= 1.4;

  const [phase, setPhase] = useState<Phase>(planningLimitsEnabled() ? "loading" : "disabled");
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<LimitsForm>({ ...DEFAULT_LIMITS_FORM });
  const [saved, setSaved] = useState<LimitsForm>({ ...DEFAULT_LIMITS_FORM });
  const [exists, setExists] = useState(false);
  const [errors, setErrors] = useState<LimitsErrors>({});
  const [banner, setBanner] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const dirty = phase === "ready" && isDirty(form, saved);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const load = useCallback(async () => {
    if (!planningLimitsEnabled() || !id) return;
    setPhase("loading");
    setLoadError("");
    try {
      const row = await api.getMyPlanningConstraints(id);
      const next = formFromServer(row);
      setForm(next);
      setSaved(next);
      setExists(row.exists);
      setPhase("ready");
    } catch (e) {
      const problem = describeLimitsError(e);
      if (problem.kind === "disabled") setPhase("disabled");
      else { setLoadError(problem.message); setPhase("error"); }
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  // Leaving with unsaved edits asks first, the same confirm used elsewhere.
  useEffect(() => {
    return navigation.addListener("beforeRemove", (e) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      confirmAction(
        "Discard your changes?",
        "You have edits that are not saved.",
        () => { dirtyRef.current = false; navigation.dispatch(e.data.action); },
        "Discard",
      );
    });
  }, [navigation]);

  function edit(patch: Partial<LimitsForm>, clear?: keyof LimitsErrors) {
    setForm((f) => ({ ...f, ...patch }));
    setBanner(null);
    if (clear) setErrors((x) => ({ ...x, [clear]: undefined, ...(clear === "ceiling" ? { comfort: undefined } : {}) }));
  }

  async function save() {
    if (busyRef.current) return;
    const result = toPayload(form);
    if (!result.ok) {
      setErrors(result.errors);
      setBanner({ tone: "error", text: "Fix the highlighted fields, then save again." });
      return;
    }
    setErrors({});
    setBanner(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const row = await api.putMyPlanningConstraints(id!, result.payload);
      const next = formFromServer(row);
      setForm(next);
      setSaved(next);
      setExists(true);
      setBanner({ tone: "ok", text: "Saved. Only you can see this." });
    } catch (e) {
      // The form is left exactly as typed.
      const problem = describeLimitsError(e);
      if (problem.kind === "disabled") setPhase("disabled");
      else if (problem.kind === "comfort") setErrors({ comfort: problem.message });
      else setBanner({ tone: "error", text: problem.message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function confirmRemove() {
    confirmAction(
      "Remove your limits?",
      "Your saved limits for this group are deleted. You can add them again later.",
      async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        try {
          await api.deleteMyPlanningConstraints(id!);
          const fresh = { ...DEFAULT_LIMITS_FORM };
          setForm(fresh);
          setSaved(fresh);
          setExists(false);
          setErrors({});
          setBanner({ tone: "ok", text: "Your limits were removed." });
        } catch (e) {
          const problem = describeLimitsError(e);
          if (problem.kind === "disabled") setPhase("disabled");
          else notify("Could not remove your limits", problem.message);
        } finally {
          busyRef.current = false;
          setBusy(false);
        }
      },
      "Remove",
    );
  }

  if (phase === "disabled") {
    return (
      <Screen>
        <Empty emoji="🔒" title="Not available yet"
               body="Private limits aren't switched on. Nothing has been saved and nothing is collected." />
      </Screen>
    );
  }
  if (phase === "loading") return <Screen><Loading /></Screen>;
  if (phase === "error") {
    return <Screen><ErrorNotice message={loadError} onRetry={() => void load()} /></Screen>;
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={s.heading}>My private limits</Text>

        <Card outlined style={{ gap: space.sm }}>
          <Text style={s.body}>
            Only you can see these. Other members, the group owner and WIBEZ staff can&apos;t
            view them in the app or the admin console.
          </Text>
          <Text style={s.body}>
            They&apos;re saved for private planning, which isn&apos;t switched on yet. Nothing
            uses them today. You can remove them at any time.
          </Text>
        </Card>

        {!exists && (
          <Text style={s.hint}>You haven&apos;t saved any limits for this group. These are the starting values.</Text>
        )}

        <LimitsFromNote form={form} disabled={busy} onFill={(patch) => {
          setForm((f) => ({ ...f, ...patch }));
          setBanner(null);
          setErrors((x) => ({ ...x, ceiling: undefined, comfort: undefined, travelMin: undefined }));
        }} />

        <Card style={{ gap: space.lg }}>
          <SwitchRow label="Needs halal food" value={form.halal} disabled={busy}
                     onChange={(v) => edit({ halal: v })} />

          <View style={[s.pair, stack && s.pairStacked]}>
            <MoneyField label="Budget ceiling per head (optional)" hint="Above this I can't come."
                        value={form.ceiling} error={errors.ceiling} disabled={busy}
                        onChange={(v) => edit({ ceiling: v }, "ceiling")} />
            <MoneyField label="Comfortable budget per head (optional)" hint="Up to this is easy."
                        value={form.comfort} error={errors.comfort} disabled={busy}
                        onChange={(v) => edit({ comfort: v }, "comfort")} />
          </View>

          <View accessibilityRole="radiogroup" accessibilityLabel="How far I'm comfortable travelling">
            <Text style={s.label}>How far I&apos;m comfortable travelling</Text>
            <View style={s.chips}>
              {travelOptions(form.travelMin).map((m) => (
                <Chip key={m} label={`${m} min`} selected={form.travelMin === m} disabled={busy}
                      onPress={() => edit({ travelMin: m }, "travelMin")} />
              ))}
            </View>
            {errors.travelMin ? <FieldError text={errors.travelMin} /> : null}
          </View>

          <SwitchRow label="Late finish on weekdays is fine" value={form.lateOk} disabled={busy}
                     onChange={(v) => edit({ lateOk: v })} />
          <SwitchRow label="I usually have a car" value={form.hasCar} disabled={busy}
                     onChange={(v) => edit({ hasCar: v })} />

          <View>
            <Text style={s.label}>Nearest MRT station or area (optional)</Text>
            <LimitInput accessibilityLabel="Nearest MRT station or area" value={form.station}
                        onChangeText={(v) => edit({ station: v }, "station")} editable={!busy}
                        maxLength={40} autoCapitalize="words" autoCorrect={false}
                        invalid={!!errors.station} placeholder="e.g. Tampines or EW12" />
            <Text style={s.hint}>A station or area name. Never your address.</Text>
            {errors.station ? <FieldError text={errors.station} /> : null}
          </View>

          <View accessibilityRole="radiogroup" accessibilityLabel="What matters most">
            <Text style={s.label}>What matters most (optional)</Text>
            <View style={s.chips}>
              {PRIORITY_CHOICES.map((c) => (
                <Chip key={c.label} label={c.label} selected={form.priority === c.value} disabled={busy}
                      onPress={() => edit({ priority: c.value }, "priority")} />
              ))}
            </View>
          </View>
        </Card>

        {banner && (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
                style={[s.banner, { color: banner.tone === "ok" ? t.green : t.red }]}>
            {banner.text}
          </Text>
        )}

        <View style={{ gap: space.sm }}>
          <Button label={busy ? "Saving…" : "Save"} onPress={() => void save()} disabled={busy || !dirty} />
          {exists && (
            <>
              <Button label="Remove my limits" variant="danger" onPress={confirmRemove} disabled={busy} />
              <Text style={s.hint}>If you leave this group, your limits are deleted automatically.</Text>
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

function SwitchRow({ label, value, onChange, disabled }: {
  label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  const { t } = useTheme();
  const s = useStylesSheet();
  return (
    <View style={s.switchRow}>
      <Text style={[s.switchLabel, { flex: 1 }]}>{label}</Text>
      <Switch accessibilityLabel={label} accessibilityRole="switch" value={value} disabled={disabled}
              onValueChange={onChange}
              trackColor={{ true: t.violet, false: t.surfaceAlt }} thumbColor={t.surface} />
    </View>
  );
}

function Chip({ label, selected, onPress, disabled }: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean;
}) {
  const s = useStylesSheet();
  return (
    <Touchable accessibilityRole="radio" accessibilityLabel={label} selected={selected}
               disabled={disabled} onPress={onPress} haptic="none"
               style={[s.chip, selected && s.chipOn]}>
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Touchable>
  );
}

function MoneyField({ label, hint, value, onChange, error, disabled }: {
  label: string; hint: string; value: string; onChange: (v: string) => void;
  error?: string; disabled?: boolean;
}) {
  const s = useStylesSheet();
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.label}>{label}</Text>
      <LimitInput accessibilityLabel={label} value={value} onChangeText={onChange}
                  keyboardType="decimal-pad" maxLength={8} editable={!disabled}
                  invalid={!!error} placeholder="S$ none" />
      <Text style={s.hint}>{hint}</Text>
      {error ? <FieldError text={error} /> : null}
    </View>
  );
}

function FieldError({ text }: { text: string }) {
  const { t } = useTheme();
  const s = useStylesSheet();
  return <Text accessibilityRole="alert" style={[s.hint, { color: t.red }]}>{text}</Text>;
}

/** A text input with the visible keyboard-focus ring the shared Touchable has. */
function LimitInput({ invalid, ...props }: React.ComponentProps<typeof TextInput> & { invalid?: boolean }) {
  const { t } = useTheme();
  const s = useStylesSheet();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...props}
      placeholderTextColor={t.dim}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[s.input, invalid && { borderColor: t.red, borderWidth: 1 },
        focused && { outlineColor: t.focus, outlineWidth: 2, outlineStyle: "solid", outlineOffset: 2 }]}
    />
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg },
  heading: { ...type.display, color: t.text },
  body: { ...type.body, color: t.text, lineHeight: 23 },
  label: { ...type.smallMed, color: t.text, marginBottom: space.sm },
  hint: { ...type.small, color: t.muted, marginTop: space.xs, lineHeight: 19 },
  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 13, minHeight: 48,
    ...type.body, color: t.text,
  },
  pair: { flexDirection: "row", gap: space.md },
  pairStacked: { flexDirection: "column" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: 48, paddingHorizontal: space.lg, justifyContent: "center",
    borderRadius: radius.pill, backgroundColor: t.surfaceAlt,
  },
  chipOn: { backgroundColor: t.violet },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onViolet },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
  switchLabel: { ...type.bodyMed, color: t.text },
  banner: { ...type.smallMed },
}));
