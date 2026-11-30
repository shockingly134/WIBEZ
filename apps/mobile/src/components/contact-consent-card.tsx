import { useState } from "react";
import { Text, TextInput, View, type TextInputProps } from "react-native";
import { CONTACT_FIELD_LABEL, type ContactField } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { contactAnswer, contactCard, contactFormProblem, declineMessage, type ContactForm } from "@/lib/booking-contact";
import { Button, Card, ErrorNotice, SectionLabel } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/** Never prefilled from the account: the organiser types, or picks, what this venue gets. */
const INPUT: Record<ContactField, Partial<TextInputProps>> = {
  name: { textContentType: "name", autoComplete: "name", maxLength: 100 },
  phone: { textContentType: "telephoneNumber", autoComplete: "tel", keyboardType: "phone-pad", maxLength: 20 },
  email: { textContentType: "emailAddress", autoComplete: "email", keyboardType: "email-address", autoCapitalize: "none", autoCorrect: false, maxLength: 254 },
};

/** Shown to the current organiser only. The API refuses everyone else. */
export function ContactConsentCard({ planId, refreshKey }: { planId: string; refreshKey: number }) {
  const s = useStyles();
  const { t } = useTheme();
  const { data, error: loadError, reload } = useApi(() => api.contactRequest(planId), [planId, refreshKey]);
  const [form, setForm] = useState<ContactForm>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = contactCard(data);

  async function send(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await work(); setForm({}); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); await reload(); }
    finally { setBusy(false); }
  }

  if (loadError) return <ErrorNotice message={loadError} onRetry={reload} />;
  if (!data || !copy) return null;
  const venue = data.venue_name;

  return <Card style={{ gap: space.sm }}>
    <SectionLabel>Venue contact details</SectionLabel>
    <Text accessibilityRole="header" style={s.label}>{copy.title}</Text>
    {data.status !== "requested" ? <Text style={s.body}>{copy.line}</Text> : <>
      {data.reason && <Text style={s.body}>WIBEZ says: {data.reason}</Text>}
      <Text style={s.body}>In the app, only you and the WIBEZ admin can see what you type here.</Text>
      {data.fields.map((field) => <View key={field} style={{ gap: space.xs }}>
        <Text style={s.body}>{CONTACT_FIELD_LABEL[field]}</Text>
        <TextInput accessibilityLabel={CONTACT_FIELD_LABEL[field]} {...INPUT[field]} value={form[field] ?? ""} editable={!busy}
          onChangeText={(value) => { setForm((f) => ({ ...f, [field]: value })); setError(null); }}
          style={[s.input, { color: t.text, borderColor: t.border }]} />
      </View>)}
      <Text style={s.label}>{copy.line}</Text>
      {error && <ErrorNotice message={error} />}
      <Button label={busy ? "Sending…" : `Share with ${venue}`} disabled={busy} onPress={() => {
        const problem = contactFormProblem(data.fields, form);
        if (problem) { setError(problem); return; }
        void send(() => api.respondContactRequest(planId, contactAnswer(data, form)));
      }} />
      <Button label="Don't share" variant="secondary" disabled={busy} onPress={() => confirmAction(
        "Don't share your details?", declineMessage(venue),
        () => send(() => api.respondContactRequest(planId, { consent: false, contact_request_id: data.id })),
        "Don't share", { dismissLabel: "Go back" },
      )} />
    </>}
  </Card>;
}

const useStyles = makeStyles((t) => ({
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  label: { ...type.bodyMed, color: t.text },
  input: { minHeight: 48, padding: 12, borderWidth: 1, borderRadius: radius.md },
}));
