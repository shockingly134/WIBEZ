import { useMemo, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { parseDecimalCents, splitExpense, type SplitInput } from "@wibez/core";
import { notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money } from "@/lib/format";
import {
  Avatar, Button, Card, ErrorNotice, ListSkeleton, Screen, SectionLabel, Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

type Mode = "equal" | "exact" | "percent" | "shares" | "adjustment";

const MODE_COPY: Record<Mode, { label: string; hint: string }> = {
  equal:      { label: "Equally",    hint: "Everyone pays the same" },
  exact:      { label: "Exactly",    hint: "Type what each person owes" },
  percent:    { label: "By percent", hint: "Has to come to 100%" },
  shares:     { label: "By shares",  hint: "2 shares pays twice 1 share" },
  adjustment: { label: "Plus extra", hint: "Equal, but someone had the lobster" },
};

/**
 * Adding an expense.
 *
 * The preview below the amount is not an approximation of what the server will
 * do — it is the same `splitExpense` the API calls, imported from
 * `@wibez/core`. There is no second implementation to drift, so the number
 * somebody sees before tapping Add is the number that lands in the database.
 */
export default function NewExpenseScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const members = useApi(() => api.listMembers(id!), [id]);
  const me = useApi(() => api.me(), []);

  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<Mode>("equal");
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [paidBy, setPaidBy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const people = members.data ?? [];
  // Everyone is on it until somebody is taken off — the common case costs no taps.
  const participants = people.filter((m) => on[m.user_id] !== false).map((m) => m.user_id);

  /** Integer cents, parsed from what they typed. Never a float in flight. */
  const parsedTotal = parseDecimalCents(amount);
  const totalCents = parsedTotal ?? 0;
  const amountError = amount.trim() && parsedTotal === null
    ? "Enter a positive amount with at most two decimal places, such as 10.50." : null;
  /**
   * The split depends on the *contents* of `participants` and `values`, not on
   * their identity — both are rebuilt on every keystroke. These two keys make
   * that dependency something the compiler can actually check, instead of an
   * expression inside the dependency array that it has to take on trust.
   */
  const participantKey = participants.join(",");
  const valuesKey = JSON.stringify(values);

  const split: SplitInput = useMemo(() => {
    const num = (userId: string) => {
      const value = values[userId]?.trim() ?? "";
      if (!value) return mode === "shares" ? 1 : 0;
      if (mode === "shares") return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
      return parseDecimalCents(value, mode === "adjustment") ?? NaN;
    };
    const participants = participantKey ? participantKey.split(",") : [];

    switch (mode) {
      case "exact":
        return { mode, amounts: participants.map((u) => ({
          user_id: u, amount_cents: num(u) })) };
      case "percent":
        return { mode, parts: participants.map((u) => ({
          user_id: u, basis_points: num(u) })) };
      case "shares":
        return { mode, weights: participants.map((u) => ({
          user_id: u, weight: num(u) })) };
      case "adjustment":
        return { mode, participants, adjustments: participants
          .filter((u) => num(u) !== 0)
          .map((u) => ({ user_id: u, delta_cents: num(u) })) };
      default:
        return { mode: "equal", participants };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, participantKey, valuesKey]);

  const preview = totalCents > 0 && participants.length > 0
    ? splitExpense({ total_cents: totalCents, input: split })
    : null;

  const shareOf = (userId: string) =>
    preview?.ok ? preview.shares.find((s) => s.user_id === userId)?.amount_cents ?? 0 : null;

  async function add() {
    if (busy || !preview?.ok || !description.trim() || amountError) return;
    setBusy(true);
    try {
      await api.money.addExpense(id!, {
        description: description.trim(), total_cents: totalCents, split,
        ...(paidBy ? { paid_by: paidBy } : {}),
      });
      router.replace(`/groups/${id}/money`);
    } catch (e) {
      notify("Couldn't add that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  if (members.loading && people.length === 0) return <Screen><ListSkeleton rows={4} /></Screen>;
  if (members.error) {
    return <Screen><ErrorNotice message={members.error} onRetry={members.reload} /></Screen>;
  }

  const payer = paidBy ?? me.data?.id;
  const ready = description.trim().length > 0 && totalCents > 0 && preview?.ok === true;

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <SectionLabel>Amount in Singapore dollars</SectionLabel>
        <View style={styles.amountBlock}>
          <Text style={styles.currency}>S$</Text>
          <TextInput
            style={styles.amountInput} value={amount} onChangeText={setAmount}
            keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={t.dim}
            accessibilityLabel="Amount in Singapore dollars"
            autoFocus
          />
        </View>

        {amountError && <Text accessibilityRole="alert" style={styles.problem}>{amountError}</Text>}
        <SectionLabel>Description</SectionLabel>
        <TextInput
          accessibilityLabel="Expense description"
          style={styles.description} value={description} onChangeText={setDescription}
          placeholder="What was it?" placeholderTextColor={t.dim} maxLength={140}
        />

        <SectionLabel>Paid by</SectionLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.payerRow}>
          {people.map((m) => (
            <Touchable key={m.user_id} onPress={() => setPaidBy(m.user_id)}>
              <View style={[styles.payer, payer === m.user_id && styles.payerOn]}>
                <Avatar name={m.display_name} url={m.avatar_url} size={34} />
                <Text style={styles.payerName} numberOfLines={1}>
                  {m.user_id === me.data?.id ? "You" : m.display_name.split(" ")[0]}
                </Text>
              </View>
            </Touchable>
          ))}
        </ScrollView>

        <SectionLabel>Split</SectionLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.modeRow}>
          {(Object.keys(MODE_COPY) as Mode[]).map((m) => (
            <Touchable key={m} onPress={() => { setMode(m); setValues({}); }}>
              <View style={[styles.mode, mode === m && styles.modeOn]}>
                <Text style={[styles.modeLabel, mode === m && styles.modeLabelOn]}>
                  {MODE_COPY[m].label}
                </Text>
              </View>
            </Touchable>
          ))}
        </ScrollView>
        <Text style={styles.hint}>{MODE_COPY[mode].hint}</Text>

        {people.map((m) => {
          const included = on[m.user_id] !== false;
          const share = shareOf(m.user_id);
          return (
            <Card key={m.user_id} style={styles.person}>
              <Touchable onPress={() => setOn((s) => ({ ...s, [m.user_id]: !included }))}>
                <View style={styles.personLeft}>
                  <Ionicons
                    name={included ? "checkmark-circle" : "ellipse-outline"}
                    size={22} color={included ? t.brand : t.dim}
                  />
                  <Avatar name={m.display_name} url={m.avatar_url} size={32} />
                  <Text style={[styles.personName, !included && styles.personOff]}>
                    {m.user_id === me.data?.id ? "You" : m.display_name}
                  </Text>
                </View>
              </Touchable>

              {included && mode !== "equal" && (
                <TextInput
                  accessibilityLabel={`${m.display_name} ${MODE_COPY[mode].label}`}
                  style={styles.valueInput}
                  value={values[m.user_id] ?? ""}
                  onChangeText={(v) => setValues((s) => ({ ...s, [m.user_id]: v }))}
                  keyboardType="decimal-pad"
                  placeholder={mode === "percent" ? "%" : mode === "shares" ? "1" : "0.00"}
                  placeholderTextColor={t.dim}
                />
              )}

              {included && share != null && (
                <Text style={styles.personShare}>{money(share)}</Text>
              )}
            </Card>
          );
        })}

        {/* The refusal is as useful as the preview: it says which cent is
            missing rather than silently rounding somebody's share. */}
        {preview && !preview.ok && (
          <Card tone="amber"><Text style={styles.problem}>{preview.detail}</Text></Card>
        )}

        {preview?.ok && (
          <Text style={styles.total}>
            {money(preview.shares.reduce((n, s) => n + s.amount_cents, 0))} of {money(totalCents)}
            {" allocated"}
          </Text>
        )}

        <Button label={busy ? "Adding…" : "Add expense"} onPress={add} disabled={!ready || busy} />
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content:      { padding: space.lg, gap: space.sm, paddingBottom: space.xxl },
  amountBlock:  { flexDirection: "row", alignItems: "center", justifyContent: "center",
                  gap: space.xs, paddingVertical: space.lg },
  currency:     { ...type.title, color: t.muted },
  amountInput:  { ...type.display, color: t.text, minWidth: 140, textAlign: "center" },
  description:  { ...type.body, color: t.text, backgroundColor: t.surface,
                  borderRadius: radius.md, padding: space.md },
  payerRow:     { gap: space.sm, paddingVertical: space.xs },
  payer:        { alignItems: "center", gap: 4, padding: space.xs, width: 68,
                  borderRadius: radius.md, borderWidth: 2, borderColor: "transparent" },
  payerOn:      { borderColor: t.brand, backgroundColor: t.brandSoft },
  payerName:    { ...type.micro, color: t.muted },
  modeRow:      { gap: space.xs, paddingVertical: space.xs },
  mode:         { paddingHorizontal: space.md, paddingVertical: space.sm,
                  borderRadius: radius.pill, backgroundColor: t.surface },
  modeOn:       { backgroundColor: t.brand },
  modeLabel:    { ...type.smallMed, color: t.muted },
  modeLabelOn:  { color: t.onBrand },
  hint:         { ...type.micro, color: t.muted, paddingHorizontal: space.xs },
  person:       { flexDirection: "row", alignItems: "center", gap: space.sm },
  personLeft:   { flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1 },
  personName:   { ...type.body, color: t.text },
  personOff:    { color: t.dim, textDecorationLine: "line-through" },
  valueInput:   { ...type.body, color: t.text, backgroundColor: t.surfaceAlt,
                  borderRadius: radius.sm, paddingHorizontal: space.sm,
                  paddingVertical: space.xs, minWidth: 64, textAlign: "right" },
  personShare:  { ...type.bodyMed, color: t.text, minWidth: 72, textAlign: "right" },
  problem:      { ...type.small, color: t.text },
  total:        { ...type.small, color: t.muted, textAlign: "center",
                  paddingVertical: space.xs },
}));
