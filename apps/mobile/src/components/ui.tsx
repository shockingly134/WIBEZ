import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import {
  ActivityIndicator, Animated, Easing, Image, Pressable, StyleSheet,
  Text, View, type AccessibilityRole, type StyleProp, type ViewStyle,
} from "react-native";
import { useReducedMotion } from "@/lib/motion";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { avatarGradient, elevationFor, initials, makeStyles, radius, space, type, useTheme } from "./theme";

export function Screen({ children }: { children: ReactNode }) {
  const styles = useStylesSheet();
  return <View style={styles.screen}>{children}</View>;
}

/**
 * The default container. No border by default — spacing and the surface step do
 * the separating. `outlined` exists for the rare case where a hairline is
 * genuinely doing a job.
 */
export function Card({
  children, style, outlined, tone,
}: {
  children: ReactNode; style?: StyleProp<ViewStyle>; outlined?: boolean;
  tone?: "brand" | "amber" | "green" | "red";
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const toneBg = tone && { brand: t.brandSoft, amber: t.amberSoft,
                           green: t.greenSoft, red: t.redSoft }[tone];
  return (
    <View style={[
      styles.card,
      outlined && { borderWidth: StyleSheet.hairlineWidth, borderColor: t.border },
      toneBg ? { backgroundColor: toneBg } : null,
      style,
    ]}>
      {children}
    </View>
  );
}

/** A press that acknowledges itself. Scale plus a light tap, nothing more. */
export function Touchable({
  children, onPress, style, haptic = "light", disabled, accessibilityLabel, selected, accessibilityRole = "button",
}: {
  children: ReactNode; onPress: () => void; style?: StyleProp<ViewStyle>;
  haptic?: "light" | "medium" | "none"; disabled?: boolean; accessibilityLabel?: string; selected?: boolean; accessibilityRole?: AccessibilityRole;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();

  const spring = (to: number) => {
    if (reduced) { scale.setValue(1); return; }
    Animated.spring(scale, { toValue: to, useNativeDriver: true, speed: 40, bounciness: 4 }).start();
  };

  return (
    <Pressable
      accessibilityRole={accessibilityRole} accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPressIn={() => spring(0.975)}
      onPressOut={() => spring(1)}
      onPress={() => {
        if (haptic !== "none") {
          void Haptics.impactAsync(
            haptic === "medium"
              ? Haptics.ImpactFeedbackStyle.Medium
              : Haptics.ImpactFeedbackStyle.Light,
          ).catch(() => undefined);
        }
        onPress();
      }}
    >
      <Animated.View style={[{ transform: [{ scale }] }, disabled && { opacity: 0.5 }, style]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

export function Button({
  label, onPress, variant = "primary", disabled, icon, full = true,
}: {
  label: string; onPress: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean; icon?: ReactNode; full?: boolean;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const body = (
    <View style={[styles.buttonInner, !full && { alignSelf: "flex-start" }]}>
      {icon}
      <Text style={[
        styles.buttonLabel,
        variant === "ghost" && { color: t.muted },
        variant === "danger" && { color: t.red },
      ]}>
        {label}
      </Text>
    </View>
  );

  if (variant === "primary") {
    return (
      <Touchable accessibilityLabel={label} onPress={onPress} disabled={disabled} haptic="medium">
        <LinearGradient
          colors={[t.brand, t.brandDeep]}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={styles.button}
        >
          {body}
        </LinearGradient>
      </Touchable>
    );
  }

  return (
    <Touchable accessibilityLabel={label} onPress={onPress} disabled={disabled}>
      <View style={[
        styles.button,
        variant === "secondary" && { backgroundColor: t.surfaceAlt },
        (variant === "ghost" || variant === "danger") && styles.buttonBare,
      ]}>
        {body}
      </View>
    </Touchable>
  );
}

export function Pill({ label, tone = "neutral", solid }: {
  label: string;
  tone?: "neutral" | "brand" | "good" | "warn" | "bad" | "info";
  solid?: boolean;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const map = {
    neutral: [t.surfaceAlt, t.muted],
    brand:   [t.brandSoft, t.brand],
    good:    [t.greenSoft, t.green],
    warn:    [t.amberSoft, t.amber],
    bad:     [t.redSoft, t.red],
    info:    [t.blueSoft, t.blue],
  }[tone] as [string, string];

  return (
    <View style={[
      styles.pill,
      { backgroundColor: solid ? map[1] : map[0] },
    ]}>
      <Text style={[styles.pillLabel, { color: solid ? t.bg : map[1] }]}>{label}</Text>
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  const styles = useStylesSheet();
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

/**
 * Avatars are gradient-filled and derived from the name, so a person is
 * recognisable at a glance in a member strip without any uploaded image.
 */
export function Avatar({ name, url, size = 44, ring }: {
  name: string; url?: string | null; size?: number; ring?: boolean;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const box = {
    width: size, height: size, borderRadius: size / 2,
    ...(ring ? { borderWidth: 2, borderColor: t.bg } : null),
  };

  if (url) {
    return <Image source={{ uri: url }} style={[{ overflow: "hidden" as const }, box]} />;
  }

  return (
    <LinearGradient
      colors={[...avatarGradient(name)]}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
      style={[styles.avatar, box]}
    >
      <Text style={{
        color: t.onBrand, fontWeight: "700",
        fontSize: size * 0.36, letterSpacing: 0.2,
      }}>
        {initials(name)}
      </Text>
    </LinearGradient>
  );
}

/** Overlapping avatars, the way every group app shows a membership at a glance. */
export function AvatarStack({ people, max = 5, size = 32 }: {
  people: { id: string; display_name: string; avatar_url?: string | null }[];
  max?: number; size?: number;
}) {
  const styles = useStylesSheet();
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <View style={styles.stack}>
      {shown.map((p, i) => (
        <View key={p.id} style={{ marginLeft: i === 0 ? 0 : -size * 0.22, zIndex: max - i }}>
          <Avatar name={p.display_name} url={p.avatar_url} size={size} ring />
        </View>
      ))}
      {rest > 0 && (
        <View style={[
          styles.stackRest,
          { width: size, height: size, borderRadius: size / 2, marginLeft: -size * 0.22 },
        ]}>
          <Text style={styles.stackRestText}>+{rest}</Text>
        </View>
      )}
    </View>
  );
}

/** A skeleton beats a spinner: it says what is about to appear. */
export function Skeleton({ height = 16, width = "100%", radius: r = radius.sm, style }: {
  height?: number; width?: number | `${number}%`; radius?: number; style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTheme();
  const pulse = useRef(new Animated.Value(0.4)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) { pulse.setValue(0.7); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.9, duration: 800, useNativeDriver: true,
                               easing: Easing.inOut(Easing.quad) }),
      Animated.timing(pulse, { toValue: 0.4, duration: 800, useNativeDriver: true,
                               easing: Easing.inOut(Easing.quad) }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);

  return (
    <Animated.View style={[
      { height, width, borderRadius: r, backgroundColor: t.surfaceAlt, opacity: pulse },
      style,
    ]} />
  );
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  const styles = useStylesSheet();
  return (
    <View style={{ padding: space.lg, gap: space.md }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.card}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <Skeleton height={44} width={44} radius={22} />
            <View style={{ flex: 1, gap: 8 }}>
              <Skeleton height={14} width="55%" />
              <Skeleton height={11} width="35%" />
            </View>
          </View>
          <Skeleton height={12} width="80%" style={{ marginTop: space.md }} />
        </View>
      ))}
    </View>
  );
}

export function Loading() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  return (
    <View style={styles.centre}>
      <ActivityIndicator color={t.brand} />
    </View>
  );
}

export function Empty({ emoji, art, title, body, action }: {
  emoji?: string;
  /** An animation, where one earns its place. Takes the badge's position. */
  art?: ReactNode;
  title: string; body: string; action?: ReactNode;
}) {
  const styles = useStylesSheet();
  return (
    <View style={styles.centre}>
      {art ? (
        <View style={{ marginBottom: space.sm }}>{art}</View>
      ) : emoji ? (
        <View style={styles.emptyBadge}>
          <Text style={{ fontSize: 30 }}>{emoji}</Text>
        </View>
      ) : null}
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action ? <View style={{ marginTop: space.xl, alignSelf: "stretch" }}>{action}</View> : null}
    </View>
  );
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const styles = useStylesSheet();
  return (
    <View style={styles.error}>
      <Text style={styles.errorTitle}>That didn&apos;t work</Text>
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? (
        <View style={{ marginTop: space.md }}>
          <Button label="Try again" variant="secondary" onPress={onRetry} />
        </View>
      ) : null}
    </View>
  );
}

/** Fades and lifts children in on mount. Staggered by index in a list. */
export function FadeIn({ children, delay = 0, style }: {
  children: ReactNode; delay?: number; style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) { v.stopAnimation(); v.setValue(1); return; }
    v.setValue(0);
    const animation = Animated.timing(v, {
      toValue: 1, duration: 260, delay, useNativeDriver: true,
      easing: Easing.out(Easing.cubic),
    });
    animation.start();
    return () => animation.stop();
  }, [v, delay, reduced]);

  return (
    <Animated.View style={[
      { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] },
      style,
    ]}>
      {children}
    </Animated.View>
  );
}

