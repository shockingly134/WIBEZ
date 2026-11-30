import { useState, type ReactNode } from "react";
import { Image, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Suggestion } from "@wibez/core";
import { isDemoContent, optionView } from "@/lib/plan-suggestions";
import { Touchable, FadeIn } from "./ui";
import { makeStyles, type, useTheme } from "./theme";

/** Covers convey activity mood, never evidence about a particular venue. */
export function activityCover(title: string, activity = "") {
  const text = title.toLowerCase();
  if (/board.?game|meeple|cafe|coffee/.test(text)) return require("../../assets/plans/cafe.jpg");
  if (/dinner|dining|omakase|kaiseki|restaurant/.test(text)) return require("../../assets/plans/dinner.jpg");
  if (/bowl/.test(text)) return require("../../assets/plans/bowling.jpg");
  if (/karaoke|ktv|sing/.test(`${text} ${activity}`)) return require("../../assets/plans/karaoke.jpg");
  return require("../../assets/plans/cafe.jpg");
}

export function PlanOptionPreview({ option, index = 0, children, detailContent }: {
  option: Suggestion; index?: number; children?: ReactNode; detailContent: ReactNode;
}) {
  const s = styles(), { t } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const view = optionView(option, Date.now());
  const demo = isDemoContent(option.title, [option.source_url]);
  const featured = index === 0;
  return <View style={s.option}>
    <View style={[s.preview, !featured && s.compact]}>
      <View style={[s.art, !featured && s.thumb]}>
        <Image source={activityCover(option.title, option.activity_type)} style={s.image} resizeMode="cover" accessibilityLabel="AI-generated activity illustration, not a venue photo" />
        <View style={s.number}><Text style={s.numberText}>{String(index + 1).padStart(2, "0")}</Text></View>
        {featured && <View style={s.artLabel}><Text style={s.artLabelText}>AI illustration</Text></View>}
      </View>
      <View style={[s.summary, !featured && s.compactSummary]}>
        <Text accessibilityRole="header" style={[s.title, featured && s.featuredTitle]}>{view.title}</Text>
        {!!option.area && <View style={s.location}><Ionicons name="location-outline" size={14} color={t.muted} /><Text style={s.meta}>{option.area}</Text></View>}
        <Text style={[s.price, !view.price.found && s.unlisted]}>{view.price.text}{demo && view.price.found ? " · sample" : ""}</Text>
        <Touchable expanded={expanded} accessibilityLabel={`${expanded ? "Hide" : "View"} details for ${view.title}`} onPress={() => setExpanded(v => !v)} style={s.detailsButton}>
          <Text style={s.detailsText}>{expanded ? "Hide details" : "View details"}</Text><Ionicons name={expanded ? "chevron-up" : "arrow-forward"} size={16} color={t.violet} />
        </Touchable>
      </View>
    </View>
    {expanded && <FadeIn style={s.details}>{detailContent}</FadeIn>}
    {children}
  </View>;
}
const styles = makeStyles(t => ({
  option: { gap: 12 },
  preview: { gap: 16 }, compact: { flexDirection: "row", alignItems: "flex-start", gap: 14 },
  art: { height: 174, borderRadius: 16, overflow: "hidden", backgroundColor: t.surfaceAlt },
  thumb: { width: 96, height: 116, borderRadius: 12, flexShrink: 0 }, image: { width: "100%", height: "100%" },
  number: { position: "absolute", top: 10, left: 10, minWidth: 28, height: 28, borderRadius: 14, backgroundColor: "#2B2620", alignItems: "center", justifyContent: "center" }, numberText: { fontSize: 12, fontWeight: "600", color: "#fff" },
  artLabel: { position: "absolute", right: 10, bottom: 10, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: "#2B2620" }, artLabelText: { fontSize: 10, color: "#fff" },
  summary: { gap: 6 }, compactSummary: { flex: 1, minWidth: 0 }, title: { ...type.heading, lineHeight: 23, color: t.text }, featuredTitle: { ...type.title, fontSize: 23, lineHeight: 28, letterSpacing: -.5 },
  location: { flexDirection: "row", alignItems: "center", gap: 4 }, meta: { ...type.small, color: t.muted },
  price: { ...type.heading, color: t.text, fontVariant: ["tabular-nums"] }, unlisted: { ...type.smallMed, color: t.muted },
  detailsButton: { minHeight: 44, flexDirection: "row", gap: 8, alignItems: "center", alignSelf: "flex-start" }, detailsText: { ...type.smallMed, color: t.violet },
  details: { padding: 16, borderRadius: 16, backgroundColor: t.surfaceAlt, gap: 12 },
}));
