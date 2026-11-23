import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BookingReview, ChooseSuggestion, Suggestion, SuggestionSet } from "@wibez/core";
import { runBookingReview } from "@/ai/booking-review";
import { deviceModelStatus } from "@/ai/device-model";
import { generate, initHybrid } from "@/ai/firebase-ai";
import { BOOKING_COPY } from "@/lib/booking-review";
import { money } from "@/lib/format";
import { api } from "@/lib/session";
import { BookingReviewBody, useMyFitNote } from "./booking-review-view";
import { useReducedMotion } from "@/lib/motion";
import { MAX_HEADCOUNT, MIN_HEADCOUNT, stepHeadcount } from "@/lib/plan-composer";
import {
  SUGGESTION_COPY, askedDates, chooseBody, copyFor, initialChooseDraft, suggestionErrorText, validateChoose, type ChooseDraft,
} from "@/lib/plan-suggestions";
import { StepWhen } from "./plan-composer-steps";
import { webKeys } from "./plan-composer-common";
import { Inline } from "./suggestion-parts";
import { Button, Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const NO_REG = () => () => undefined;

/**
 * "Turn into a plan", a small sheet. The API returns the headcount W was asked
 * about but not the times or the booking choice, so those two are asked for
 * here and the headcount is prefilled. Nothing is arranged with the venue; the
 * group votes on the plan as on any other.
 */
export function ChooseSheet({ set, option, onClose, onChoose, onRequestSent }: {
  set: SuggestionSet; option: Suggestion; onClose: () => void; onChoose: (body: ChooseSuggestion) => Promise<void>;
  /** After the host's second confirm sent a booking request. */
  onRequestSent?: (requestId: string) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const [draft, setDraft] = useState<ChooseDraft>(() => initialChooseDraft(set));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Booking: "details" → W checks the terms (cloud) → "review" with a tick → "confirm" dialog → request sent.
  const [phase, setPhase] = useState<"details" | "review" | "confirm">("details");
  const [review, setReview] = useState<BookingReview | null>(null);
  const [acked, setAcked] = useState(false);
  const fitNote = useMyFitNote(review ? set.group_id : null, review?.money?.per_head_cents ?? null);
  const asked = askedDates(set.candidate_dates);

  async function submit() {
    const problem = validateChoose(draft);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      if (draft.needsBooking) {
        // Booking needs the terms first: the cloud model reads the venue's own pages.
        const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
        const online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
        const result = await runBookingReview(api.suggestions, { setId: set.id, suggestionId: option.id, headcount: draft.headcount },
          { generate, config, online, device });
        setReview(result);
        setAcked(false);
        setPhase("review");
        setBusy(false);
        return;
      }
      await onChoose(chooseBody(option.id, draft));
    } catch (e) {
      setError(`${SUGGESTION_COPY.chooseFailed} ${suggestionErrorText(e)}`);
      setBusy(false);
    }
  }

  async function sendBooking() {
    if (!review) return;
    setBusy(true);
    setError(null);
    try {
      const body = chooseBody(option.id, draft);
      const result = await api.suggestions.confirmBookingReview(review.id, {
        acknowledged_total_cents: review.money?.group_total_cents ?? null, windows: body.windows, headcount: body.headcount,
      });
      onRequestSent?.(result.request.id);
    } catch (e) {
      setError(`${SUGGESTION_COPY.chooseFailed} ${suggestionErrorText(e)}`);
      setBusy(false);
      setPhase("review");
    }
  }

  if (phase !== "details" && review) {
    const total = review.money?.group_total_cents ?? null;
    const cancellation = review.terms.find((x) => x.key === "cancellation");
    const ackText = total !== null ? BOOKING_COPY.ack(money(total), draft.headcount) : BOOKING_COPY.ackNoTotal(draft.headcount);
    return (
      <Modal visible transparent animationType={reduced ? "none" : "slide"} onRequestClose={() => { if (!busy) onClose(); }}>
        <View style={s.backdrop}>
          <View accessibilityViewIsModal style={[s.wrap, s.sheet]}>
            <ScrollView contentContainerStyle={s.content}>
              <Text accessibilityRole="header" style={s.title}>{`${BOOKING_COPY.title}: ${review.venue_name}`}</Text>
              {review.status === "ready" ? <BookingReviewBody review={review} fitNote={fitNote} />
                : <Inline>{review.failure_reason ?? BOOKING_COPY.failed}</Inline>}
              {review.status === "ready" && (
                <Touchable accessibilityRole="checkbox" checked={acked} selected={acked} haptic="light" accessibilityLabel={ackText}
                  onPress={() => setAcked((a) => !a)} style={[s.choice, acked && s.choiceOn]}>
                  <Ionicons name={acked ? "checkbox" : "square-outline"} size={22} color={acked ? t.violet : t.muted} />
                  <Text style={[s.choiceBody, s.choiceTitle]}>{ackText}</Text>
                </Touchable>
              )}
              {error && <Inline>{error}</Inline>}
            </ScrollView>
            <View style={s.actions}>
              {review.status === "ready" && (
                <Button label={BOOKING_COPY.confirmSend} disabled={!acked || busy} onPress={() => setPhase("confirm")} />
              )}
              <Button label={BOOKING_COPY.confirmBack} variant="ghost" disabled={busy} onPress={() => { setPhase("details"); setReview(null); }} />
            </View>
          </View>
        </View>
        {phase === "confirm" && (
          <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) setPhase("review"); }}>
            <View style={[s.backdrop, { justifyContent: "center", padding: space.lg }]}>
              <View accessibilityViewIsModal accessibilityRole="alert" style={s.dialog}>
                <Text accessibilityRole="header" style={s.title}>{BOOKING_COPY.confirmTitle}</Text>
                <Text style={s.choiceTitle}>{total !== null ? `${BOOKING_COPY.groupTotal}: ${money(total)} for ${draft.headcount}` : BOOKING_COPY.priceNotListed}</Text>
                {review.money?.deposit_cents != null && <Text style={s.line}>{`${BOOKING_COPY.deposit}: ${money(review.money.deposit_cents)}`}</Text>}
                <Text style={s.line}>{cancellation?.quote ? `Cancellation: "${cancellation.quote}"` : `Cancellation: ${BOOKING_COPY.notStated}`}</Text>
                {review.reactions.down > 0 && <Inline tone="info">{BOOKING_COPY.objections(review.reactions.down)}</Inline>}
                <Text style={s.line}>{BOOKING_COPY.requestSentLine}</Text>
                <Button label={busy ? SUGGESTION_COPY.choosing : BOOKING_COPY.confirmSend} disabled={busy} onPress={() => void sendBooking()} />
                <Button label={BOOKING_COPY.confirmBack} variant="ghost" disabled={busy} onPress={() => setPhase("review")} />
              </View>
            </View>
          </Modal>
        )}
      </Modal>
    );
  }

  const booking = [
    { needs: true, title: SUGGESTION_COPY.chooseBookingYes, line: SUGGESTION_COPY.chooseBookingYesLine },
    { needs: false, title: SUGGESTION_COPY.chooseBookingNo, line: SUGGESTION_COPY.chooseBookingNoLine },
  ];

  return (
    <Modal visible transparent animationType={reduced ? "none" : "slide"} onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.backdrop}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.wrap}>
          <View accessibilityViewIsModal style={s.sheet}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
              <Text accessibilityRole="header" style={s.title}>{SUGGESTION_COPY.chooseTitle}</Text>
              <Text style={s.forOption}>{copyFor.chooseFor(option.title)}</Text>
              <Text style={s.line}>{SUGGESTION_COPY.chooseBody}</Text>
              {asked !== "" && <Text style={s.line}>{`${SUGGESTION_COPY.chooseAsked} ${asked}`}</Text>}

              <StepWhen selected={draft.selected} issue={null} reg={NO_REG}
                onChange={(selected) => { setDraft((d) => ({ ...d, selected })); setError(null); }} />

              <View>
                <Text style={s.label}>{SUGGESTION_COPY.chooseHeadcount}</Text>
                <View style={s.stepper}>
                  <Touchable accessibilityLabel="Fewer people" disabled={draft.headcount <= MIN_HEADCOUNT} haptic="light"
                    onPress={() => setDraft((d) => ({ ...d, headcount: stepHeadcount(d.headcount, -1) }))} style={s.stepperBtn}>
                    <Ionicons name="remove" size={24} color={t.text} />
                  </Touchable>
                  <Text accessibilityLiveRegion="polite" accessibilityLabel={copyFor.headcountText(draft.headcount)} style={s.count}>
                    {draft.headcount}
                  </Text>
                  <Touchable accessibilityLabel="More people" disabled={draft.headcount >= MAX_HEADCOUNT} haptic="light"
                    onPress={() => setDraft((d) => ({ ...d, headcount: stepHeadcount(d.headcount, 1) }))} style={s.stepperBtn}>
                    <Ionicons name="add" size={24} color={t.text} />
                  </Touchable>
                </View>
              </View>

              <View>
                <Text style={s.label}>{SUGGESTION_COPY.chooseBookingLabel}</Text>
                <View accessibilityRole="radiogroup" accessibilityLabel={SUGGESTION_COPY.chooseBookingLabel} style={s.list} {...webKeys(true)}>
                  {booking.map((o, i) => {
                    const on = draft.needsBooking === o.needs;
                    return (
                      <Touchable key={o.title} accessibilityRole="radio" checked={on} selected={on} haptic="light"
                        accessibilityLabel={`${o.title}. ${o.line}`}
                        {...(Platform.OS === "web" ? { focusable: (draft.needsBooking ? 0 : 1) === i } : {})}
                        onPress={() => setDraft((d) => ({ ...d, needsBooking: o.needs }))} style={[s.choice, on && s.choiceOn]}>
                        <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? t.violet : t.muted} />
                        <View style={s.choiceBody}>
                          <Text style={s.choiceTitle}>{o.title}</Text>
                          <Text style={s.choiceLine}>{o.line}</Text>
                        </View>
                      </Touchable>
                    );
                  })}
                </View>
              </View>

              {error && <Inline>{error}</Inline>}
            </ScrollView>

            <View style={s.actions}>
              <Button label={busy ? (draft.needsBooking ? BOOKING_COPY.checking : SUGGESTION_COPY.choosing) : draft.needsBooking ? BOOKING_COPY.checkTerms : SUGGESTION_COPY.chooseCreate}
                disabled={busy} onPress={() => void submit()} />
              <Button label={SUGGESTION_COPY.chooseCancel} variant="ghost" disabled={busy} onPress={onClose} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((t) => ({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.6)", justifyContent: "flex-end" },
  wrap: { width: "100%", maxWidth: 560, alignSelf: "center", maxHeight: "92%" },
  sheet: { backgroundColor: t.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, maxHeight: "100%", paddingBottom: space.md },
  content: { padding: space.lg, gap: space.lg },
  title: { ...type.title, color: t.text },
  forOption: { ...type.bodyMed, color: t.blue },
  line: { ...type.small, color: t.muted },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  stepper: { flexDirection: "row", alignItems: "center", gap: space.lg },
  stepperBtn: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt },
  count: { ...type.display, color: t.text, minWidth: 64, textAlign: "center", fontVariant: ["tabular-nums"] },
  list: { gap: space.sm },
  choice: { flexDirection: "row", alignItems: "flex-start", gap: space.md, borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, padding: space.md, minHeight: 64 },
  choiceOn: { borderColor: t.violet, backgroundColor: t.violetSoft },
  choiceBody: { flex: 1, gap: 2 },
  choiceTitle: { ...type.bodyMed, color: t.text },
  choiceLine: { ...type.small, color: t.muted },
  actions: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.xs },
  dialog: { width: "100%", maxWidth: 460, alignSelf: "center", backgroundColor: t.bg, borderRadius: radius.xl, padding: space.lg, gap: space.md },
}));
