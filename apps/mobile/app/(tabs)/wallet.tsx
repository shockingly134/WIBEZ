import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import QRCode from "react-native-qrcode-svg";
import { buildPayNowPayload } from "@wibez/core";
import { api } from "@/lib/session";
import { walletAmountCents, walletTotals } from "@/lib/wallet";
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
  const [me, groups, proxy] = await Promise.all([
    api.me(),
    api.listGroups(true),
    api.payoutProxy.get(),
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
    proxy,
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
type Sheet = "qr" | "settle" | "expense" | null;

export default function WalletScreen() {
  const reduced = useReducedMotion();
  const { t } = useTheme();
  const s = useStyles();
  const { columns, gutter } = useAdaptiveLayout();
  const insets = useSafeAreaInsets();
  const wallet = useApi(loadWallet);
  const [hidden, setHidden] = useState(false);
  const [filter, setFilter] = useState<"All" | "Expenses" | "Transfers">("All");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [amount, setAmount] = useState("");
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
  const cents = walletAmountCents(amount);
  const qr = useMemo(() => {
    if (!data?.proxy || cents === null) return null;
    try {
      return buildPayNowPayload({
        proxy: data.proxy,
        amount_cents: cents,
        reference: "WIBEZ",
        merchant_name: data.proxy.display_name ?? data.me.display_name,
      });
    } catch {
      return null;
    }
  }, [data, cents]);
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
    setAmount("");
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
          <Touchable
            accessibilityLabel="Open your profile"
            onPress={() => router.push("/profile")}
          >
            <Avatar
              name={data.me.display_name}
              url={data.me.avatar_url}
              size={46}
            />
          </Touchable>
        </View>
        <Text style={s.greeting}>Group balances and payments</Text>
        <View style={[s.dashboard, columns === 2 && { flexDirection: "row", alignItems: "flex-start" }]}>
        <View style={[s.dashboardPane, columns === 2 && { flex: 1 }]}>
        <FadeIn>
          <View style={s.cardStack}>
            <View style={s.backCard}>
              <Ionicons name="sparkles-outline" size={20} color={t.onSun} />
              <Text style={s.backLabel}>WIBEZ SOCIAL CLUB</Text>
              <Text style={s.backLabel}>SGD</Text>
            </View>
            <LinearGradient
              colors={[t.walletStart, t.walletEnd]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={s.balanceCard}
            >
              <View style={s.rowBetween}>
                <Text style={s.cardLabel}>Group balances</Text>
                <Touchable
                  accessibilityLabel={hidden ? "Show amounts" : "Hide amounts"}
                  onPress={() => setHidden(!hidden)}
                  style={s.eye}
                >
                  <Ionicons
                    name={hidden ? "eye-off-outline" : "eye-outline"}
                    size={21}
                    color={t.onWallet}
                  />
                </Touchable>
              </View>
              <Text style={s.cardLabel}>You&apos;re owed</Text>
              <Text style={s.amount}>{display(owed)}</Text>
              <View style={s.cardBottom}>
                <View>
                  <Text style={s.cardLabel}>You owe</Text>
                  <Text style={s.secondaryAmount}>{display(owing)}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={s.cardLabel}>{data.me.display_name}</Text>
                  <Text style={s.cardLabel}>
                    {data.groups.length}{" "}
                    {data.groups.length === 1 ? "group" : "groups"}
                  </Text>
                </View>
              </View>
            </LinearGradient>
          </View>
        </FadeIn>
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
        <View style={s.quickActions}>
          {(
            [
              {
                title: "Settle up",
                icon: "arrow-up-outline",
                action: () => open("settle"),
              },
              {
                title: "My QR",
                icon: "qr-code-outline",
                action: () => open("qr"),
              },
              {
                title: "Expense",
                icon: "add-outline",
                action: () => open("expense"),
              },
              {
                title: "PayNow",
                icon: "options-outline",
                action: () => router.push("/profile/settings"),
              },
            ] as const
          ).map((action) => (
            <View key={action.title} style={{ flex: 1 }}>
              <Touchable onPress={action.action} style={s.quickAction}>
                <View style={s.quickIcon}>
                  <Ionicons name={action.icon} size={23} color={t.text} />
                </View>
                <Text style={s.actionText}>{action.title}</Text>
              </Touchable>
            </View>
          ))}
        </View>
        {pending > 0 && (
          <Touchable onPress={() => open("settle")} style={s.pending}>
            <Ionicons name="time-outline" size={22} color={t.amber} />
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>
                {pending} pending confirmation{pending === 1 ? "" : "s"}
              </Text>
              <Text style={s.meta}>
                A claimed payment is not a confirmed payment.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={t.muted} />
          </Touchable>
        )}
        <Button label="Money tools · Budgets, receipts & insights" variant="secondary" onPress={() => router.push("/wallet/tools")} />
        </View>
        <View style={[s.dashboardPane, columns === 2 && { flex: 1 }]}>
        <View style={s.rowBetween}>
          <Text style={s.sectionTitle}>Activity</Text>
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
            <Text style={s.sectionTitle}>No transactions yet.</Text>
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
                        item.type === "in" ? t.greenSoft : t.violetSoft,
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
                {sheet === "qr"
                  ? "Your PayNow QR"
                  : sheet === "expense"
                    ? "Split something good"
                    : "Choose a group"}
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
              {sheet === "qr" ? (
                data.proxy ? (
                  <>
                    <Text style={s.body}>
                      Enter the amount you want to receive. Confirm your saved
                      number or UEN is linked to PayNow before showing this
                      code.
                    </Text>
                    <Text style={s.rowTitle}>Amount (SGD)</Text>
                    <TextInput
                      accessibilityLabel="PayNow request amount in Singapore dollars"
                      value={amount}
                      onChangeText={setAmount}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                      placeholderTextColor={t.dim}
                      maxLength={9}
                      style={s.amountInput}
                    />
                    {amount.length > 0 && cents === null && (
                      <Text accessibilityRole="alert" style={{ color: t.red }}>
                        Enter a positive amount with up to two decimal places.
                      </Text>
                    )}
                    <View style={s.qrFrame}>
                      {qr ? (
                        <QRCode
                          value={qr}
                          size={210}
                          backgroundColor="#FFFFFF"
                          color="#111111"
                        />
                      ) : (
                        <View
                          style={{ padding: 30, alignItems: "center", gap: 10 }}
                        >
                          <Ionicons
                            name="qr-code-outline"
                            size={64}
                            color={t.qrInk}
                          />
                          <Text style={[s.meta, { color: t.qrInk }]}>
                            {cents === null
                              ? "Enter an amount to generate your QR."
                              : "Update your saved PayNow details to generate a QR."}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={s.rowTitle}>
                      {data.proxy.display_name ?? data.me.display_name}
                    </Text>
                    <Text style={s.meta}>{data.proxy.value}</Text>
                    <Text style={s.body}>
                      This QR contains your PayNow number or UEN. Sharing it
                      reveals that detail. Generating a QR does not record or
                      confirm a payment.
                    </Text>
                    <Button
                      label="Edit PayNow details"
                      variant="secondary"
                      onPress={() => {
                        setSheet(null);
                        router.push("/profile/settings");
                      }}
                    />
                  </>
                ) : (
                  <>
                    <Text style={s.body}>
                      Add your PayNow number in settings before creating a
                      personal QR request.
                    </Text>
                    <Button
                      label="Set up PayNow"
                      onPress={() => {
                        setSheet(null);
                        router.push("/profile/settings");
                      }}
                    />
                  </>
                )
              ) : (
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
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}
const useStyles = makeStyles((t) => ({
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
  title: { ...type.display, fontSize: 34, color: t.text },
  greeting: { ...type.heading, color: t.muted, marginTop: -10 },
  cardStack: { paddingTop: 34 },
  backCard: {
    position: "absolute",
    top: 0,
    left: 10,
    right: 10,
    height: 80,
    borderRadius: 24,
    backgroundColor: t.sun,
    padding: 16,
    flexDirection: "row",
    gap: 8,
  },
  backLabel: { ...type.micro, color: t.onSun, flex: 1, paddingTop: 2 },
  balanceCard: { borderRadius: 26, padding: 22, gap: 5 },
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
    fontWeight: "800",
    letterSpacing: -1.1,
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
    backgroundColor: t.amberSoft,
    borderRadius: 18,
  },
  sectionTitle: { ...type.title, color: t.text, fontSize: 21 },
  body: { ...type.small, color: t.muted, lineHeight: 22 },
  rowTitle: { ...type.bodyMed, color: t.text },
  meta: { ...type.micro, letterSpacing: 0, lineHeight: 18, color: t.muted },
  filters: {
    flexDirection: "row",
    backgroundColor: t.surface,
    padding: 5,
    borderRadius: 18,
  },
  filter: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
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
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  activityAmount: { ...type.bodyMed, color: t.text, flexShrink: 1, fontVariant: ["tabular-nums"] },
  status: { ...type.micro, letterSpacing: 0, color: t.muted },
  empty: { alignItems: "center", gap: 14, paddingVertical: 28 },
  scrim: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  sheet: {
    maxHeight: "90%",
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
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
    borderRadius: 16,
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
