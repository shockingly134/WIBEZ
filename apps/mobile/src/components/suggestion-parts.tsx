import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Linking, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useMotionActive, useReducedMotion } from "@/lib/motion";
import { SUGGESTION_COPY, copyFor, isDemoContent, type OptionView } from "@/lib/plan-suggestions";
import { Pill, Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * Shared pieces of "ask W for options": the W mark and its label, the calm
 * generating indicator, one option's body and its source link. W and anything
 * it produces wear the assistant's cyan (`blue` in the palette); coral stays
 * with each screen's one primary action.
 */

/** The rounded W: the assistant's signature, small. Decorative; the label beside it names it. */
export function WMark({ size = 28 }: { size?: number }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants"
      style={[s.mark, { width: size, height: size, borderRadius: size / 2, backgroundColor: t.blueSoft, borderColor: t.blue }]}>
      <Text style={[s.markText, { fontSize: Math.round(size * 0.5), color: t.blue }]}>W</Text>
    </View>
  );
}

/** "Suggested by W, the AI assistant", so nobody mistakes a card for a person's message. */
export function ByW({ short }: { short?: boolean }) {
  const s = useStyles();
  return (
    <View style={s.byRow}>
      <WMark />
      <Text style={s.byText}>{short ? SUGGESTION_COPY.byWShort : SUGGESTION_COPY.byW}</Text>
    </View>
  );
}

/**
 * A slow breathing glow behind the W while W works. It stops when the app or
 * tab is hidden or the screen loses focus, and under Reduce Motion it does not
 * move at all: the words beside it carry the state.
 */
export function GeneratingMark() {
  const s = useStyles();
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const active = useMotionActive();
  const glow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    glow.stopAnimation();
    if (reduced || !active) { glow.setValue(0); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(glow, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(glow, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [reduced, active, glow]);
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants" style={s.glowWrap}>
      <Animated.View style={[s.glow, { backgroundColor: t.blueSoft, opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
        transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.06] }) }] }]} />
      <WMark size={56} />
    </View>
  );
}

/** A message inline, never an alert: read out when it appears. */
export function Inline({ tone = "error", children }: { tone?: "error" | "info"; children: ReactNode }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View accessible accessibilityRole={tone === "error" ? "alert" : undefined} accessibilityLiveRegion="polite"
      style={[s.inline, tone === "info" && { backgroundColor: t.blueSoft }]}>
      <Ionicons name={tone === "error" ? "alert-circle" : "information-circle"} size={18} color={tone === "error" ? t.red : t.blue} />
      <Text style={[s.inlineText, { color: tone === "error" ? t.red : t.text }]}>{children}</Text>
    </View>
  );
}

/** The source: a link showing its domain and how long ago it was checked. Plain text when the link cannot be opened. */
export function SourceLink({ source, demo = false }: { source: OptionView["source"]; demo?: boolean }) {
  const s = useStyles();
  const { t } = useTheme();
  if (demo || isDemoContent("", source.url ? [source.url] : [])) return <View style={s.sourceRow}>
    <Ionicons name="document-text-outline" size={16} color={t.muted} />
    <View style={s.factContent}><Text style={s.termsTitle}>Demo data</Text><Text style={s.sourceChecked}>Fictional venue · no live source check</Text></View>
  </View>;
  if (!source.url || !source.domain) {
    return (
      <View style={s.sourceRow}>
        <Ionicons name="document-text-outline" size={16} color={t.muted} />
        <Text style={s.sourcePlain}>
          {source.title ?? SUGGESTION_COPY.sourceFallback} · {source.checked}. {SUGGESTION_COPY.sourceNoLink}
        </Text>
      </View>
    );
  }
  const url = source.url;
  return (
    <Touchable accessibilityRole="link" accessibilityLabel={`${copyFor.sourceLink(source.domain)}, ${source.checked}`}
      haptic="none" onPress={() => { void Linking.openURL(url).catch(() => undefined); }} style={s.link}>
      <Ionicons name="open-outline" size={16} color={t.blue} />
      <View style={{ flexShrink: 1, gap: 3 }}><Text style={s.linkText}>{source.domain}</Text><Text style={s.sourceChecked}>{source.checked.replace(/^checked/, "Checked")}</Text></View>
    </Touchable>
  );
}

/**
 * One option as the server gave it. The full variant adds the "why it fits"
 * line; the compact one is for the chat card. Nothing here is computed beyond
 * formatting: a missing price says so, hours appear only as the quoted snippet.
 */
