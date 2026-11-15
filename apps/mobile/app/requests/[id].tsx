import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { ApiClientError } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, money, sgTime as sgDate } from "@/lib/format";
import {
  Avatar, Button, Card, ErrorNotice, Loading, Pill, Screen, SectionLabel, Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { Lottie } from "@/components/lottie";
import { bookedAnimation, queuedAnimation } from "@/animations";

type Vote = { user_id: string; vote: string; window_prefs?: number[]; display_name: string; avatar_url?: string | null };
type Quote = {
  venue_total_cents: number; platform_fee_cents: number;
  total_cents: number; per_head_cents: number; expires_at: string; status: string;
} | null;

const VOTE = {
  in:    { tone: "good" as const, icon: "checkmark" as const, label: "In" },
  maybe: { tone: "warn" as const, icon: "help" as const, label: "Maybe" },
  out:   { tone: "neutral" as const, icon: "close" as const, label: "Out" },
};

export default function RequestScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.getRequest(id!), [id]);
  const pending = useApi(() => api.pendingVoters(id!), [id]);
  const [nudged, setNudged] = useState<Set<string>>(new Set());
  const me = useApi(() => api.me(), []);
  const members = useApi(() => data ? api.listMembers(data.group_id) : Promise.resolve([]), [data?.group_id]);
  const [selectedWindow, setSelectedWindow] = useState(0);
  const [handover, setHandover] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const r = data!;
  const votes = (r.votes ?? []) as Vote[];
  const quote = r.quote as Quote;
  const canVote = ["draft", "voting", "queued", "info_needed"].includes(r.status);
  const canSubmit = ["draft", "voting"].includes(r.status);
  /** Repeating is the most common thing a group does, so offer it where it ended. */
  const canRebook = ["booked", "declined", "expired", "cancelled", "self_serve"]
    .includes(r.status);
  /** The statuses that get a mark of their own, and so do not need a pill too. */
  const hasMoment = ["booked", "queued", "under_review"].includes(r.status);
  const pct = Math.min(100, Math.round(
    (r.headcount_confirmed / Math.max(1, r.headcount_requested)) * 100,
  ));

  async function cast(vote: "in" | "out" | "maybe") {
    try {
      // Send the version on screen so a vote on a superseded plan is refused,
      // and the member's saved times, which a vote would otherwise replace.
      const mine = votes.find((v) => v.user_id === me.data?.id);
      await api.vote(id!, vote, mine?.window_prefs ?? [], r.version);
      await reload();
    } catch (e) {
      // The plan changed under the voter: show the new one before they vote again.
      if (e instanceof ApiClientError && e.code === "stale_plan_version") await reload();
      Alert.alert("Couldn't save your vote", e instanceof Error ? e.message : "Try again");
    }
  }

  const canDecide = (r.organiser_id ?? r.created_by) === me.data?.id;
  const waitingOnOthers = (pending.data ?? []).filter((p) => p.user_id !== me.data?.id);

  async function decide() {
    Alert.alert(
      "Finalise this plan?",
      "Only people who explicitly voted yes count as attendees. This confirms your selected time.",
      [
        { text: "Not yet", style: "cancel" },
        {
          text: "Finalise", onPress: async () => {
            try {
              await api.decideRequest(id!, selectedWindow);
              await reload();
              await pending.reload();
            } catch (e) {
              Alert.alert("Not this one", e instanceof Error ? e.message : "Try again");
            }
          },
        },
      ],
    );
  }

  async function nudge(userId: string) {
    setNudged((s) => new Set(s).add(userId));
    try {
      await api.nudge(id!, userId);
      await pending.reload();
    } catch {
      setNudged((s) => { const n = new Set(s); n.delete(userId); return n; });
    }
  }

  async function rebook() {
    try {
      const res = await api.rebook(id!);
      router.replace(`/requests/${res.request.id}`);
    } catch (e) {
      Alert.alert("Couldn't set that up", e instanceof Error ? e.message : "Try again");
    }
  }

  async function acceptQuote() {
    try {
      await api.acceptQuote(id!);
      await reload();
      // Accepting and paying are one motion; making them two screens apart is
      // where a group loses the thread.
      router.push({ pathname: "/requests/pay", params: { id: id! } });
    } catch (e) {
      Alert.alert("Couldn't accept", e instanceof Error ? e.message : "Try again");
    }
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
        }
      >
        {/* Two states get a mark of their own: the one the group has been
            waiting on, and the one that means it actually happened. */}
        {r.status === "booked" && (
          <View style={styles.moment}>
            <Lottie source={bookedAnimation} size={104} playKey={r.id} />
            <Text style={styles.momentTitle}>Booked</Text>
            <Text style={styles.momentBody}>
              It&apos;s done. The details and the receipt are in the group.
            </Text>
          </View>
        )}

        {["queued", "under_review"].includes(r.status) && (
          <View style={styles.moment}>
            <Lottie source={queuedAnimation} size={84} loop />
            <Text style={styles.momentTitle}>
              {r.status === "queued" ? "In the queue" : "Being looked at"}
            </Text>
            <Text style={styles.momentBody}>
              A person is working through these. You&apos;ll get a price or an honest no.
            </Text>
          </View>
        )}

        <View style={styles.head}>
          {!hasMoment && (
            <Pill label={REQUEST_STATUS_COPY[r.status] ?? r.status} tone="brand" />
          )}
          <Text style={styles.title}>{r.title}</Text>
          <Text style={styles.sub}>{r.activity_type}</Text>
        </View>

        {r.decline_reason ? (
          <Card tone="red" style={{ gap: 6 }}>
            <Text style={styles.declineLabel}>Why we couldn&apos;t do this one</Text>
            <Text style={styles.decline}>{r.decline_reason}</Text>
          </Card>
        ) : null}

        {quote && ["quoted", "accepted", "booked"].includes(r.status) ? (
          <LinearGradient
            colors={[t.brandSoft, "rgba(201,24,74,0.06)"]}
            style={styles.quote}
          >
            <SectionLabel>The price</SectionLabel>
            <View style={styles.perHeadRow}>
              <Text style={styles.perHead}>{money(quote.per_head_cents)}</Text>
              <Text style={styles.perHeadLabel}>each</Text>
            </View>

            <View style={styles.lines}>
              <View style={styles.line}>
                <Text style={styles.lineLabel}>Venue</Text>
                <Text style={styles.lineValue}>{money(quote.venue_total_cents)}</Text>
              </View>
              <View style={styles.line}>
                <Text style={styles.lineLabel}>WIBEZ fee</Text>
                <Text style={styles.lineValue}>{money(quote.platform_fee_cents)}</Text>
              </View>
              <View style={[styles.line, styles.total]}>
                <Text style={styles.totalLabel}>Total</Text>
                <Text style={styles.totalValue}>{money(quote.total_cents)}</Text>
              </View>
            </View>

            {r.status === "accepted" && (
              <Button
                label="Pay by PayNow"
                onPress={() => router.push({ pathname: "/requests/pay", params: { id: id! } })}
                icon={<Ionicons name="qr-code-outline" size={17} color={t.onBrand} />}
              />
            )}
            {r.status === "quoted" && (
              <>
                <Text style={styles.expiry}>
                  Holds until {sgDate(quote.expires_at)}. After that the slot goes.
                </Text>
                {/* The API also allows group owners and admins; this screen does
                    not load the caller's group role, so only the organiser sees it. */}
                {canDecide ? (
                  <Button label="Accept and pay" onPress={acceptQuote} />
                ) : (
                  <Text style={styles.expiry}>The plan organiser accepts this quote for the group.</Text>
                )}
              </>
            )}
          </LinearGradient>
        ) : null}

        <Card style={{ gap: space.md }}>
          <View style={styles.cardHead}>
            <SectionLabel>Who&apos;s in</SectionLabel>
            <Text style={styles.count}>
              {r.headcount_confirmed}<Text style={styles.countOf}> / {r.headcount_requested}</Text>
            </Text>
          </View>

          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${pct}%` }]} />
          </View>

          <View style={{ gap: space.sm, marginTop: space.xs }}>
            {votes.map((v) => {
              const info = VOTE[v.vote as keyof typeof VOTE] ?? VOTE.out;
              return (
                <View key={v.user_id} style={styles.voter}>
                  <Avatar name={v.display_name} url={v.avatar_url} size={28} />
                  <Text style={styles.voterName} numberOfLines={1}>{v.display_name}</Text>
                  <Pill label={info.label} tone={info.tone} />
                </View>
              );
            })}
            {votes.length === 0 && (
              <Text style={styles.quiet}>
                {r.headcount_confirmed > 0
                  ? "Who said what isn't recorded for this one."
                  : "Nobody has said yet."}
              </Text>
            )}
          </View>

          {canVote && (
            <View style={styles.voteRow}>
              {(["in", "maybe", "out"] as const).map((v) => (
                <Touchable key={v} onPress={() => cast(v)} style={{ flex: 1 }} haptic="medium">
                  <View style={styles.voteButton}>
                    <Ionicons name={VOTE[v].icon} size={16} color={t.text} />
                    <Text style={styles.voteText}>{VOTE[v].label}</Text>
                  </View>
                </Touchable>
              ))}
            </View>
          )}
        </Card>

        {/* Who hasn't answered, made visible. A vote nobody can tell you skipped
            is free, and that is exactly why plans rot in a group chat. */}
        {waitingOnOthers.length > 0 && canVote && (
          <Card style={{ gap: space.md }}>
            <SectionLabel>Still waiting on</SectionLabel>
            {waitingOnOthers.map((p) => (
              <View key={p.user_id} style={styles.voter}>
                <Avatar name={p.display_name} url={p.avatar_url} size={28} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.voterName} numberOfLines={1}>{p.display_name}</Text>
                  {(p.nudged_at || nudged.has(p.user_id)) && (
                    <Text style={styles.nudgedMeta}>
                      {p.nudged_by_name ? `nudged by ${p.nudged_by_name}` : "nudged"}
                    </Text>
                  )}
                </View>
                {!p.nudged_at && !nudged.has(p.user_id) && (
                  <Touchable onPress={() => nudge(p.user_id)} haptic="medium">
                    <View style={styles.nudge}>
                      <Ionicons name="hand-left-outline" size={14} color={t.brand} />
                      <Text style={styles.nudgeText}>Nudge</Text>
                    </View>
                  </Touchable>
                )}
              </View>
            ))}
            {canDecide && (
              <Text style={styles.decideHint}>
                Only explicit yes votes count. You can finalise after choosing a time below.
              </Text>
            )}
          </Card>
        )}

        {r.preferred_windows.length > 0 && (
          <Card style={{ gap: space.sm }}>
            <SectionLabel>When</SectionLabel>
            {r.preferred_windows.map((w, i) => (
              <Touchable key={i} accessibilityLabel={`Choose ${sgDate(w.start)}`} selected={(canDecide ? selectedWindow : r.selected_window_index) === i} disabled={!canSubmit || !canDecide} onPress={() => setSelectedWindow(i)} style={[styles.window, (canDecide ? selectedWindow : r.selected_window_index) === i && { backgroundColor: t.blueSoft }]}>
                <Text style={styles.windowRank}>{i + 1}</Text>
                <Text style={styles.windowText}>{sgDate(w.start)} – {sgDate(w.end)}</Text>
                {canSubmit && canDecide && <Ionicons name={selectedWindow === i ? "radio-button-on" : "radio-button-off"} size={22} color={t.blue} />}
              </Touchable>
            ))}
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

          {canSubmit && canDecide && (
            <Button
              label="Finalise with yes voters"
              variant="secondary"
              onPress={decide}
              icon={<Ionicons name="flash" size={16} color={t.text} />}
            />
          )}
          {canDecide && <Button label="Transfer plan organiser" variant="secondary" disabled={actionBusy} onPress={() => setHandover(!handover)} />}
          {canDecide && handover && <Card style={{ gap: 12 }}><Text style={{ color: t.muted }}>Choose the member who will manage this plan. Group ownership stays as it is.</Text>{(members.data ?? []).filter(member => member.user_id !== me.data?.id).map(member => <Button key={member.user_id} label={member.display_name} variant="secondary" disabled={actionBusy} onPress={async () => { setActionBusy(true); try { await api.transferPlanOrganiser(id!, member.user_id); setHandover(false); await reload(); } catch (e) { Alert.alert("Could not transfer", e instanceof Error ? e.message : "Try again"); } finally { setActionBusy(false); } }} />)}</Card>}
          <Button label="Back to the group" variant="ghost"
                  onPress={() => router.push(`/groups/${r.group_id}`)} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  head: { gap: space.sm },
  moment: { alignItems: "center", gap: space.xs, paddingVertical: space.sm },
  momentTitle: { ...type.title, color: t.text, marginTop: space.xs },
  momentBody: { ...type.small, color: t.muted, textAlign: "center", lineHeight: 20,
                paddingHorizontal: space.xl },
  title: { ...type.display, color: t.text },
  sub: { ...type.small, color: t.dim, textTransform: "capitalize" },

  quote: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  perHeadRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  perHead: { fontSize: 40, fontWeight: "800", color: t.text, letterSpacing: -1.2 },
  perHeadLabel: { ...type.small, color: t.muted },
  lines: { gap: 7 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  lineLabel: { ...type.small, color: t.muted },
  lineValue: { ...type.small, color: t.text },
  total: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
           paddingTop: 8, marginTop: 2 },
  totalLabel: { ...type.bodyMed, color: t.text },
  totalValue: { ...type.bodyMed, color: t.text },
  expiry: { ...type.micro, color: t.dim, lineHeight: 16 },

  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  count: { ...type.title, color: t.text },
  countOf: { ...type.small, color: t.dim, fontWeight: "400" },
  barTrack: { height: 6, borderRadius: 999, backgroundColor: t.surfaceAlt, overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: t.brand, borderRadius: 999 },

  voter: { flexDirection: "row", alignItems: "center", gap: space.md },
  voterName: { ...type.small, color: t.text, flex: 1 },
  quiet: { ...type.small, color: t.dim },
  nudgedMeta: { ...type.micro, color: t.dim, marginTop: 2, letterSpacing: 0 },
  nudge: {
    flexDirection: "row", alignItems: "center", gap: 5,
    backgroundColor: t.brandSoft, borderRadius: radius.pill,
    paddingHorizontal: 10, paddingVertical: 5,
  },
  nudgeText: { ...type.micro, color: t.brandText },
  decideHint: { ...type.micro, color: t.dim, letterSpacing: 0, lineHeight: 16 },

  voteRow: { flexDirection: "row", gap: space.sm, marginTop: space.xs },
  voteButton: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    paddingVertical: 11, borderRadius: radius.md, backgroundColor: t.surfaceAlt,
  },
  voteText: { ...type.smallMed, color: t.text },

  window: { flexDirection: "row", alignItems: "center", gap: space.md },
  windowRank: { ...type.micro, color: t.brandText, width: 14 },
  windowText: { ...type.small, color: t.text },

  declineLabel: { ...type.micro, color: t.red },
  decline: { ...type.small, color: t.text, lineHeight: 20 },
}));
