import { Linking, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { money, sgTime as sgDate } from "@/lib/format";
import { displayVotes, optionCounts, windowLabel, type Me } from "@/lib/plan-card";
import { usePlanCards } from "@/lib/use-plan-cards";
import {
  REBOOKABLE_STATUSES, attendanceGroups, attendanceSections, hasActions, nextStep,
  planActions, planTimeline, popularWindow, type GroupRole, type PlanActionKind,
} from "@/lib/plan-page";
import {
  Avatar, Button, Card, ErrorNotice, Loading, Screen, SectionLabel, Skeleton, Touchable,
} from "@/components/ui";
import { PlanCard } from "@/components/plan-card";
import { QuoteWorkflowPanel } from "@/components/quote-workflow-panel";
import { PlanConversationPanel } from "@/components/plan-conversation";
import { PlanTimeline } from "@/components/plan-timeline";
import { PlanActionBar } from "@/components/plan-action-bar";
import { PlanPayment } from "@/components/paynow-panel";
import { CancelBookingRequest, ProposalCard, RefundsCard } from "@/components/plan-money";
import { cancelConfirm } from "@/lib/plan-money";
import { ContactConsentCard } from "@/components/contact-consent-card";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { activityLabel } from "@/lib/plan-activities";

type Quote = {
  id: string; headcount?: number; line_items?: { label: string; qty: number; unit_cents: number }[];
  booking_snapshot?: { venue_name: string; activity_type: string; headcount: number; chosen_window: { start: string; end: string } } | null;
  terms?: { kind: string; quote: string; source_url: string }[];
  venue_total_cents: number; platform_fee_cents: number;
  total_cents: number; per_head_cents: number; expires_at: string; status: string;
  deposit_cents?: number; deposit_per_head_cents?: number;
} | null;

const tabular = { fontVariant: ["tabular-nums" as const] };
const reason = (e: unknown) => (e instanceof Error ? e.message : "Try again.");

export default function RequestScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.getRequest(id!), [id]);
  const pending = useApi(() => api.pendingVoters(id!), [id]);
  const me = useApi(() => api.me(), []);
  const reviewSettings = useApi(() => api.planReviewSettings(), []);
  const members = useApi(() => data ? api.listMembers(data.group_id) : Promise.resolve([]), [data?.group_id]);
  const group = useApi(() => data ? api.getGroup(data.group_id) : Promise.resolve(null), [data?.group_id]);
  const meCard: Me | null = useMemo(() => me.data
    ? { id: me.data.id, display_name: me.data.display_name, avatar_url: me.data.avatar_url ?? null }
    : null, [me.data]);
  const cards = usePlanCards(data?.group_id, meCard);
  const refreshCards = cards.refresh;
  const entry = id ? cards.state.plans[id] : undefined;

  const reviewScroll = useRef<ScrollView>(null);
  /** Bumped by pull to refresh and plan actions, so the private conversation reloads with the plan. */
  const [talkKey, setTalkKey] = useState(0);
  const [nudged, setNudged] = useState<Set<string>>(new Set());
  const [nudgeError, setNudgeError] = useState<string | null>(null);
  const [chosenWindow, setChosenWindow] = useState<number | null>(null);
  const [busy, setBusy] = useState<PlanActionKind | null>(null);
  const [barError, setBarError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [rebookError, setRebookError] = useState<string | null>(null);
  const [reviewHeadcount, setReviewHeadcount] = useState("");
  const [bookingNote, setBookingNote] = useState("");
  const [reviewVenue, setReviewVenue] = useState("");
  const [reviewPrompt, setReviewPrompt] = useState(false);
  const [skipHeadcountPrompt, setSkipHeadcountPrompt] = useState(false);
  useEffect(() => {
    if (data) { setReviewHeadcount(String(data.headcount_requested)); setBookingNote(data.notes ?? ""); setReviewVenue(data.venue_preference ?? ""); }
    setReviewPrompt(false); setSkipHeadcountPrompt(false); setChosenWindow(null);
    // Initialise per plan; polling must not overwrite an in-progress edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, data?.id]);

  useEffect(() => {
    if (reviewPrompt) requestAnimationFrame(() => reviewScroll.current?.scrollToEnd({ animated: true }));
  }, [reviewPrompt]);

  // Someone else changed the plan (a status move, a new version): fetch it again.
  const entryUpdated = entry?.server.updated_at;
  const dataUpdated = data?.updated_at;
  useEffect(() => {
    if (entryUpdated && dataUpdated && Date.parse(entryUpdated) > Date.parse(dataUpdated)) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryUpdated, dataUpdated]);

  // A claim or a confirmed payment leaves the plan row untouched, so watch the money too.
  const moneyKey = (s?: { due_cents: number; captured_cents: number; claimed_cents: number }) => s ? `${s.due_cents}:${s.captured_cents}:${s.claimed_cents}` : "";
  const entryMoney = moneyKey(entry?.server.payment_summary);
  const dataMoney = moneyKey(data?.payment_summary);
  useEffect(() => {
    if (entryMoney && dataMoney && entryMoney !== dataMoney) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryMoney]);

  const refreshAll = useCallback(async () => {
    setTalkKey((n) => n + 1);
    await Promise.all([reload(), refreshCards(), pending.reload()]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, refreshCards, pending.reload]);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const r = data!;
  const quote = r.quote as Quote;
  const windows = r.preferred_windows;
  const myId = me.data?.id;
  const isOrganiser = !!myId && (r.organiser_id ?? r.created_by) === myId;
  const role = (members.data ?? []).find((m) => m.user_id === myId)?.role as GroupRole | undefined;
  const archived = !!group.data?.archived_at;
  const others = (members.data ?? []).filter((m) => m.user_id !== myId);

  const actions = planActions({
    status: r.status, decided_at: r.decided_at, isOrganiser, role: role ?? null, archived, hasOtherMembers: others.length > 0,
  });
  const barShown = hasActions(actions);
  const canAccept = actions.primary === "accept_quote";
  const quotedStart = quote?.booking_snapshot?.chosen_window?.start;
  const planWindow = windows[r.selected_window_index ?? 0];
  const movedTo = ["accepted", "booked"].includes(r.status) && quotedStart && planWindow
    && Date.parse(planWindow.start) !== Date.parse(quotedStart) ? planWindow : null;

  const timeline = planTimeline(r);
  // Once the quote is covered, only an agreed extra cost is left, and it has no deadline.
  const extraOnly = !!quote && (r.payment_summary?.captured_cents ?? 0) >= quote.total_cents;
  const sentence = nextStep({ ...r, pay_by: quote?.status === "accepted" && !extraOnly ? quote.expires_at : null }, {
    isOrganiser, canAccept, organiserName: entry?.server.organiser_name
      ?? (members.data ?? []).find((m) => m.user_id === (r.organiser_id ?? r.created_by))?.display_name ?? null,
  });

  const votes = entry && meCard ? displayVotes(entry, meCard) : [];
  const votable = !archived && ["draft", "voting", "queued", "info_needed"].includes(r.status);
  const sections = attendanceSections(
    attendanceGroups(votes, members.data ? members.data : null), { open: votable },
  );
  const counts = optionCounts(votes, windows.length);
  const finalWindow = Math.min(chosenWindow ?? popularWindow(counts), Math.max(0, windows.length - 1));
  const picksFinalTime = isOrganiser && !archived && (r.status === "voting" || (!r.decided_at && ["queued", "under_review", "info_needed", "held"].includes(r.status)));
  const canRebook = REBOOKABLE_STATUSES.has(r.status) && !archived;

  async function run(kind: PlanActionKind, work: () => Promise<void>, failed: string, onError = setBarError) {
    if (busy) return;
    setBusy(kind);
    setBarError(null);
    setTransferError(null);
    try { await work(); } catch (e) { onError(`${failed} ${reason(e)}`); } finally { setBusy(null); }
  }

  function onAction(kind: PlanActionKind) {
    if (kind === "review") { void run("review", async () => { await api.reviewRequest(id!); await refreshAll(); }, "Couldn't open Review."); return; }
    if (kind === "transfer_organiser") { setBarError(null); setTransferError(null); setTransferOpen(true); return; }
    if (kind === "finalise") {
      if (r.needs_booking && !reviewVenue.trim()) { setBarError("Enter the exact venue and location before confirming."); return; }
      const headcount = Number(reviewHeadcount);
      if (!/^[1-9]\d*$/.test(reviewHeadcount) || !Number.isSafeInteger(headcount) || headcount > 2_147_483_647) {
        setBarError("Enter the exact number of people, as a whole number of at least one."); return;
      }
      if (!windows[finalWindow]) { setBarError("Choose a time for this plan."); return; }
      const yesCount = votes.filter(v => v.vote === "in" && v.current_member !== false).length;
      if (headcount !== yesCount && !reviewSettings.data?.skip_headcount_confirmation) {
        setReviewPrompt(true); return;
      }
      void confirmReview();
    } else if (kind === "cancel") {
      confirmAction(
        cancelConfirm(r).title, cancelConfirm(r).message,
        () => run("cancel", async () => { await api.cancelRequest(id!); await refreshAll(); }, "Couldn't cancel."),
        "Cancel plan", { dismissLabel: "Keep plan" },
      );
    } else {
      void run("accept_quote", async () => {
        await api.acceptQuote(id!);
        await reload();
        // Accepting and paying are one motion; making them two screens apart is
        // where a group loses the thread.
        router.push({ pathname: "/requests/pay", params: { id: id! } });
      }, "Couldn't accept.");
    }
  }

  async function confirmReview() {
    await run("finalise", async () => {
      if (reviewPrompt && skipHeadcountPrompt) {
        await api.updatePlanReviewSettings({ skip_headcount_confirmation: true });
        await reviewSettings.reload();
      }
      await api.decideRequest(id!, { window_index: finalWindow, headcount: Number(reviewHeadcount), note: bookingNote, ...(r.needs_booking ? { venue_name: reviewVenue.trim() } : {}) });
      setReviewPrompt(false);
      await refreshAll();
    }, "Couldn't confirm the plan.");
  }

  async function nudge(userId: string) {
    setNudged((s) => new Set(s).add(userId));
    setNudgeError(null);
    try {
      await api.nudge(id!, userId);
      await pending.reload();
    } catch (e) {
      setNudged((s) => { const n = new Set(s); n.delete(userId); return n; });
      setNudgeError(`Couldn't send that nudge. ${reason(e)}`);
    }
  }

  async function rebook() {
    setRebookError(null);
    try {
      const res = await api.rebook(id!);
      router.replace(`/requests/${res.request.id}`);
    } catch (e) {
      setRebookError(`Couldn't set that up. ${reason(e)}`);
    }
  }

  return (
    <Screen>
      <ScrollView ref={reviewScroll} keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: barShown ? space.xl : space.xxl + insets.bottom }]}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={refreshAll} tintColor={t.dim} />
        }
      >
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>{r.title}</Text>
          <Text style={styles.sub}>{activityLabel(r.activity_type)}</Text>
        </View>

        <PlanTimeline timeline={timeline} next={sentence} />

        {isOrganiser && r.needs_booking && !archived && !["draft", "voting", "cancelled", "declined", "expired", "booked"].includes(r.status) && <QuoteWorkflowPanel plan={r} quoteId={quote?.id ?? null} onChanged={refreshAll} />}

        {isOrganiser && !archived && r.open_proposal && <ProposalCard planId={r.id} status={r.status} proposal={r.open_proposal} onChanged={refreshAll} />}

        {isOrganiser && !archived && ["accepted", "booked"].includes(r.status) && <ContactConsentCard key={`${myId}:${r.id}`} planId={r.id} refreshKey={talkKey} />}

        <RefundsCard refunds={r.refunds ?? []} cancellation={r.cancellation ?? null} />

        {isOrganiser && !["draft", "voting"].includes(r.status) && <PlanConversationPanel plan={r} refreshKey={talkKey} onChanged={reload} />}

        <Card style={{ gap: space.md }}>
          <SectionLabel>{votable ? "Your answer" : "Answers"}</SectionLabel>
          {entry && meCard ? (
            <PlanCard
              variant="page" entry={entry} me={meCard} memberCount={cards.state.memberCount}
              readOnlyReason={archived ? "This group is archived, so its plans are read-only." : null}
              onVote={cards.vote} onTogglePref={cards.togglePref} onDismiss={cards.dismiss}
            />
          ) : cards.error ? (
            <View style={{ gap: space.sm }}>
              <Text accessibilityRole="alert" style={styles.errorText}>Answers aren&apos;t available right now. {cards.error}</Text>
              <Button label="Try again" variant="secondary" onPress={() => void refreshCards()} />
            </View>
          ) : (
            <View style={{ gap: space.sm }}><Skeleton height={48} /><Skeleton height={48} /></View>
          )}
        </Card>

        {r.notes && !picksFinalTime && <Card style={{ gap: space.sm }}>
          <SectionLabel>Private booking note</SectionLabel>
          <Text style={styles.quiet}>Only you and the WIBEZ admin can see this.</Text>
          <Text style={{ color: t.text }}>{r.notes}</Text>
        </Card>}

        {quote && ["quoted", "accepted", "booked"].includes(r.status) ? (
          <LinearGradient
            colors={[t.brandSoft, "rgba(201,24,74,0.06)"]}
            style={styles.quote}
          >
            <SectionLabel>Admin-approved quote</SectionLabel>
            <Text style={styles.sub}>{quote.booking_snapshot?.venue_name ?? r.venue_preference} · {activityLabel(quote.booking_snapshot?.activity_type ?? r.activity_type)}</Text>
            <Text style={styles.quiet}>{quote.headcount ?? quote.booking_snapshot?.headcount ?? r.headcount_requested} people · booking number, independent of votes</Text>
            {quote.booking_snapshot?.chosen_window && <Text style={styles.quiet}>{windowLabel(quote.booking_snapshot.chosen_window)}</Text>}
            {/* An accepted alternative moves the plan after the quote was written. */}
            {movedTo && <Text style={styles.sectionHead}>Since changed to {windowLabel(movedTo)}</Text>}
            <View style={styles.perHeadRow}>
              <Text style={styles.perHead}>{money(quote.per_head_cents)}</Text>
              <Text style={styles.perHeadLabel}>each</Text>
            </View>

            <View style={styles.lines}>
              {quote.line_items?.map((item, i) => <View key={i} style={styles.line}>
                <Text style={styles.lineLabel}>{item.label} × {item.qty}</Text><Text style={styles.lineValue}>{money(item.qty * item.unit_cents)}</Text>
              </View>)}
              <View style={styles.line}>
                <Text style={styles.lineLabel}>Venue</Text>
                <Text style={styles.lineValue}>{money(quote.venue_total_cents)}</Text>
              </View>
              <View style={styles.line}>
                <Text style={styles.lineLabel}>WIBEZ fee</Text>
                <Text style={styles.lineValue}>{money(quote.platform_fee_cents)}</Text>
              </View>
              {!!quote.deposit_cents && <View style={styles.line}>
                <Text style={styles.lineLabel}>Refundable no-show deposit</Text>
                <Text style={styles.lineValue}>{money(quote.deposit_cents)}</Text>
              </View>}
              <View style={[styles.line, styles.total]}>
                <Text style={styles.totalLabel}>Total</Text>
                <Text style={styles.totalValue}>{money(quote.total_cents)}</Text>
              </View>
            </View>

            {!!quote.terms?.length && <View style={{ gap: space.sm }}><SectionLabel>Booking terms</SectionLabel>{quote.terms.map((term, i) => <Text key={i} style={styles.quiet} onPress={() => void Linking.openURL(term.source_url)} accessibilityRole="link">{term.kind.replace(/_/g, " ")}: {term.quote}</Text>)}</View>}
            {!!quote.deposit_cents && <Text style={styles.quiet}>The deposit is {money(quote.deposit_per_head_cents ?? 0)} a person, inside the total. After the plan, WIBEZ keeps it for anyone who didn&apos;t turn up and refunds the rest.</Text>}
            {(r.status === "accepted" || (r.status === "booked" && r.paid === false)) && !archived && (
              <PlanPayment planId={r.id} planStatus={r.status} quote={quote} paid={!!r.paid} dueCents={r.payment_summary?.due_cents}
                refreshKey={`${talkKey}:${entryMoney}`} onChanged={refreshAll} />
            )}
            {r.status === "quoted" && (
              <Text style={styles.expiry}>
                Quote expires {sgDate(quote.expires_at)}. Prices and availability need rechecking after expiry.
              </Text>
            )}
          </LinearGradient>
        ) : null}

        {r.status === "booked" && !archived && (isOrganiser || role === "owner" || role === "admin") && (
          <CancelBookingRequest planId={r.id} requested={!!r.cancel_requested} onChanged={refreshAll} />
        )}

        <Card style={{ gap: space.md }}>
          <SectionLabel>Who&apos;s in</SectionLabel>
          {sections.length === 0 && (
            <Text style={styles.quiet}>
              {members.data ? "Nobody has answered yet." : "Loading the group…"}
            </Text>
          )}
          {sections.map((section) => (
            <View key={section.key} style={{ gap: space.sm }}>
              <Text accessibilityRole="header" accessibilityLabel={section.label} style={styles.sectionHead}>
                {section.title} <Text style={[styles.sectionCount, tabular]}>· {section.people.length}</Text>
              </Text>
              {section.people.map((p) => {
                const wait = section.key === "none" ? (pending.data ?? []).find((x) => x.user_id === p.id) : undefined;
                const asked = !!wait?.nudged_at || nudged.has(p.id);
                const canNudge = section.key === "none" && votable && p.id !== myId && !asked;
                return (
                  <View key={p.id} style={styles.person}>
                    <Avatar name={p.display_name} url={p.avatar_url} size={28} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName} numberOfLines={1}>{p.id === myId ? `${p.display_name} (you)` : p.display_name}</Text>
                      {section.key === "none" && asked && (
                        <Text style={styles.nudgedMeta}>{wait?.nudged_by_name ? `nudged by ${wait.nudged_by_name}` : "nudged"}</Text>
                      )}
                    </View>
                    {canNudge && (
                      <Touchable accessibilityLabel={`Nudge ${p.display_name}`} onPress={() => void nudge(p.id)} haptic="medium">
                        <View style={styles.nudge}>
                          <Ionicons name="hand-left-outline" size={14} color={t.violet} />
                          <Text style={styles.nudgeText}>Nudge</Text>
                        </View>
                      </Touchable>
                    )}
                  </View>
                );
              })}
            </View>
          ))}
          {nudgeError && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.errorText}>{nudgeError}</Text>}
        </Card>

        {picksFinalTime && (
          <Card style={{ gap: space.sm }}>
            <SectionLabel>Confirm the booking details</SectionLabel>
            <Text style={styles.quiet}>Confirm every booking detail before asking for a quote. An admin checks the cloud AI draft before sharing any final price. Singapore time.</Text>
            <Text style={styles.quiet}>Activity: {activityLabel(r.activity_type)}</Text>
            {r.needs_booking && <><Text style={styles.quiet}>Exact venue and location</Text><TextInput accessibilityLabel="Confirmed venue and location" value={reviewVenue} onChangeText={setReviewVenue} maxLength={200} editable={!busy} placeholder="Venue name and branch or address" placeholderTextColor={t.muted} style={{ minHeight: 48, padding: 12, borderWidth: 1, borderColor: t.border, borderRadius: radius.md, color: t.text, backgroundColor: t.surface }} /></>}
            <View accessibilityRole="radiogroup" accessibilityLabel="Time to finalise on" style={{ gap: space.xs }}>
              {windows.map((w, i) => {
                const on = finalWindow === i;
                return (
                  <Touchable key={i} accessibilityRole="radio" checked={on} selected={on} haptic="none" surfaceFeedback
                    accessibilityLabel={windowLabel(w)} onPress={() => setChosenWindow(i)}
                    style={[styles.window, on && { backgroundColor: t.violetSoft }]}>
                    <View style={styles.windowRow}>
                      <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={22} color={on ? t.violet : t.muted} />
                      <Text style={styles.windowText}>{windowLabel(w)}</Text>
                      <Text style={[styles.windowCount, tabular]}>{counts[i]}</Text>
                    </View>
                  </Touchable>
                );
              })}
            </View>
            <Text style={styles.quiet}>Exact number of people</Text>
            <TextInput accessibilityLabel="Exact number of people" keyboardType="number-pad" value={reviewHeadcount}
              onChangeText={value => { setReviewHeadcount(value); setReviewPrompt(false); }} editable={!busy}
              style={{ minHeight: 48, padding: 12, borderWidth: 1, borderColor: t.border, borderRadius: radius.md, color: t.text, backgroundColor: t.surface }} />
            <Text style={styles.quiet}>Booking note (optional, organiser and WIBEZ admin only)</Text>
            <TextInput accessibilityLabel="Private booking note" multiline maxLength={500} value={bookingNote}
              onChangeText={setBookingNote} editable={!busy} placeholder="Anything the admin should know?" placeholderTextColor={t.muted}
              style={{ minHeight: 96, padding: 12, borderWidth: 1, borderColor: t.border, borderRadius: radius.md, color: t.text, backgroundColor: t.surface }} />
            <Text style={styles.quiet}>{bookingNote.length}/500</Text>
            {reviewPrompt && <View style={{ gap: space.sm }} accessibilityLiveRegion="polite">
              <Text style={{ color: t.text, fontWeight: "700" }}>Are you sure this is the exact number?</Text>
              <Text style={styles.quiet}>You entered {reviewHeadcount} people. This does not change anyone’s vote.</Text>
              <Touchable accessibilityRole="checkbox" checked={skipHeadcountPrompt} accessibilityLabel="Don't show this headcount warning again"
                onPress={() => setSkipHeadcountPrompt(value => !value)} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 }}>
                <Ionicons name={skipHeadcountPrompt ? "checkbox" : "square-outline"} size={24} color={t.violet} />
                <Text style={styles.quiet}>Don’t show this again</Text>
              </Touchable>
              <Button label="Yes, confirm this number" disabled={!!busy} onPress={() => void confirmReview()} />
              <Button label="No, let me change it" variant="secondary" disabled={!!busy} onPress={() => setReviewPrompt(false)} />
            </View>}
          </Card>
        )}

        <View style={{ gap: space.sm }}>
          {canRebook && (
            <Button
              label="Do it again"
              onPress={rebook}
              icon={<Ionicons name="repeat" size={17} color={t.onBrand} />}
            />
          )}
          {rebookError && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.errorText}>{rebookError}</Text>}
          <Button label="Back to the group" variant="ghost"
                  onPress={() => router.push(`/groups/${r.group_id}`)} />
        </View>
      </ScrollView>

      <PlanActionBar
        actions={actions} busy={busy} error={barError} onAction={onAction}
        transfer={{
          open: transferOpen && actions.secondary.includes("transfer_organiser"),
          candidates: others.map((m) => ({ id: m.user_id, name: m.display_name })),
          error: transferError,
          onClose: () => { setTransferOpen(false); setTransferError(null); },
          onPick: (userId) => void run("transfer_organiser", async () => {
            await api.transferPlanOrganiser(id!, userId);
            setTransferOpen(false);
            await refreshAll();
          }, "Couldn't transfer.", setTransferError),
        }}
      />
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, width: "100%", maxWidth: 640, alignSelf: "center" },
  head: { gap: space.xs },
  title: { ...type.display, color: t.text },
  sub: { ...type.small, color: t.dim, textTransform: "capitalize" },

  quote: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  perHeadRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  perHead: { fontSize: 40, fontWeight: "800", color: t.text, letterSpacing: -1.2, fontVariant: ["tabular-nums"] },
  perHeadLabel: { ...type.small, color: t.muted },
  lines: { gap: 7 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  lineLabel: { ...type.small, color: t.muted },
  lineValue: { ...type.small, color: t.text, fontVariant: ["tabular-nums"] },
  total: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
           paddingTop: 8, marginTop: 2 },
  totalLabel: { ...type.bodyMed, color: t.text },
  totalValue: { ...type.bodyMed, color: t.text, fontVariant: ["tabular-nums"] },
  expiry: { ...type.micro, color: t.dim, lineHeight: 16 },

  sectionHead: { ...type.smallMed, color: t.text },
  sectionCount: { color: t.muted, fontWeight: "400" },
  person: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 32 },
  personName: { ...type.small, color: t.text },
  quiet: { ...type.small, color: t.muted, lineHeight: 20 },
  nudgedMeta: { ...type.micro, color: t.dim, marginTop: 2, letterSpacing: 0 },
  nudge: {
    flexDirection: "row", alignItems: "center", gap: 5,
    backgroundColor: t.violetSoft, borderRadius: radius.pill,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  nudgeText: { ...type.smallMed, color: t.violet },
  errorText: { ...type.small, color: t.red, lineHeight: 20 },

  window: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 48, justifyContent: "center" },
  windowRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  windowText: { ...type.small, color: t.text, flex: 1 },
  windowCount: { ...type.smallMed, color: t.muted, minWidth: 20, textAlign: "right" },
}));
