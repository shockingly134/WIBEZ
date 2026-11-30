import { useCallback, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/session";
import { walletTotals } from "@/lib/wallet";
import { readWalletDrafts, type OfflineWalletDraft } from "@/lib/wallet-drafts";
import { useReducedMotion } from "@/lib/motion";
import { useAdaptiveLayout } from "@/lib/adaptive-layout";
import { SettlementConversion } from "@/components/settlement-conversion";
import { Lottie } from "@/components/lottie";
import { inviteAnimation } from "@/animations";
import { useApi } from "@/lib/use-api";
import { money, sgDate } from "@/lib/format";
import {
  Avatar,
  Button,
  Card,
  ErrorNotice,
  FadeIn,
  ListSkeleton,
  Screen,
  Touchable,
} from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";

type WalletGroup = {
  id: string;
  name: string;
  avatar_url: string | null;
  archived_at: string | null;
  balance: Awaited<ReturnType<typeof api.money.balances>>;
  expenses: Awaited<ReturnType<typeof api.money.expenses>>;
  settlements: Awaited<ReturnType<typeof api.money.settlements>>;
};
async function loadWallet() {
  const [me, groups] = await Promise.all([
    api.me(),
    api.listGroups(true),
  ]);
  const loaded = await Promise.allSettled(
    groups.map(async (group) => {
      const [balance, expenses, settlements] = await Promise.all([
        api.money.balances(group.id),
        api.money.expenses(group.id),
        api.money.settlements(group.id),
      ]);
      return { ...group, balance, expenses, settlements };
    }),
  );
  return {
    me,
    groups: loaded.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    ) as WalletGroup[],
    missing: loaded.filter((result) => result.status === "rejected").length,
  };
}
type Activity = {
  key: string;
  id: string;
  groupId: string;
  group: string;
  title: string;
  date: string;
  amount: number | null;
  foreign: import("@wibez/core").SettlementForeignPayment | null;
  type: "expense" | "in" | "out";
  status: string;
};
type Sheet = "settle" | "expense" | null;

