import { useEffect, useState } from "react";
import { Image, Linking, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { bookingFitNote, type BookingFitNote, type BookingReview, type BookingReviewCardMeta, type SuggestionSet, type SuggestionRanking } from "@wibez/core";
import { api } from "@/lib/session";
import { BOOKING_COPY, fitNoteText, isStale, moneyRows, taxesLine, rankedOrder } from "@/lib/booking-review";
import { isDemoContent, optionView, visibleOptions, directionsUrl } from "@/lib/plan-suggestions";
import { PlanOptionPreview, activityCover } from "./plan-option-preview";
import { ByW, DirectionsLink, Inline, OptionBody, UncheckedTerms } from "./suggestion-parts";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * This member's private fit note: their own limits, read from the API for
 * their own row only, compared on this device with the card's verified
 * per-person total. Nothing about it is sent anywhere.
 */
export function useMyFitNote(groupId: string | null, perHeadCents: number | null): BookingFitNote | null {
  const [note, setNote] = useState<BookingFitNote | null>(null);
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    api.getMyPlanningConstraints(groupId)
      .then((mine) => { if (live) setNote(bookingFitNote(mine, perHeadCents)); })
      .catch(() => { if (live) setNote(bookingFitNote(null, perHeadCents)); });
    return () => { live = false; };
  }, [groupId, perHeadCents]);
  return note;
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

/** The card's content: money, every checklist term (stated or not), sources, and the private fit note. */
export function BookingReviewBody({ review, fitNote }: { review: BookingReview; fitNote: BookingFitNote | null }) {
  const s = useStyles();
  const { t } = useTheme();
  const rows = review.money ? moneyRows(review.money) : [];
  const demo = isDemoContent(review.venue_name, review.sources.map(source => source.url));
  const fit = fitNote ? fitNoteText(fitNote) : null;
  const fitColor = fit?.tone === "bad" ? t.red : fit?.tone === "warn" ? t.amber : fit?.tone === "good" ? t.green : t.muted;
  const fitBg = fit?.tone === "bad" ? t.redSoft : fit?.tone === "warn" ? t.amberSoft : fit?.tone === "good" ? t.greenSoft : t.surfaceAlt;

  return (
    <View style={s.body}>
      <View style={s.badge} accessible accessibilityLabel={demo ? "Illustrative demo data. No live venue check." : `${BOOKING_COPY.cloudBadge}. Checked by cloud Gemini.`}>
        <Ionicons name={demo ? "flask-outline" : "cloud-outline"} size={14} color={t.blue} />
        <Text style={s.badgeText}>{demo ? "Demo · sample prices and terms" : BOOKING_COPY.cloudBadge}</Text>
      </View>

      {review.money && (
        <View style={s.section}>
          <Text style={s.sectionLabel}>{demo ? "Sample costs" : BOOKING_COPY.money}</Text>
          {rows.map((r) => (
            <View key={r.label} style={s.moneyRow}>
              <Text style={s.moneyLabel}>{r.label}</Text>
              <Text style={[s.moneyValue, r.strong && s.moneyStrong]}>{r.value}</Text>
            </View>
          ))}
          <Text style={s.small}>{taxesLine(review.money)}</Text>
        </View>
      )}

      {fit && (
        <View style={[s.fit, { backgroundColor: fitBg }]} accessible accessibilityLabel={`${fit.text}. Only you can see this; worked out on your device.`}>
          <Ionicons name="lock-closed" size={14} color={fitColor} />
          <View style={{ flex: 1 }}>
            <Text style={[s.fitText, { color: fitColor }]}>{fit.text}</Text>
            <Text style={s.small}>{`${BOOKING_COPY.deviceBadge} · only you see this`}</Text>
          </View>
        </View>
      )}

      <View style={s.section}>
        <Text style={s.sectionLabel}>{demo ? "Sample booking terms" : BOOKING_COPY.terms}</Text>
        {review.terms.map((term) => (
          <View key={term.key} style={s.term}>
            <Text style={s.termLabel}>{term.label}</Text>
            {term.status === "stated"
              ? <Text style={s.quote}>{`"${term.quote}"`}</Text>
              : <Text style={s.notStated}>{BOOKING_COPY.notStated}</Text>}
          </View>
        ))}
      </View>

      <DirectionsLink url={directionsUrl(review.venue_name, null)} venue={review.venue_name} />

      {demo ? <Text style={s.small}>Fictional venue. These sample amounts and policies are for testing, not a live booking offer.</Text> : review.sources.length > 0 && (
        <View style={s.sources}>
          <Text style={s.small}>{BOOKING_COPY.sources}</Text>
          {review.sources.map((src) => (
            <Touchable key={src.url} accessibilityRole="link" accessibilityLabel={`Open ${host(src.url)}`} onPress={() => void Linking.openURL(src.url)}>
              <Text style={s.link}>{host(src.url)}</Text>
            </Touchable>
          ))}
        </View>
      )}
    </View>
  );
}