const useStylesSheet = makeStyles((t) => ({
  screen: { flex: 1, backgroundColor: t.bg },
  card: { backgroundColor: t.surface, borderRadius: radius.lg, padding: space.lg, ...elevationFor(t) },

  button: { borderRadius: radius.md, paddingVertical: 15, paddingHorizontal: space.lg },
  buttonBare: { backgroundColor: "transparent", paddingVertical: 11 },
  buttonInner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  buttonLabel: { ...type.bodyMed, color: t.text },

  pill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, alignSelf: "flex-start" },
  pillLabel: { ...type.micro },

  sectionLabel: { ...type.label, color: t.dim, textTransform: "uppercase" },

  avatar: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  stack: { flexDirection: "row", alignItems: "center" },
  stackRest: {
    backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: t.bg,
  },
  stackRestText: { ...type.micro, color: t.muted },

  centre: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  emptyBadge: {
    width: 64, height: 64, borderRadius: 32, backgroundColor: t.surface,
    alignItems: "center", justifyContent: "center", marginBottom: space.lg,
  },
  emptyTitle: { ...type.heading, color: t.text, marginBottom: 6, textAlign: "center" },
  emptyBody: { ...type.body, color: t.muted, textAlign: "center", lineHeight: 21, maxWidth: 300 },

  error: {
    margin: space.lg, padding: space.lg, borderRadius: radius.lg,
    backgroundColor: t.redSoft,
  },
  errorTitle: { ...type.bodyMed, color: t.red, marginBottom: 4 },
  errorText: { ...type.small, color: t.muted, lineHeight: 19 },
}));
