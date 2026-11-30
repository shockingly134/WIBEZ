import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { CancellationBreakdown, ChangeProposal, PlanRefund, RespondProposalInput } from "@wibez/core";
import { api } from "@/lib/session";
import { confirmAction } from "@/lib/dialog";
import { FEE_COPY, cancellationLines, optionDetail, refundLine } from "@/lib/plan-money";
import { Button, Card, ErrorNotice, SectionLabel } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/** Runs one call at a time, shows its error and reloads the plan after it. */
function useAction(onChanged: () => void | Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await work(); await onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

/** The organiser's decision on a change WIBEZ proposes. Only the organiser is sent one. */
export function ProposalCard({ planId, status, proposal, onChanged }: {
  planId: string; status: string; proposal: ChangeProposal; onChanged: () => void | Promise<unknown>;
}) {
  const s = useStyles();
  const { busy, error, run } = useAction(onChanged);
  const booked = status === "booked";
  const respond = (body: RespondProposalInput) => run(() => api.respondToProposal(planId, proposal.id, body));
  return <Card style={{ gap: space.md }}>
    <SectionLabel>{proposal.kind === "venue_fell_through" ? "The venue can't take this booking" : "WIBEZ proposes a change"}</SectionLabel>
    <Text style={s.body}>{proposal.message}</Text>
    {error && <ErrorNotice message={error} />}
    {proposal.options.map((option, index) => <View key={index} style={s.option}>
      <Text style={s.label}>{option.label}</Text>
      <Text style={s.body}>{optionDetail(option)}</Text>
      <Button label="Accept this option" disabled={busy} onPress={() => confirmAction(
        `Accept “${option.label}”?`,
        option.extra_cents > 0 ? `${optionDetail(option)}. The extra is paid by PayNow before it is settled.` : optionDetail(option),
        () => respond({ choice: "accept", option_index: index }), "Accept", { destructive: false, dismissLabel: "Not yet" },
      )} />
    </View>)}
    <Button label={booked ? "Decline: ask for a full refund" : "Cancel with a full refund"} variant="secondary" disabled={busy} onPress={() => confirmAction(
      booked ? "Decline these options?" : "Cancel this plan?",
      booked ? "WIBEZ then cancels the booking with no fee and refunds everything received."
        : "Everyone sees the plan as cancelled, and money WIBEZ received is refunded in full once WIBEZ approves it. This can't be undone.",
      () => respond({ choice: "cancel" }), booked ? "Decline" : "Cancel plan", { dismissLabel: "Go back" },
    )} />
  </Card>;
}

/** What every member sees about money going back. WIBEZ sends each refund by hand. */
export function RefundsCard({ refunds, cancellation }: { refunds: PlanRefund[]; cancellation: CancellationBreakdown | null }) {
  const s = useStyles();
  if (refunds.length === 0 && !cancellation) return null;
  return <Card style={{ gap: space.sm }}>
    <SectionLabel>Refunds</SectionLabel>
    {cancellation && cancellationLines(cancellation).map(([label, value]) => <View key={label} style={s.row}>
      <Text style={s.body}>{label}</Text><Text style={s.value}>{value}</Text>
    </View>)}
    {refunds.map((refund, i) => <Text key={i} style={s.label}>{refundLine(refund)}</Text>)}
    {refunds.some((r) => r.status === "pending") && <Text style={s.body}>WIBEZ checks each refund and sends it by bank transfer to whoever paid.</Text>}
  </Card>;
}

/** A booked plan is cancelled by WIBEZ, so the organiser or group owner asks. */
export function CancelBookingRequest({ planId, requested, onChanged }: {
  planId: string; requested: boolean; onChanged: () => void | Promise<unknown>;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const { busy, error, run } = useAction(onChanged);
  const [note, setNote] = useState("");
  return <Card style={{ gap: space.sm }}>
    <SectionLabel>Cancel this booking</SectionLabel>
    <Text style={s.body}>{FEE_COPY}</Text>
    {error && <ErrorNotice message={error} />}
    {requested ? <Text style={s.label} accessibilityLiveRegion="polite">Asked WIBEZ to cancel. It stays booked until WIBEZ cancels it.</Text> : <>
      <TextInput accessibilityLabel="Note for WIBEZ about cancelling" placeholder="Note for WIBEZ (optional)" placeholderTextColor={t.muted}
        value={note} onChangeText={setNote} maxLength={500} multiline editable={!busy} style={[s.input, { color: t.text, borderColor: t.border }]} />
      <Button label={busy ? "Sending…" : "Ask WIBEZ to cancel"} variant="secondary" disabled={busy} onPress={() => confirmAction(
        "Ask WIBEZ to cancel?", FEE_COPY, () => run(() => api.requestBookingCancellation(planId, note.trim() || undefined)),
        "Ask to cancel", { dismissLabel: "Keep booking" },
      )} />
    </>}
  </Card>;
}

const useStyles = makeStyles((t) => ({
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  label: { ...type.bodyMed, color: t.text },
  value: { ...type.small, color: t.text, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  option: { gap: space.xs },
  input: { minHeight: 48, padding: 12, borderWidth: 1, borderRadius: radius.md },
}));
