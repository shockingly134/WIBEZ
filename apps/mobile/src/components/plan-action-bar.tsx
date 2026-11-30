import { Text, View, ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ACTION_LABELS, hasActions, type PlanActionKind, type PlanActions } from "@/lib/plan-page";
import { Button, Touchable } from "./ui";
import { makeStyles, radius, space, type } from "./theme";

export type TransferState = {
  open: boolean;
  candidates: { id: string; name: string }[];
  error: string | null;
  onPick: (userId: string) => void;
  onClose: () => void;
};

/**
 * Pinned under the page: only what this viewer may do right now. One coral
 * primary at most; everything else is quieter. Renders nothing at all when
 * there is nothing to offer, so there is never an empty bar. It sits below the
 * scroll view rather than over it, so it cannot cover the last content, and it
 * keeps clear of the home indicator. At large font scales the actions stack.
 */
export function PlanActionBar({ actions, busy, error, transfer, onAction }: {
  actions: PlanActions;
  /** The action in flight, so the bar can say so and hold still. */
  busy: PlanActionKind | null;
  /** An inline message about the action that just failed. */
  error: string | null;
  transfer: TransferState;
  onAction: (kind: PlanActionKind) => void;
}) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  if (!hasActions(actions)) return null;
  const stacked = fontScale >= 1.4;
  const disabled = busy !== null;

  const button = (kind: PlanActionKind, variant: "primary" | "secondary" | "danger") => (
    <View key={kind} style={!stacked && variant !== "primary" ? (variant === "danger" ? s.shareSmall : s.share) : undefined}>
      <Button label={ACTION_LABELS[kind]} variant={variant} disabled={disabled} onPress={() => onAction(kind)} />
    </View>
  );

  return (
    <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
     <View style={s.inner}>
      {busy && (
        <Text accessibilityLiveRegion="polite" style={s.status}>
          {busy === "cancel" ? "Cancelling…" : busy === "finalise" ? "Confirming details…" : busy === "accept_quote" ? "Accepting…" : "Working…"}
        </Text>
      )}
      {error && !busy && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.error}>{error}</Text>}

      {transfer.open ? (
        <View style={s.transfer}>
          <Text accessibilityRole="header" style={s.transferTitle}>Who should run this plan?</Text>
          <Text style={s.hint}>Group ownership stays as it is.</Text>
          {transfer.error && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.error}>{transfer.error}</Text>}
          <ScrollView style={s.candidates} keyboardShouldPersistTaps="handled">
            {transfer.candidates.map((c) => (
              <Touchable key={c.id} accessibilityLabel={`Hand over to ${c.name}`} disabled={disabled} onPress={() => transfer.onPick(c.id)}>
                <View style={s.candidate}><Text style={s.candidateText} numberOfLines={1}>{c.name}</Text></View>
              </Touchable>
            ))}
          </ScrollView>
          <Button label="Never mind" variant="ghost" disabled={disabled} onPress={transfer.onClose} />
        </View>
      ) : (
        <>
          {actions.primary && button(actions.primary, "primary")}
          {actions.secondary.length > 0 && (
            <View style={[s.secondary, stacked && s.secondaryStacked]}>
              {actions.secondary.map((kind) => button(kind, kind === "cancel" ? "danger" : "secondary"))}
            </View>
          )}
        </>
      )}
     </View>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  bar: {
    paddingTop: space.md, paddingHorizontal: space.lg,
    backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border,
  },
  inner: { gap: space.sm, width: "100%", maxWidth: 640, alignSelf: "center" },
  secondary: { flexDirection: "row", gap: space.sm },
  secondaryStacked: { flexDirection: "column" },
  share: { flex: 1.2 },
  shareSmall: { flex: 0.8 },
  status: { ...type.smallMed, color: t.muted },
  error: { ...type.small, color: t.red, lineHeight: 20 },
  hint: { ...type.small, color: t.muted },
  transfer: { gap: space.sm },
  transferTitle: { ...type.heading, color: t.text },
  candidates: { maxHeight: 216 },
  candidate: { minHeight: 48, justifyContent: "center", paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt, marginBottom: space.xs },
  candidateText: { ...type.bodyMed, color: t.text },
}));
