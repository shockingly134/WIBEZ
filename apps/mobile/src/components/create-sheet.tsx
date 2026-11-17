import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo, Modal, Platform, Pressable, ScrollView, Text, View, findNodeHandle, useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { GroupSummary } from "@wibez/core";
import { Avatar, Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { createChoice, memberCountLabel } from "@/lib/needs-you";

export type Anchor = { x: number; y: number; width: number; height: number };

/**
 * The "+" menu: two actions in a small sheet that rises from the button.
 * "Plan something" goes straight to the composer when there is one group to
 * plan in, and otherwise asks which inside this same sheet. Closing (outside
 * tap, Escape on web, the system back gesture) is `onRequestClose`, which
 * Modal wires on every platform.
 */
export function CreateSheet({ visible, anchor, groups, onClose, onNewGroup, onPlan }: {
  visible: boolean;
  anchor: Anchor | null;
  groups: readonly GroupSummary[];
  onClose: () => void;
  onNewGroup: () => void;
  onPlan: (groupId: string) => void;
}) {
  const { t } = useTheme();
  const s = useStyles();
  const { width, height } = useWindowDimensions();
  const [picking, setPicking] = useState(false);
  const panel = useRef<View>(null);
  const choice = createChoice(groups);

  // Each opening starts at the two actions, and focus moves into the sheet.
  useEffect(() => {
    if (!visible) return;
    setPicking(false);
    const timer = setTimeout(() => focusPanel(panel.current), 50);
    return () => clearTimeout(timer);
  }, [visible]);
  useEffect(() => {
    if (visible && picking) focusPanel(panel.current);
  }, [picking, visible]);

  // react-native-web's Modal does not reliably report Escape once focus is on a
  // button inside it, so the browser listens for the key itself, in either step.
  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof document === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [visible, onClose]);

  const plan = () => {
    if (choice.kind === "single") onPlan(choice.group.id);
    else if (choice.kind === "pick") setPicking(true);
  };

  // Above the button, right edges aligned; centred low if it has not been measured.
  const place = anchor
    ? { right: Math.max(space.lg, width - (anchor.x + anchor.width)), bottom: Math.max(space.lg, height - anchor.y + space.sm) }
    : { right: space.lg, bottom: 120 };

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close menu" accessibilityRole="button" onPress={onClose} style={s.scrim} />
      <View pointerEvents="box-none" style={s.layer}>
        <View
          ref={panel}
          tabIndex={-1}
          accessibilityViewIsModal
          accessibilityLabel={picking ? "Choose a group" : "Create"}
          style={[s.panel, place, { maxHeight: height * 0.6 }]}
        >
          {picking && choice.kind === "pick" ? (
            <>
              <View style={s.pickHead}>
                <Touchable accessibilityLabel="Back" onPress={() => setPicking(false)} style={s.back}>
                  <Ionicons name="chevron-back" size={22} color={t.text} />
                </Touchable>
                <Text accessibilityRole="header" style={s.pickTitle}>Which group?</Text>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled">
                {choice.groups.map((g) => (
                  <Touchable
                    key={g.id}
                    surfaceFeedback
                    accessibilityLabel={`Plan something in ${g.name}, ${memberCountLabel(g.member_count)}`}
                    onPress={() => onPlan(g.id)}
                    style={s.item}
                  >
                    <Avatar name={g.name} url={g.avatar_url} size={36} />
                    <View style={s.itemText}>
                      <Text style={s.itemTitle} numberOfLines={1}>{g.name}</Text>
                      <Text style={s.itemSub}>{memberCountLabel(g.member_count)}</Text>
                    </View>
                  </Touchable>
                ))}
              </ScrollView>
            </>
          ) : (
            <>
              {choice.kind === "none" ? (
                <Text style={s.needGroup}>You need a group first. Make one to start planning.</Text>
              ) : (
                <Touchable surfaceFeedback accessibilityLabel="Plan something" onPress={plan} style={s.item}>
                  <Ionicons name="calendar-outline" size={22} color={t.violet} />
                  <View style={s.itemText}>
                    <Text style={s.itemTitle}>Plan something</Text>
                    <Text style={s.itemSub}>Suggest times for a group to vote on</Text>
                  </View>
                </Touchable>
              )}
              <Touchable surfaceFeedback accessibilityLabel="New group" onPress={onNewGroup} style={s.item}>
                <Ionicons name="people-outline" size={22} color={t.violet} />
                <View style={s.itemText}>
                  <Text style={s.itemTitle}>New group</Text>
                  <Text style={s.itemSub}>Then invite friends with a link</Text>
                </View>
              </Touchable>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

/** Web: DOM focus. Native: the screen reader's focus. */
function focusPanel(node: View | null) {
  if (!node) return;
  if (Platform.OS === "web") (node as unknown as HTMLElement).focus?.();
  else {
    const tag = findNodeHandle(node);
    if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
  }
}

/** Returns focus to the "+" after the sheet closes. */
export function focusBack(node: View | null) {
  if (!node) return;
  if (Platform.OS === "web") {
    const el = node as unknown as HTMLElement;
    (el.querySelector?.("[role=button]") as HTMLElement | null)?.focus?.();
  } else {
    const tag = findNodeHandle(node);
    if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
  }
}

const useStyles = makeStyles((t) => ({
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.32)" },
  layer: { flex: 1 },
  panel: {
    position: "absolute", width: 288, backgroundColor: t.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: t.border, padding: space.xs, outlineStyle: "none" as never,
    shadowColor: t.shadow, shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10,
  },
  item: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md },
  itemText: { flex: 1, gap: 1 },
  itemTitle: { ...type.bodyMed, color: t.text },
  itemSub: { ...type.small, color: t.muted },
  needGroup: { ...type.small, color: t.muted, padding: space.md },
  pickHead: { flexDirection: "row", alignItems: "center", gap: space.xs },
  back: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  pickTitle: { ...type.heading, color: t.text },
}));