export default function WalletScreen() {
  const reduced = useReducedMotion();
  const { t } = useTheme();
  const s = useStyles();
  const { columns, gutter } = useAdaptiveLayout();
  const insets = useSafeAreaInsets();
  const wallet = useApi(loadWallet);
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }).slice(0, 7);
  const spending = useApi(() => api.walletPlus.overview({ month }), [month]);
  const receipts = useApi(() => api.walletPlus.receipts(), []);
  const previousDate = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1);
  const previousMonth = `${previousDate.getFullYear()}-${String(previousDate.getMonth() + 1).padStart(2, "0")}`;
  const previousSpending = useApi(() => api.walletPlus.overview({ month: previousMonth }), [previousMonth]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineWalletDraft[]>([]);
  const draftOwner = wallet.data?.me.id;
  useFocusEffect(useCallback(() => { let active = true; setOfflineDrafts([]); if (draftOwner) void readWalletDrafts(draftOwner).then(rows => { if (active) setOfflineDrafts(rows); }).catch(() => undefined); return () => { active = false; }; }, [draftOwner]));
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState<"All" | "Expenses" | "Transfers">("All");
  const [sheet, setSheet] = useState<Sheet>(null);
  const data = wallet.data;
  const activity = useMemo<Activity[]>(() => {
    if (!data) return [];
    return data.groups
      .flatMap((group) => [
        ...group.expenses
          .filter((e) => !e.voided_at && e.your_share_cents !== null)
          .map((e) => ({
            key: `e-${e.id}`,
            id: e.id,
            groupId: group.id,
            group: group.name,
            title: e.description,
            date: e.spent_at,
            amount: e.your_share_cents,
            type: "expense" as const,
            status: "Your share",
            foreign: null,
          })),
        ...group.settlements
          .filter(
            (x) => x.from_user_id === data.me.id || x.to_user_id === data.me.id,
          )
          .map((x) => ({
            key: `s-${x.id}`,
            id: x.id,
            groupId: group.id,
            group: group.name,
            title:
              x.from_user_id === data.me.id
                ? `To ${x.to_name ?? "a group member"}`
                : `From ${x.from_name ?? "a group member"}`,
            date: x.confirmed_at ?? x.claimed_at,
            amount: x.amount_cents,
            foreign: x.foreign_payment,
            type:
              x.from_user_id === data.me.id
                ? ("out" as const)
                : ("in" as const),
            status:
              x.status === "claimed"
                ? "Pending confirmation"
                : x.status.charAt(0).toUpperCase() + x.status.slice(1),
          })),
      ])
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [data]);
  if (wallet.loading && !data)
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  if (wallet.error || !data)
    return (
      <Screen>
        <ErrorNotice
          message={wallet.error ?? "Wallet could not load"}
          onRetry={wallet.reload}
        />
      </Screen>
    );
  const { owed, owing } = walletTotals(
    data.groups.map((group) => group.balance),
  );
  const pending = activity.filter(
    (item) => item.status === "Pending confirmation",
  ).length;
  const shown = activity.filter(
    (item) =>
      filter === "All" ||
      (filter === "Expenses"
        ? item.type === "expense"
        : item.type !== "expense"),
  );
  const eligible =
    sheet === "expense"
      ? data.groups.filter((g) => !g.archived_at)
      : data.groups.filter(
          (g) =>
            g.balance.you !== 0 ||
            g.settlements.some(
              (x) =>
                x.status === "claimed" &&
                (x.from_user_id === data.me.id || x.to_user_id === data.me.id),
            ),
        );
  const display = (value: number) =>
    hidden ? "••••" : data.missing ? "Unavailable" : money(value);
  const open = (next: Sheet) => {
    setSheet(next);
  };
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[s.content, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl
            refreshing={wallet.loading}
            onRefresh={wallet.reload}
            tintColor={t.violet}
          />
        }
      >
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Wallet</Text>
          </View>
          <Touchable accessibilityLabel="Payment methods" onPress={() => router.push("/wallet/methods" as never)} style={s.close}>
            <Ionicons name="settings-outline" size={23} color={t.text} />
          </Touchable>
        </View>
        <Text style={s.greeting}>Group balances and payments</Text>
        <View style={[s.dashboard, columns === 2 && { flexDirection: "row", alignItems: "flex-start" }]}>
        <View style={[s.dashboardPane, columns === 2 && { flex: 1 }]}>
        {(pending > 0 || (spending.data?.drafts.length ?? 0) > 0 || offlineDrafts.length > 0 || receipts.data?.some(receipt => !receipt.attached_expense_id)) && <View style={{ gap: 8 }}>
          <Text style={s.sectionTitle}>Needs attention</Text>
          {activity.filter(item => item.status === "Pending confirmation").map(item => <Touchable key={item.key} style={s.pending} onPress={() => router.push(`/groups/${item.groupId}/money`)}><Ionicons name="time-outline" size={22} color={t.amber} /><View style={{ flex: 1 }}><Text style={s.rowTitle}>{item.type === "in" ? "Confirm payment received" : "Payment awaiting confirmation"}</Text><Text style={s.meta}>{item.title} · {item.group}{!hidden && item.amount !== null ? ` · ${money(item.amount)}` : ""}</Text></View><Ionicons name="chevron-forward" size={18} color={t.muted} /></Touchable>)}
          {spending.data?.drafts.map(draft => <Touchable key={draft.id} style={s.pending} onPress={() => router.push(`/wallet/compose?draft=${draft.id}` as never)}><Ionicons name="document-text-outline" size={22} color={t.amber} /><View style={{ flex: 1 }}><Text style={s.rowTitle}>Review {draft.label}</Text><Text style={s.meta}>Draft · not yet in ledger</Text></View><Ionicons name="chevron-forward" size={18} color={t.muted} /></Touchable>)}
          {receipts.data?.filter(receipt => !receipt.attached_expense_id).map(receipt => <Touchable key={receipt.id} style={s.pending} onPress={() => router.push(`/wallet/compose?receipt=${receipt.id}${receipt.group_id ? `&group_id=${receipt.group_id}` : ""}` as never)}><Ionicons name="receipt-outline" size={22} color={t.amber} /><View style={{ flex: 1 }}><Text style={s.rowTitle}>Review receipt</Text><Text style={s.meta}>{sgDate(receipt.created_at)} · {receipt.status}</Text></View><Ionicons name="chevron-forward" size={18} color={t.muted} /></Touchable>)}
          {offlineDrafts.map(draft => <Touchable key={draft.id} style={s.pending} onPress={() => router.push(`/wallet/compose?offline=${draft.id}` as never)}><Ionicons name="document-text-outline" size={22} color={t.amber} /><View style={{ flex: 1 }}><Text style={s.rowTitle}>Review {draft.label}</Text><Text style={s.meta}>Saved on this device · not yet in ledger</Text></View><Ionicons name="chevron-forward" size={18} color={t.muted} /></Touchable>)}
        </View>}
        <View style={s.rowBetween}>
          <Text style={s.sectionTitle}>Balances</Text>
          <Touchable accessibilityLabel={hidden ? "Show amounts" : "Hide amounts"} onPress={() => setHidden(!hidden)} style={s.close}>
            <Ionicons name={hidden ? "eye-off-outline" : "eye-outline"} size={21} color={t.text} />
          </Touchable>
        </View>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Touchable accessibilityLabel={`You owe ${display(owing)}. Open balances`} onPress={() => open("settle")} style={[s.balanceSummary, { flex: 1 }]}>
            <Text style={s.meta}>You owe</Text><Text style={s.balanceValue}>{display(owing)}</Text>
          </Touchable>
          <Touchable accessibilityLabel={`You are owed ${display(owed)}. Open balances`} onPress={() => open("settle")} style={[s.balanceSummary, { flex: 1 }]}>
            <Text style={s.meta}>You&apos;re owed</Text><Text style={s.balanceValue}>{display(owed)}</Text>
          </Touchable>
        </View>
        <Text style={s.disclosure}>
          Expense balances across your current groups, including archived
          groups. Payments go directly between banks; WIBEZ holds no funds.
        </Text>
        {data.missing > 0 && (
          <Card tone="amber" style={{ gap: 8 }}>
            <Text accessibilityRole="alert" style={s.body}>
              {data.missing} group{data.missing === 1 ? "" : "s"} could not
              load. Totals are hidden until all groups are available; history
              below may be incomplete.
            </Text>
            <Button
              label="Retry wallet"
              variant="secondary"
              onPress={wallet.reload}
            />
          </Card>
        )}
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}><Button label="Add expense" onPress={() => open("expense")} /></View>
          <View style={{ flex: 1 }}><Button label="Settle up" variant="secondary" onPress={() => open("settle")} /></View>
        </View>
        <Touchable style={s.spendingLink} onPress={() => router.push("/wallet/tools")}><View style={{ flex: 1 }}><Text style={s.rowTitle}>Spending</Text><Text style={s.meta}>{spending.data ? `${hidden ? "••••" : money(spending.data.personal_spent_cents)} your share this month${previousSpending.data && !hidden ? ` · ${money(previousSpending.data.personal_spent_cents)} last month` : ""}` : "Your shares, categories and monthly limits"}</Text></View><Ionicons name="chevron-forward" size={20} color={t.muted} /></Touchable>
        </View>
        <View style={[s.dashboardPane, columns === 2 && { flex: 1 }]}>
        <View style={s.rowBetween}>
          <Text style={s.sectionTitle}>Recent activity</Text>
          <Text style={s.meta}>Expenses & transfers</Text>
        </View>
        <View style={s.filters}>
          {(["All", "Expenses", "Transfers"] as const).map((item) => (
            <View key={item} style={{ flex: 1 }}>
              <Touchable
                selected={filter === item}
                accessibilityRole="tab"
                onPress={() => setFilter(item)}
                style={[s.filter, filter === item && s.filterOn]}
              >
                <Text
                  style={[s.filterText, filter === item && { color: t.onViolet }]}
                >
                  {item}
                </Text>
              </Touchable>
            </View>
          ))}
        </View>
        {shown.length === 0 ? (
          <View style={s.empty}>
            <Lottie source={inviteAnimation} size={86} />
            <Text style={s.sectionTitle}>No transactions yet</Text>
            <Text style={s.body}>
              Shared expenses and payments appear here.
            </Text>
            <Button
              label="Add your first expense"
              variant="secondary"
              onPress={() => open("expense")}
            />
          </View>
        ) : (
          shown.map((item, index) => (
            <FadeIn key={item.key} delay={Math.min(index, 4) * 25}>
              <Touchable
                surfaceFeedback
                onPress={() =>
                  router.push(
                    item.type === "expense"
                      ? `/expenses/${item.id}`
                      : `/groups/${item.groupId}/money`,
                  )
                }
                style={s.activityRow}
              >
                <View
                  style={[
                    s.activityIcon,
                    {
                      backgroundColor:
                        item.type === "in" ? t.greenSoft : t.surfaceAlt,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      item.type === "expense"
                        ? "receipt-outline"
                        : item.type === "in"
                          ? "arrow-down-outline"
                          : "arrow-up-outline"
                    }
                    size={21}
                    color={item.type === "in" ? t.green : t.violet}
                  />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.rowTitle} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <Text style={s.meta}>
                    {item.group} · {sgDate(item.date)}
                  </Text>
                  {!hidden && item.foreign && <SettlementConversion payment={item.foreign} sgdCents={item.amount!} />}
                  <Text
                    style={[
                      s.status,
                      item.status === "Pending confirmation" && {
                        color: t.amber,
                      },
                    ]}
                  >
                    {item.status}
                  </Text>
                </View>
                <Text
                  style={[
                    s.activityAmount,
                    item.type === "in" &&
                      item.status === "Confirmed" && { color: t.green },
                  ]}
                >
                  {hidden
                    ? "••••"
                    : item.amount === null
                      ? "—"
                      : money(item.amount)}
                </Text>
              </Touchable>
            </FadeIn>
          ))
        )}
        </View>
        </View>
      </ScrollView>
      <Modal
        visible={sheet !== null}
        animationType={reduced ? "none" : "slide"}
        transparent
        onRequestClose={() => setSheet(null)}
      >
        <KeyboardAvoidingView
          style={s.scrim}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View
            style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 20) }]}
          >
            <View style={s.sheetHandle} />
            <View style={s.rowBetween}>
              <Text style={s.sectionTitle}>
                {sheet === "expense" ? "Choose a group" : "Choose a group"}
              </Text>
              <Touchable
                accessibilityLabel="Close wallet panel"
                onPress={() => setSheet(null)}
                style={s.close}
              >
                <Ionicons name="close" size={24} color={t.text} />
              </Touchable>
            </View>
            <ScrollView
              contentContainerStyle={{ gap: 16, paddingBottom: 12 }}
              keyboardShouldPersistTaps="handled"
            >
              {
                <>
                  <Text style={s.body}>
                    {sheet === "expense"
                      ? "Choose where this expense belongs."
                      : "Open a group to pay someone back or confirm a payment you received."}
                  </Text>
                  {eligible.map((group) => (
                    <Touchable
                      key={group.id}
                      onPress={() => {
                        setSheet(null);
                        router.push(
                          sheet === "expense"
                            ? `/wallet/compose?group_id=${group.id}`
                            : `/groups/${group.id}/money`,
                        );
                      }}
                      style={s.activityRow}
                    >
                      <Avatar
                        name={group.name}
                        url={group.avatar_url}
                        size={42}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={s.rowTitle}>{group.name}</Text>
                        <Text style={s.meta}>
                          {group.balance.you === 0
                            ? "All square"
                            : group.balance.you > 0
                              ? `You’re owed ${money(group.balance.you)}`
                              : `You owe ${money(-group.balance.you)}`}
                        </Text>
                      </View>
                      <Ionicons
                        name="chevron-forward"
                        size={20}
                        color={t.muted}
                      />
                    </Touchable>
                  ))}
                  {eligible.length === 0 && (
                    <Text style={s.body}>
                      {data.missing
                        ? "Some groups could not load. Retry the wallet to see every group."
                        : sheet === "expense"
                          ? "Join or create a group to start sharing expenses."
                          : "All loaded groups are settled. No payments need your attention."}
                    </Text>
                  )}
                </>
              }
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}
const useStyles = makeStyles((t) => ({
  balanceSummary: { backgroundColor: t.surface, borderRadius: 14, borderWidth: 1, borderColor: t.border, padding: 16, gap: 8, minHeight: 96 },
  balanceValue: { ...type.title, color: t.text, fontVariant: ["tabular-nums"] },
  spendingLink: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  content: {
    padding: 20,
    gap: 20,
    paddingBottom: 28,
    width: "100%",
    maxWidth: 1180,
    alignSelf: "center",
  },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  dashboard: { gap: 32 },
  dashboardPane: { minWidth: 0, gap: 20 },
  title: { ...type.display, fontSize: 32, color: t.text },
  greeting: { ...type.heading, color: t.muted, marginTop: -10 },
  cardStack: { paddingTop: 34 },
  backCard: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 80,
    borderRadius: 16,
    backgroundColor: t.sun,
    padding: 16,
    flexDirection: "row",
    gap: 8,
  },
  backLabel: { ...type.micro, color: t.onSun, flex: 1, paddingTop: 2 },
  balanceCard: { borderRadius: 16, padding: 22, gap: 5 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
  },
  cardLabel: { ...type.small, color: t.walletMuted, lineHeight: 21 },
  eye: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -10,
    marginRight: -8,
  },
  amount: {
    fontSize: 38,
    fontWeight: "600",
    letterSpacing: -0.7,
    color: t.onWallet,
  },
  cardBottom: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap",
  },
  secondaryAmount: { ...type.title, color: t.onWallet },
  disclosure: {
    ...type.micro,
    color: t.muted,
    lineHeight: 18,
    letterSpacing: 0,
  },
  quickActions: {
    backgroundColor: t.surface,
    borderRadius: 24,
    flexDirection: "row",
    padding: 12,
    gap: 4,
  },
  quickAction: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
    minHeight: 80,
  },
  quickIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: t.violetSoft,
  },
  actionText: { ...type.micro, letterSpacing: 0, color: t.text, textAlign: "center", flexShrink: 1 },
  pending: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 16,
    minHeight: 64,
    backgroundColor: t.amberSoft,
    borderRadius: 12,
  },
  sectionTitle: { ...type.heading, color: t.text, fontSize: 20 },
  body: { ...type.small, color: t.muted, lineHeight: 22 },
  rowTitle: { ...type.bodyMed, color: t.text },
  meta: { ...type.micro, letterSpacing: 0, lineHeight: 18, color: t.muted },
  filters: {
    flexDirection: "row",
    backgroundColor: t.surface,
    padding: 4,
    borderRadius: 12,
  },
  filter: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  filterOn: { backgroundColor: t.violet },
  filterText: { ...type.smallMed, color: t.muted },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  activityIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  activityAmount: { ...type.bodyMed, color: t.text, flexShrink: 1, fontVariant: ["tabular-nums"] },
  status: { ...type.micro, letterSpacing: 0, color: t.muted },
  empty: { alignItems: "center", gap: 14, paddingVertical: 28 },
  scrim: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(31,27,22,0.5)",
  },
  sheet: {
    maxHeight: "90%",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: t.bg,
    padding: 22,
    gap: 14,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    backgroundColor: t.border,
  },
  close: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  amountInput: {
    ...type.display,
    color: t.text,
    backgroundColor: t.surfaceAlt,
    borderRadius: 12,
    minHeight: 68,
    padding: 16,
  },
  qrFrame: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    padding: 22,
    borderRadius: 24,
    alignSelf: "center",
    maxWidth: "100%",
  },
}));
