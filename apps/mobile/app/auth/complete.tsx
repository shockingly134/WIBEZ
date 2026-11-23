import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from "react-native";
import { router } from "expo-router";
import { useURL } from "expo-linking";
import { looksLikeEmail, PasswordSchema, RegisterUserSchema } from "@wibez/core";
import { registerWithOnboarding } from "@/lib/account-registration";
import { api, setSessionToken } from "@/lib/session";
import { verifyFirebaseEmailLink } from "@/lib/firebase-email";
import { emailVerificationContext, type EmailPurpose } from "@/lib/email-verification";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, space, type } from "@/components/theme";

type Verified = { email: string; ticket: string; purpose: EmailPurpose; returnTo: string };

export default function CompleteEmailScreen() {
  const styles = useStyles();
  const incoming = useURL();
  const link = Platform.OS === "web" && typeof window !== "undefined" ? window.location.href : incoming;
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [verified, setVerified] = useState<Verified | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const token = useRef<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not complete this step. Try again."); }
    finally { working.current = false; setBusy(false); }
  }

  function verify() {
    if (!looksLikeEmail(email)) { setError("Enter the email address that received this link."); return; }
    void run(async () => {
      if (!link) throw new Error("Open the verification link from your email, or request a new one.");
      const context = emailVerificationContext(link);
      token.current ??= await verifyFirebaseEmailLink(email, link);
      const proof = await api.verifyFirebaseLink(token.current, context.purpose);
      const ticket = context.purpose === "recovery" ? proof.recovery_ticket : proof.signup_ticket;
      if (!ticket) throw new Error("Could not complete verification. Request a new email link.");
      setVerified({ email: proof.email, ticket, ...context });
      token.current = null;
      // The one-use ticket stays in memory, never in the URL or browser storage.
      if (Platform.OS === "web" && typeof window !== "undefined") window.history.replaceState(window.history.state, "", "/auth/complete");
    });
  }

  function save() {
    if (!verified) return;
    if (password !== confirmation) { setError("Passwords do not match."); return; }
    const parsed = PasswordSchema.safeParse(password);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    if (verified.purpose === "registration") {
      const user = RegisterUserSchema.safeParse({ display_name: name.trim(), password });
      if (!user.success) { setError(user.error.issues[0].message); return; }
    }
    void run(async () => {
      if (verified.purpose === "recovery") {
        await api.resetPassword(verified.ticket, password);
        setPassword(""); setConfirmation(""); setVerified(null); setDone(true);
      } else {
        const destination = await registerWithOnboarding(api.register, setSessionToken, { signup_ticket: verified.ticket, display_name: name.trim(), password }, verified.returnTo);
        router.replace(destination);
      }
    });
  }

  const recovering = verified?.purpose === "recovery";
  return <Screen><KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={styles.heading}>{done ? "Password updated" : !verified ? "Verify your email" : recovering ? "Choose a new password" : "Create your account"}</Text>
      <Text style={styles.body}>{done ? "Sign in to WIBEZ with your new password." : verified ? `Email verified: ${verified.email}` : "Enter the address that received this link. Verification and account setup finish here in WIBEZ."}</Text>
      {!done && (!verified ? <>
        <Text style={styles.label}>Email</Text>
        <TextInput accessibilityLabel="Email" style={styles.input} value={email} onChangeText={value => { setEmail(value); token.current = null; }} keyboardType="email-address" autoCapitalize="none" autoComplete="email" autoCorrect={false} editable={!busy} />
        <Button label={busy ? "Verifying…" : "Verify email"} disabled={busy} onPress={verify} />
      </> : <>
        {!recovering && <><Text style={styles.label}>Name</Text><TextInput accessibilityLabel="Name" style={styles.input} value={name} onChangeText={setName} autoComplete="name" maxLength={60} editable={!busy} /></>}
        <Text style={styles.label}>Password · at least 12 characters</Text>
        <TextInput accessibilityLabel="New password" style={styles.input} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" autoCapitalize="none" autoCorrect={false} maxLength={128} editable={!busy} />
        <Text style={styles.label}>Confirm password</Text>
        <TextInput accessibilityLabel="Confirm password" style={styles.input} value={confirmation} onChangeText={setConfirmation} secureTextEntry autoComplete="new-password" autoCapitalize="none" autoCorrect={false} maxLength={128} editable={!busy} />
        <Button label={busy ? "Saving…" : recovering ? "Save new password" : "Create account"} disabled={busy} onPress={save} />
      </>)}
      {!!error && <Card tone="red"><Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.body}>{error}</Text></Card>}
      <Button label={done ? "Sign in" : "Back to sign in / request a new link"} variant="ghost" disabled={busy} onPress={() => router.replace("/sign-in")} />
    </ScrollView>
  </KeyboardAvoidingView></Screen>;
}

const useStyles = makeStyles(t => ({
  content: { width: "100%", maxWidth: 520, alignSelf: "center", padding: space.xl, gap: space.md, flexGrow: 1, justifyContent: "center" },
  heading: { ...type.title, color: t.text }, body: { ...type.body, color: t.text }, label: { ...type.small, color: t.muted },
  input: { ...type.body, backgroundColor: t.surface, color: t.text, borderColor: t.border, borderWidth: 1, borderRadius: 12, padding: space.md, minHeight: 48 },
}));
