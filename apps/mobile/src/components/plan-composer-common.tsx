import { AccessibilityInfo, Platform, Text, View, findNodeHandle, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ComposerField, ComposerIssue } from "@/lib/plan-composer";
import { makeStyles, space, type, useTheme } from "./theme";

/** Large text collapses grids to one column, the same threshold the plan card uses. */
export const useStacked = () => useWindowDimensions().fontScale >= 1.4;

/** Where each field's focus target lives: the control group (web) and its message (screen readers). */
export type Register = (field: ComposerField, kind: "group" | "error") => (node: unknown) => void;

/** Moves focus to a field: its first control in the browser, its message to a screen reader. */
export function focusField(nodes: Partial<Record<ComposerField, { group?: unknown; error?: unknown }>>, field: ComposerField) {
  const target = nodes[field];
  if (!target) return;
  if (Platform.OS === "web") {
    const root = target.group as HTMLElement | undefined;
    const control = root?.matches?.("input,textarea,button,[tabindex]") ? root
      : root?.querySelector?.<HTMLElement>('[role="radio"],[role="checkbox"],input,button,[tabindex="0"]');
    control?.focus?.();
  } else if (target.error) {
    const handle = findNodeHandle(target.error as never);
    if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
  }
}

/** Arrow keys move between the options of a radio group in the browser; Space or Enter picks. */
const arrowKeys = (e: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }) => {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const group = e.currentTarget as HTMLElement;
  const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
  const at = radios.findIndex((r) => r === e.target || r.contains(e.target as Node));
  if (at < 0 || radios.length === 0) return;
  e.preventDefault();
  radios[(at + step + radios.length) % radios.length]!.focus();
};
export const webKeys = (on: boolean) => (Platform.OS === "web" && on ? { onKeyDown: arrowKeys } : {});

export function FieldError({ issue, field, reg }: { issue: ComposerIssue | null; field: ComposerField; reg: Register }) {
  const s = useStyles();
  const { t } = useTheme();
  if (!issue || issue.field !== field) return null;
  return (
    <View ref={reg(field, "error") as never} accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.error}>
      <Ionicons name="alert-circle" size={18} color={t.red} />
      <Text style={s.errorText}>{issue.message}</Text>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  error: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: space.sm },
  errorText: { ...type.small, color: t.red, flex: 1 },
}));
