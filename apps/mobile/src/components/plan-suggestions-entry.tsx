import { Platform, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { DESCRIPTION_MAX, SUGGESTION_COPY, copyFor } from "@/lib/plan-suggestions";
import { moneyShort, budgetCents, type BudgetChoice, type ComposerIssue, type ComposerState } from "@/lib/plan-composer";
import { BudgetField } from "./plan-composer-steps";
import type { Register } from "./plan-composer-common";
import { Inline, WMark } from "./suggestion-parts";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * "Get options from W", the quiet third way to proceed on the details step.
 * Collapsed it is one outlined button; opened in place it asks for an optional
 * description and the budget cap, says exactly what leaves WIBEZ, and starts a
 * set. Errors appear inline. The coral action on this screen stays "Share with
 * the group"; W's own action wears the assistant's cyan.
 */
export function PlanSuggestionsEntry({ state, issue, reg, busy, error, open, onOpenChange, description, onDescription, blocked, onEnable, onBudget, onStart }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register; busy: boolean; error: string | null;
  open: boolean; onOpenChange: (open: boolean) => void; description: string; onDescription: (text: string) => void;
  blocked?: string; onEnable?: () => void;
  onBudget: (b: BudgetChoice) => void; onStart: (description: string) => void;
}) {
  const s = useStyles();
  const { t, scheme } = useTheme();
  const cents = budgetCents(state.budget);

  if (!open) {
    return (
      <Touchable accessibilityLabel={SUGGESTION_COPY.entryButton} accessibilityHint={SUGGESTION_COPY.entryLine} expanded={false}
        haptic="light" onPress={() => onOpenChange(true)} style={s.entryButton}>
        <WMark size={24} />
        <Text style={s.entryLabel}>{SUGGESTION_COPY.entryButton}</Text>
        <Ionicons name="chevron-down" size={18} color={t.blue} />
      </Touchable>
    );
  }

  return (
    <View style={s.panel}>
      <View style={s.head}>
        <WMark />
        <Text accessibilityRole="header" style={s.panelTitle}>{SUGGESTION_COPY.entryTitle}</Text>
      </View>
      <Text style={s.line}>{SUGGESTION_COPY.entryLine}</Text>

      <View>
        <Text style={s.label}>{SUGGESTION_COPY.descriptionLabel}</Text>
        <TextInput
          value={description} onChangeText={onDescription} multiline maxLength={DESCRIPTION_MAX}
          placeholder={SUGGESTION_COPY.descriptionPlaceholder} placeholderTextColor={t.dim}
          accessibilityLabel={SUGGESTION_COPY.descriptionA11y} editable={!busy}
          style={[s.input, s.multiline, Platform.OS === "web" ? ({ outlineColor: t.focus } as object) : null]}
        />
        <Text accessibilityLabel={`${description.length} of ${DESCRIPTION_MAX} characters`} style={s.counter}>
          {copyFor.counter(description.length)}
        </Text>
      </View>

      {state.needsBooking ? (
        <Text style={s.line}>
          {SUGGESTION_COPY.budgetLine} {cents !== null ? `Up to ${moneyShort(cents)} each.` : ""}
        </Text>
      ) : (
        <BudgetField budget={state.budget} issue={issue} reg={reg} onBudget={onBudget} />
      )}

      <View style={s.disclosure}>
        <Ionicons name="lock-closed-outline" size={16} color={t.muted} style={{ marginTop: 2 }} />
        <Text style={s.disclosureText}>{SUGGESTION_COPY.disclosure}</Text>
      </View>

      {blocked && <Inline>{blocked}</Inline>}
      {onEnable && <Touchable accessibilityLabel="Enable W for this group" disabled={busy} onPress={onEnable} style={s.entryButton}><Text style={s.entryLabel}>Enable W for this group</Text></Touchable>}
      {error && <Inline>{error}</Inline>}

      <View style={s.actions}>
        <Touchable accessibilityLabel={SUGGESTION_COPY.getOptions} disabled={busy || !!blocked} haptic="medium"
          onPress={() => onStart(description)} style={[s.primary, { backgroundColor: t.blue }]}>
          <Text style={[s.primaryText, { color: scheme === "dark" ? t.bg : t.onBrand }]}>
            {busy ? SUGGESTION_COPY.starting : SUGGESTION_COPY.getOptions}
          </Text>
        </Touchable>
        <Touchable accessibilityLabel={SUGGESTION_COPY.closeEntry} disabled={busy} haptic="none"
          onPress={() => onOpenChange(false)} style={s.cancel}>
          <Text style={s.cancelText}>{SUGGESTION_COPY.closeEntry}</Text>
        </Touchable>
      </View>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  entryButton: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, minHeight: 52,
    borderRadius: radius.md, borderWidth: 1.5, borderColor: t.blue, paddingHorizontal: space.lg, paddingVertical: space.sm,
  },
  entryLabel: { ...type.bodyMed, color: t.blue },
  panel: { gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1.5, borderColor: t.blue, backgroundColor: t.blueSoft },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm },
  panelTitle: { ...type.heading, color: t.text, flexShrink: 1 },
  line: { ...type.small, color: t.muted },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  input: { backgroundColor: t.surface, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 13, minHeight: 48, ...type.body, color: t.text },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  counter: { ...type.small, color: t.muted, textAlign: "right", marginTop: 4, fontVariant: ["tabular-nums"] },
  disclosure: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  disclosureText: { ...type.small, color: t.muted, flex: 1 },
  actions: { gap: space.xs },
  primary: { minHeight: 52, borderRadius: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  primaryText: { ...type.bodyMed },
  cancel: { minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  cancelText: { ...type.bodyMed, color: t.muted },
}));
