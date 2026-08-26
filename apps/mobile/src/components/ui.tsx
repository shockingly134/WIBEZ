import type { ReactNode } from "react";
import {
  ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle,
} from "react-native";
import { radius, space, t } from "./theme";

export function Screen({ children }: { children: ReactNode }) {
  return <View style={styles.screen}>{children}</View>;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Button({
  label, onPress, variant = "primary", disabled,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost";
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        variant === "primary" && styles.buttonPrimary,
        variant === "secondary" && styles.buttonSecondary,
        variant === "ghost" && styles.buttonGhost,
        (pressed || disabled) && { opacity: disabled ? 0.4 : 0.7 },
      ]}
    >
      <Text style={[styles.buttonLabel, variant === "ghost" && { color: t.brand }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Pill({ label, tone = "neutral" }: {
  label: string;
  tone?: "neutral" | "brand" | "good" | "warn" | "bad";
}) {
  const tones = {
    neutral: { bg: "#1F1F23", fg: t.muted },
    brand:   { bg: "rgba(255,77,109,0.15)", fg: t.brand },
    good:    { bg: "rgba(52,211,153,0.15)", fg: t.green },
    warn:    { bg: "rgba(255,183,3,0.15)", fg: t.amber },
    bad:     { bg: "rgba(248,113,113,0.15)", fg: t.red },
  }[tone];
  return (
    <View style={[styles.pill, { backgroundColor: tones.bg }]}>
      <Text style={[styles.pillLabel, { color: tones.fg }]}>{label}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.centre}>
      <ActivityIndicator color={t.brand} />
    </View>
  );
}

/**
 * Empty states carry the product's voice — an empty screen is where a new user
 * decides whether this thing is for them.
 */
export function Empty({ title, body, action }: {
  title: string; body: string; action?: ReactNode;
}) {
  return (
    <View style={styles.centre}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action ? <View style={{ marginTop: space.xl, alignSelf: "stretch" }}>{action}</View> : null}
    </View>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.error}>
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>{initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  card: {
    backgroundColor: t.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: t.border, padding: space.lg,
  },
  button: {
    paddingVertical: 14, paddingHorizontal: space.lg,
    borderRadius: radius.md, alignItems: "center",
  },
  buttonPrimary:   { backgroundColor: t.brand },
  buttonSecondary: { backgroundColor: "#1F1F23" },
  buttonGhost:     { backgroundColor: "transparent", paddingVertical: 10 },
  buttonLabel:     { color: t.text, fontWeight: "600", fontSize: 15 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" },
  pillLabel: { fontSize: 11, fontWeight: "600" },
  centre: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  emptyTitle: { color: t.text, fontSize: 17, fontWeight: "600", marginBottom: 6 },
  emptyBody: { color: t.muted, fontSize: 14, textAlign: "center", lineHeight: 20 },
  error: {
    margin: space.lg, padding: space.lg, borderRadius: radius.md,
    borderWidth: 1, borderColor: "rgba(248,113,113,0.35)",
    backgroundColor: "rgba(248,113,113,0.08)", gap: space.md,
  },
  errorText: { color: t.red, fontSize: 14 },
  avatar: { backgroundColor: "#26262B", alignItems: "center", justifyContent: "center" },
  avatarText: { color: t.muted, fontWeight: "600" },
});