/** The Before we book card as the group sees it in chat. */
export function BookingReviewCard({ meta }: { meta: BookingReviewCardMeta }) {
  const s = useStyles();
  const { t } = useTheme();
  const [review, setReview] = useState<BookingReview | null>(null);
  const [error, setError] = useState(false);
  const [shortlist, setShortlist] = useState<SuggestionSet | null>(null);
  const [ranking, setRanking] = useState<SuggestionRanking | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setReview(null); setShortlist(null); setRanking(null); setError(false); setDetailsOpen(false);
    api.suggestions.getSuggestionSet(meta.set_id).then(r => { if (live) setShortlist(r); }).catch(() => {});
    api.suggestions.getRanking(meta.set_id).then(r => { if (live) setRanking(r); }).catch(() => {});
    api.suggestions.getBookingReview(meta.review_id).then((r) => { if (live) setReview(r); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [meta.review_id, meta.set_id]);
  const fitNote = useMyFitNote(review?.group_id ?? null, review?.money?.per_head_cents ?? null);
  const demo = !!review && isDemoContent(review.venue_name, review.sources.map(source => source.url));

  const options = shortlist ? rankedOrder(visibleOptions(shortlist), ranking).slice(0, 3) : [];
  return (
    <View style={s.card}>
      <ByW />
      <Text accessibilityRole="header" style={s.headline}>{options.length ? `Compare ${options.length} plans` : BOOKING_COPY.title}</Text>
      {!review && (error ? <Inline>{BOOKING_COPY.failed}</Inline> : <Text style={s.small}>{BOOKING_COPY.checking}</Text>)}
      {review?.request_sent && (
        <View style={s.sent} accessible>
          <Ionicons name="paper-plane" size={16} color={t.violet} />
          <View style={{ flex: 1 }}>
            <Text style={s.sentTitle}>{BOOKING_COPY.requestSent}</Text>
            <Text style={s.small}>{BOOKING_COPY.requestSentLine}</Text>
          </View>
        </View>
      )}
      {demo ? <Inline tone="info">Demo plans · fictional venues and sample figures.</Inline> : review && !review.request_sent && isStale(review, Date.now()) && <Inline tone="info">{BOOKING_COPY.staleNote}</Inline>}
      {review && review.status === "ready" && (options.length ? <>
        <Text style={s.small}>Pick a possibility. Open the details before you decide.</Text>
        {options.map((option, index) => <View key={option.id} style={s.option}><PlanOptionPreview option={option} index={index} detailContent={<>
          <OptionBody view={optionView(option, Date.now())} variant="full" showHeading={false} budgetTag="Above the plan budget" />
          {option.id === review.suggestion_id ? <BookingReviewBody review={review} fitNote={fitNote} /> : <UncheckedTerms demo={isDemoContent(option.title, [option.source_url])} />}
        </>} /></View>)}
        <Text style={s.small}>Covers are AI illustrations, not venue photos. Demo entries use fictional venues and sample prices and terms.</Text>
      </> : <>
        <Image source={activityCover(review.venue_name)} resizeMode="cover" style={{ width: "100%", height: 160, borderRadius: 16 }} accessibilityLabel="AI activity illustration, not a venue photo" />
        <Text style={s.small}>AI illustration</Text>
        <Text style={s.headline}>{review.venue_name}</Text>
        <Touchable expanded={detailsOpen} accessibilityLabel={`${detailsOpen ? "Hide" : "View"} details for ${review.venue_name}`} onPress={() => setDetailsOpen(v => !v)} style={{ minHeight: 48, justifyContent: "center" }}><Text style={s.link}>{detailsOpen ? "Hide details" : "View details"}</Text></Touchable>
        {detailsOpen && <BookingReviewBody review={review} fitNote={fitNote} />}
      </>)}
      {review && review.status === "failed" && <Inline>{review.failure_reason ?? BOOKING_COPY.failed}</Inline>}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  card: {
    width: "100%", maxWidth: 560, alignSelf: "center", marginVertical: space.md, padding: space.lg, gap: space.md,
    borderRadius: 16, backgroundColor: t.surface,
  },
  option: { paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: t.border },
  headline: { ...type.heading, color: t.text },
  body: { gap: space.md },
  badge: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: t.blueSoft, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { ...type.micro, color: t.blue },
  section: { gap: 6 },
  sectionLabel: { ...type.micro, color: t.dim, textTransform: "uppercase" },
  moneyRow: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  moneyLabel: { ...type.body, color: t.muted },
  moneyValue: { ...type.bodyMed, color: t.text, fontVariant: ["tabular-nums"] },
  moneyStrong: { ...type.heading, color: t.text },
  small: { ...type.small, color: t.muted },
  fit: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: radius.md, padding: space.sm },
  fitText: { ...type.bodyMed },
  term: { gap: 2, paddingVertical: 4, borderTopWidth: 1, borderTopColor: t.border },
  termLabel: { ...type.smallMed, color: t.text },
  quote: { ...type.small, color: t.text, fontStyle: "italic" },
  notStated: { ...type.small, color: t.amber },
  sources: { gap: 4 },
  link: { ...type.small, color: t.blue, textDecorationLine: "underline" },
  sent: { flexDirection: "row", alignItems: "flex-start", gap: 8, backgroundColor: t.violetSoft, borderRadius: radius.md, padding: space.sm },
  sentTitle: { ...type.bodyMed, color: t.text },
}));
