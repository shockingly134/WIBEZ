import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from "react-native";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { looksLikeCode, looksLikeEmail, PasswordSchema } from "@wibez/core";
import { DEV_AUTH_ENABLED, api, setDevUser, setSessionToken } from "@/lib/session";
import { Button, Card, Screen } from "@/components/ui";
import { LogoAnimation } from "@/components/logo";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

type Step = "login" | "email" | "code" | "register" | "reset";
export default function SignInScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const destination = typeof returnTo === "string" && /^\/join\/[A-Za-z0-9_-]+$/.test(returnTo)
    ? returnTo : "/(tabs)/groups";
  const [step, setStep] = useState<Step>("login");
  const [purpose, setPurpose] = useState<"registration" | "recovery">("registration");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ticket, setTicket] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devUsers, setDevUsers] = useState<{ id: string; display_name: string; role: string }[]>([]);
  useEffect(() => {
    if (DEV_AUTH_ENABLED) void api.devUsers().then(setDevUsers).catch(() => undefined);
  }, []);
  function restart(next: Step = "login", mode: "registration" | "recovery" = purpose) {
    setStep(next); setPurpose(mode); setCode(""); setTicket(""); setPassword("");
    setConfirmation(""); setError(null); setMessage(null); setShowPassword(false);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setMessage(null);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not complete this step. Try again."); }
    finally { setBusy(false); }
  }
  async function finish(token: string) {
    await setSessionToken(token); router.replace(destination as Href);
  }
  function sendCode() {
    if (!looksLikeEmail(email)) return setError("Enter a valid email address.");
    void run(async () => { await api.requestCode(email.trim(), purpose); setCode(""); setStep("code"); });
  }
  function submit() {
    if (step === "email") return sendCode();
    if (step === "login") {
      if (!looksLikeEmail(email)) return setError("Enter a valid email address.");
      if (!password) return setError("Enter your password.");
      return void run(async () => { await finish((await api.login(email.trim(), password)).token); });
    }
    if (step === "code") {
      if (!looksLikeCode(code)) return setError("Enter the six-digit email code.");
      return void run(async () => {
        if (purpose === "registration") {
          setTicket((await api.verifyCode(email.trim(), code.trim())).signup_ticket); setStep("register");
        } else {
          setTicket((await api.verifyRecoveryCode(email.trim(), code.trim())).recovery_ticket); setStep("reset");
        }
      });
    }
    if (step === "register" && name.trim().length < 2) return setError("Enter a name with at least two characters.");
    const validated = PasswordSchema.safeParse(password);
    if (!validated.success) return setError(validated.error.issues[0]!.message);
    if (password !== confirmation) return setError("Passwords do not match.");
    void run(async () => {
      if (step === "register") {
        await finish((await api.register({ signup_ticket: ticket, display_name: name.trim(), password })).token);
      } else {
        const response = await api.resetPassword(ticket, password);
        restart(); setMessage(response.message);
      }
    });
  }
  const newPassword = step === "register" || step === "reset";
  const label = step === "login" ? "Sign in" : step === "email" ? "Email me a code"
    : step === "code" ? "Verify email" : step === "register" ? "Create account" : "Reset password";
  return (
    <Screen><KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <LogoAnimation size={84} style={styles.brand} />
        <Text accessibilityRole="header" style={styles.heading}>{step === "code" ? "Check your email"
          : step === "email" ? purpose === "registration" ? "Create account" : "Recover password" : label}</Text>
        <Text style={styles.sub}>{step === "login" ? "Welcome back. Sign in with your email and password."
          : step === "code" ? `Sent to ${email.trim()}. Expires in 10 minutes. Paste or autofill your code.`
          : newPassword ? "Use 12–128 characters. Password managers and paste are supported."
          : purpose === "recovery" ? "Verify your email to reset your password. Existing code-only accounts can set their first password here."
          : "Verify your email first, then choose your name and password."}</Text>
        {(step === "login" || step === "email") && <>
          <Text style={styles.label}>Email</Text>
          <TextInput accessibilityLabel="Email" style={styles.input} value={email} onChangeText={setEmail}
            keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
            textContentType="username" editable={!busy} placeholder="you@example.com" placeholderTextColor={t.dim} />
        </>}
        {step === "code" && <>
          <Text style={styles.label}>Six-digit code</Text>
          <TextInput accessibilityLabel="Six-digit code" style={[styles.input, styles.codeInput]} value={code}
            onChangeText={setCode} keyboardType="number-pad" maxLength={6} textContentType="oneTimeCode"
            autoComplete="one-time-code" editable={!busy} onSubmitEditing={submit} />
        </>}
        {step === "register" && <>
          <Text style={styles.label}>Your name</Text>
          <TextInput accessibilityLabel="Your name" style={styles.input} value={name} onChangeText={setName}
            autoComplete="name" textContentType="name" maxLength={60} editable={!busy} />
        </>}
        {(step === "login" || newPassword) && <>
          <Text style={styles.label}>{newPassword ? "New password" : "Password"}</Text>
          <TextInput accessibilityLabel={newPassword ? "New password" : "Password"} style={styles.input}
            value={password} onChangeText={setPassword} secureTextEntry={!showPassword} autoCapitalize="none"
            autoCorrect={false} autoComplete={newPassword ? "new-password" : "current-password"}
            textContentType={newPassword ? "newPassword" : "password"} maxLength={128} editable={!busy} />
          {newPassword && <>
            <Text style={styles.label}>Confirm password</Text>
            <TextInput accessibilityLabel="Confirm password" style={styles.input} value={confirmation}
              onChangeText={setConfirmation} secureTextEntry={!showPassword} autoCapitalize="none"
              autoCorrect={false} autoComplete="new-password" textContentType="newPassword" maxLength={128}
              editable={!busy} onSubmitEditing={submit} />
          </>}
          <Button variant="ghost" label={showPassword ? "Hide password" : "Show password"}
            onPress={() => setShowPassword(!showPassword)} disabled={busy} />
        </>}
        {error && <Card tone="red"><Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text></Card>}
        {message && <Text accessibilityLiveRegion="polite" style={styles.sub}>{message}</Text>}
        <Button label={busy ? "Please wait…" : label} onPress={submit} disabled={busy} />
        {step === "login" ? <>
          <Button label="Create account" variant="secondary" onPress={() => restart("email", "registration")} disabled={busy} />
          <Button label="Forgot password?" variant="ghost" onPress={() => restart("email", "recovery")} disabled={busy} />
        </> : <>
          {step === "code" && <Button label="Send another code" variant="secondary" onPress={sendCode} disabled={busy} />}
          {step !== "email" && <Button label="Use a different email" variant="ghost" onPress={() => restart("email")} disabled={busy} />}
          <Button label="Back to sign in" variant="ghost" onPress={() => restart()} disabled={busy} />
        </>}
        {step === "login" && devUsers.length > 0 && <>
          <Text style={styles.devTitle}>Development: sign in as</Text>
          {devUsers.slice(0, 8).map(u => <Button key={u.id} variant="secondary" disabled={busy}
            label={`${u.display_name}${u.role === "admin" ? " · admin" : ""}`}
            onPress={() => void run(async () => { await setDevUser(u.id); router.replace(destination as Href); })} />)}
        </>}
      </ScrollView>
    </KeyboardAvoidingView></Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  fill:      { flex: 1 },
  content:   { width: "100%", maxWidth: 520, alignSelf: "center", padding: space.xl, gap: space.sm, flexGrow: 1, justifyContent: "center" },
  brand:     { marginBottom: space.xl },
  heading:   { ...type.title, color: t.text },
  sub:       { ...type.body, color: t.muted, marginBottom: space.lg, lineHeight: 22 },
  input:     { backgroundColor: t.surface, borderRadius: radius.md, padding: space.md,
               color: t.text, ...type.body },
  label: { ...type.label, color: t.text, marginTop: space.sm },
  codeInput: { ...type.heading, textAlign: "center", letterSpacing: 8 },
  fine:      { ...type.micro, color: t.muted, paddingHorizontal: space.xs },
  error:     { ...type.small, color: t.text },
  devTitle:  { ...type.label, color: t.amber, marginTop: space.lg },
}));