export function OptionBody({ view, variant, budgetTag, showHeading = true }: { view: OptionView; variant: "full" | "compact"; budgetTag: string; showHeading?: boolean }) {
  const s = useStyles(), { t } = useTheme();
  const full = variant === "full";
  const demo = isDemoContent(view.title, view.source.url ? [view.source.url] : []);
  return <View style={s.body}>
    {showHeading && <Text accessibilityRole="header" style={[s.title, full && s.titleFull]}>{view.title}</Text>}
    <View style={s.priceRow}>
      <View style={{ gap: 4, flexShrink: 1 }}><Text style={s.factLabel}>{demo ? "Sample price" : "Source price"}</Text><Text style={[s.price, !view.price.found && { color: t.muted }]}>{view.price.text}</Text></View>
      {view.overBudget && <Pill label={budgetTag} tone="warn" />}
    </View>
    <View style={s.factRow}>
      <Ionicons name="location-outline" size={20} color={t.violet} />
      <View style={s.factContent}><Text style={s.factLabel}>Location</Text><Text style={s.factValue}>{view.venueLine ?? "Location not listed"}</Text></View>
    </View>
    <View style={s.factRow}>
      <Ionicons name="time-outline" size={20} color={t.violet} />
      <View style={s.factContent}><Text style={s.factLabel}>{view.availability.kind === "hours_listed" ? (demo ? "Sample hours" : "Hours from the source") : "Availability"}</Text><Text style={s.factValue}>{view.availability.kind === "hours_listed" ? view.availability.quote : view.availability.text}</Text></View>
    </View>
    {full && <View style={s.why}><Text style={s.factLabel}>Why it fits</Text><Text style={s.whyText}>{view.why}</Text></View>}
    <View style={s.linkRow}><SourceLink source={view.source} demo={demo} />{view.directionsUrl && <DirectionsLink url={view.directionsUrl} venue={view.venueLine ?? view.title} />}</View>
  </View>;
}

export function UncheckedTerms({ demo = false }: { demo?: boolean }) {
  const s = useStyles(), { t } = useTheme();
  return <View style={s.termsNotice}>
    <Ionicons name="document-text-outline" size={19} color={t.muted} />
    <View style={s.factContent}><Text style={s.termsTitle}>{demo ? "Demo terms not provided" : "Terms not checked yet"}</Text><Text style={s.termsText}>{demo ? "This fictional plan has no booking policy. Real plans need a confirmed price, deposit and cancellation policy before booking." : "Confirm the final price, deposit and cancellation policy with the venue before booking."}</Text></View>
  </View>;
}

/** Opens Google Maps transit directions in the viewer's own Maps, from their own location. */
export function DirectionsLink({ url, venue }: { url: string; venue: string }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <Touchable accessibilityRole="link" accessibilityLabel={`Directions to ${venue} in Google Maps`} haptic="light"
      onPress={() => { void Linking.openURL(url).catch(() => undefined); }} style={s.directions}>
      <Ionicons name="navigate" size={15} color={t.violet} />
      <Text style={s.directionsText}>{SUGGESTION_COPY.directions}</Text>
    </Touchable>
  );
}

const useStyles = makeStyles((t) => ({
  mark: { alignItems: "center", justifyContent: "center", borderWidth: 1.5 },
  markText: { fontWeight: "800", letterSpacing: -0.5 },
  byRow: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  byText: { ...type.smallMed, color: t.blue, flexShrink: 1 },

  glowWrap: { width: 96, height: 96, alignItems: "center", justifyContent: "center" },
  glow: { position: "absolute", width: 96, height: 96, borderRadius: 48 },

  inline: { flexDirection: "row", alignItems: "flex-start", gap: 6, borderRadius: radius.md, paddingVertical: 2 },
  inlineText: { ...type.small, flex: 1 },

  sourceRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, minHeight: 32 },
  sourcePlain: { ...type.small, color: t.muted, flex: 1 },
  link: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, alignSelf: "flex-start", paddingVertical: space.xs },
  linkText: { ...type.smallMed, color: t.blue, flexShrink: 1 },

  body: { gap: 18 },
  sourceChecked: { ...type.micro, color: t.muted, letterSpacing: 0 },
  factRow: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  factContent: { flex: 1, minWidth: 0, gap: 5 },
  factLabel: { ...type.small, fontSize: 12, color: t.muted },
  factValue: { ...type.bodyMed, fontSize: 15, lineHeight: 22, color: t.text },
  termsNotice: { flexDirection: "row", gap: 12, borderTopWidth: 1, borderColor: t.border, paddingTop: 16 },
  termsTitle: { ...type.smallMed, color: t.text },
  termsText: { ...type.small, color: t.muted, lineHeight: 21 },
  linkRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: space.md },
  directions: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: t.violetSoft },
  directionsText: { ...type.smallMed, color: t.violet },
  title: { ...type.heading, color: t.text },
  titleFull: { fontSize: 19, lineHeight: 25 },
  venue: { ...type.small, color: t.muted },
  priceRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: space.sm, paddingBottom: 16, borderBottomWidth: 1, borderColor: t.border },
  price: { ...type.title, fontSize: 24, color: t.text, fontVariant: ["tabular-nums"] },
  availRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  availText: { ...type.small, color: t.muted, flex: 1 },
  availability: { gap: 2 },
  availLabel: { ...type.micro, color: t.dim, textTransform: "uppercase" },
  availQuote: { ...type.small, color: t.text, fontStyle: "italic" },
  why: { gap: 6 },
  whyLabel: { ...type.micro, color: t.dim, textTransform: "uppercase" },
  whyText: { ...type.body, fontSize: 15, lineHeight: 23, color: t.text },
}));
