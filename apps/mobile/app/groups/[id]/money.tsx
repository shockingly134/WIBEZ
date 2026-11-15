import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { SettlementConversion } from "@/components/settlement-conversion";
import { money, relative } from "@/lib/format";
import {
  Avatar, Button, Card, Empty, ErrorNotice, ListSkeleton, Screen,
  SectionLabel, Touchable,
} from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

/**
 * The money in a group.
 *
 * Led by one number — what you personally are up or down — because that is the
 * only figure anyone opens this screen to find. Everything else is the working.
 *
 * Note who appears: everyone with a ledger row, including people who have left
 * the group. A debt does not end when somebody leaves, and hiding them would be
 * the one way to make the column stop summing to zero.
 */
export default function MoneyScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const sheet = useApi(() => api.money.balances(id!), [id]);
  const expenses = useApi(() => api.money.expenses(id!), [id]);
  const settlements = useApi(() => api.money.settlements(id!), [id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const act = async (work: () => Promise<unknown>) => { if (saving) return; setSaving(true); setActionError(null); try { await work(); await Promise.all([sheet.reload(), settlements.reload()]); } catch (e) { setActionError(e instanceof Error ? e.message : "Could not update payment"); } finally { setSaving(false); } };
  const me = useApi(() => api.me(), []);

  if (sheet.loading && !sheet.data) return <Screen><ListSkeleton rows={4} /></Screen>;
  if (sheet.error) {
    return <Screen><ErrorNotice message={sheet.error} onRetry={sheet.reload} /></Screen>;
  }

  const d = sheet.data!;
  const myId = me.data?.id;
  const owed = d.you > 0;
  const square = d.you === 0;

  /** Only what *you* owe or are owed — the rest of the group's debts are theirs. */
  const yours = d.transfers.filter((x) => x.from_user_id === myId || x.to_user_id === myId);
  const others = d.transfers.filter((x) => x.from_user_id !== myId && x.to_user_id !== myId);
  const nameOf = (userId: string) =>
    d.balances.find((b) => b.user_id === userId)?.display_name ?? "Someone";

  const pending = (settlements.data ?? []).filter(
    (s) => s.status === "claimed" && s.to_user_id === myId,
  );

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        {actionError && <ErrorNotice message={actionError} />}
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>
            {square ? "You're all square" : owed ? "You're owed" : "You owe"}
          </Text>
          {!square && (
            <Text style={[styles.heroAmount, { color: owed ? t.green : t.red }]}>
              {money(Math.abs(d.you))}
            </Text>
          )}
        </View>

        <Button label="Add an expense"
                onPress={() => router.push(`/wallet/compose?group_id=${id}`)} />

        {/* Claims do not move the balance until the recipient confirms receipt. */}
        {pending.length > 0 && (
          <>
            <SectionLabel>Waiting on you</SectionLabel>
            {pending.map((s) => (
              <Card key={s.id} tone="amber" style={styles.claim}>
                <Text style={styles.claimText}>
                  {nameOf(s.from_user_id)} says they sent you {money(s.amount_cents)}
                </Text>
                {s.foreign_payment && <>
                  <SettlementConversion payment={s.foreign_payment} sgdCents={s.amount_cents} />
                  <Text style={styles.claimText}>Confirm only if you received this currency and amount.</Text>
                </>}
                <View style={styles.claimRow}>
                  <Button label="Received" disabled={saving} onPress={() => void act(() => api.money.confirmSettlement(s.id))} />
                  <Button label="Not received" variant="secondary" disabled={saving} onPress={() => void act(() => api.money.disputeSettlement(s.id))} />
                </View>
              </Card>
            ))}
          </>
        )}

        {(settlements.data ?? []).filter(s => s.from_user_id === myId && s.status === "claimed").map(s => <Card key={s.id} style={styles.claim}><Text style={styles.claimText}>{money(s.amount_cents)} sent to {nameOf(s.to_user_id)}</Text><Text style={styles.rowSub}>Awaiting confirmation · {s.reference}</Text><Text style={styles.rowSub}>Already recorded. Do not send this amount again.</Text></Card>)}
        {yours.length > 0 && (
          <>
            <SectionLabel>{d.simplified ? "Settle up (simplified)" : "Settle up"}</SectionLabel>
            {yours.map((x) => {
              const iPay = x.from_user_id === myId;
              const them = iPay ? x.to_user_id : x.from_user_id;
              return (
                <Touchable
                  key={`${x.from_user_id}-${x.to_user_id}`}
                  onPress={() => iPay && router.push({
                    pathname: "/settle/[groupId]/[userId]",
                    params: { groupId: id!, userId: them, amount: x.amount_cents },
                  })}
                >
                  <Card style={styles.row}>
                    <Avatar name={nameOf(them)} size={38} />
                    <View style={styles.rowText}>
                      <Text style={styles.rowName}>{nameOf(them)}</Text>
                      <Text style={styles.rowSub}>
                        {iPay ? "You owe them" : "They owe you"}
                      </Text>
                    </View>
                    <Text style={[styles.rowAmount, { color: iPay ? t.red : t.green }]}>
                      {money(x.amount_cents)}
                    </Text>
                    {iPay && <Ionicons name="chevron-forward" size={18} color={t.muted} />}
                  </Card>
                </Touchable>
              );
            })}
          </>
        )}

        {others.length > 0 && (
          <>
            <SectionLabel>Between everyone else</SectionLabel>
            {others.map((x) => (
              <Card key={`${x.from_user_id}-${x.to_user_id}`} style={styles.quietRow}>
                <Text style={styles.quietText}>
                  {nameOf(x.from_user_id)} owes {nameOf(x.to_user_id)} {money(x.amount_cents)}
                </Text>
              </Card>
            ))}
          </>
        )}

        <SectionLabel>Expenses</SectionLabel>
        {(expenses.data ?? []).length === 0 ? (
          <Empty emoji="🧾" title="Nothing yet"
                 body="Add what somebody paid for and we'll work out who owes what." />
        ) : (
          (expenses.data ?? []).map((e) => (
            <Touchable key={e.id} onPress={() => router.push(`/expenses/${e.id}`)}>
              <Card style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.rowName}>{e.description}</Text>
                  <Text style={styles.rowSub}>
                    {e.collected_by === "wibez"
                      ? "Collected by WIBEZ · see payment status"
                      : `${e.paid_by_name ?? "Someone"} paid · ${e.participant_count} people`}
                    {" · "}{relative(e.spent_at)}
                  </Text>
                </View>
                <View style={styles.rowRight}>
                  <Text style={styles.rowAmount}>{money(e.total_cents)}</Text>
                  {e.your_share_cents != null && (
                    <Text style={styles.yourShare}>{money(e.your_share_cents)} you</Text>
                  )}
                </View>
              </Card>
            </Touchable>
          ))
        )}

        {d.balances.some((b) => b.has_left) && (
          <Text style={styles.footnote}>
            Someone who has left the group still shows here — leaving doesn&apos;t
            clear what they owe, or what they&apos;re owed.
          </Text>
        )}
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content:     { padding: space.lg, gap: space.sm, paddingBottom: space.xxl },
  hero:        { alignItems: "center", paddingVertical: space.xl, gap: space.xs },
  heroLabel:   { ...type.body, color: t.muted },
  heroAmount:  { ...type.display },
  claim:       { gap: space.sm },
  claimText:   { ...type.bodyMed, color: t.text },
  claimRow:    { flexDirection: "row", gap: space.sm },
  row:         { flexDirection: "row", alignItems: "center", gap: space.sm },
  rowText:     { flex: 1, gap: 2 },
  rowRight:    { alignItems: "flex-end", gap: 2 },
  rowName:     { ...type.bodyMed, color: t.text },
  rowSub:      { ...type.small, color: t.muted },
  rowAmount:   { ...type.bodyMed, color: t.text },
  yourShare:   { ...type.micro, color: t.muted },
  quietRow:    { paddingVertical: space.sm },
  quietText:   { ...type.small, color: t.muted },
  footnote:    { ...type.micro, color: t.muted, marginTop: space.md,
                 paddingHorizontal: space.xs, lineHeight: 16 },
}));
