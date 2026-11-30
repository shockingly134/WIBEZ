import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from "react-native";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { looksLikeEmail } from "@wibez/core";
import { DEV_AUTH_ENABLED, api, setDevUser, setSessionToken } from "@/lib/session";
import { sendFirebaseEmailLink } from "@/lib/firebase-email";
import { Button, Card, Screen } from "@/components/ui";
import { LogoAnimation } from "@/components/logo";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

type Step = "login" | "email" | "sent";
export default function SignInScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const destination = typeof returnTo === "string" && /^\/join\/[A-Za-z0-9_-]+$/.test(returnTo)
    ? returnTo : "/(tabs)/groups";
  const [step, setStep] = useState<Step>("login");
  const [purpose, setPurpose] = useState<"registration" | "recovery">("registration");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devUsers, setDevUsers] = useState<{ id: string; display_name: string; role: string; local_admin: boolean }[]>([]);
  const [devError, setDevError] = useState<string | null>(null);
  useEffect(() => {
    if (DEV_AUTH_ENABLED) void api.devUsers().then(users => {
      setDevUsers([...users].sort((a, b) => Number(b.role === "admin") - Number(a.role === "admin")));
    }).catch(() => setDevError("Test accounts unavailable. Check that the local API is running on port 3001."));
  }, []);
  function restart(next: Step = "login", mode: "registration" | "recovery" = purpose) {
    setStep(next); setPurpose(mode); setPassword("");
    setError(null); setMessage(null); setShowPassword(false);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setMessage(null);
    try { await action(); }
    catch (e) { setError(DEV_AUTH_ENABLED && e instanceof TypeError
      ? "Cannot reach the local API. Run ./dev from the WIBEZ folder, wait for WIBEZ ready, then try again."
      : e instanceof Error ? e.message : "Could not complete this step. Try again."); }
    finally { setBusy(false); }
  }
  async function finish(token: string) {
    await setSessionToken(token); router.replace(destination as Href);
  }
  function sendLink() {
    if (!looksLikeEmail(email)) return setError("Enter a valid email address.");
    void run(async () => {
      await sendFirebaseEmailLink(email.trim(), purpose, destination);
      setStep("sent");
      setMessage(`Verification link sent to ${email.trim()}. Open the link to finish here in WIBEZ.`);
    });
  }
  function submit() {
    if (step === "email") return sendLink();
    if (step === "login") {
      if (!looksLikeEmail(email)) return setError("Enter a valid email address.");
      if (!password) return setError("Enter your password.");
      return void run(async () => { await finish((await api.login(email.trim(), password)).token); });
    }
  }
  const label = step === "login" ? "Sign in" : "Email me a link";
  return (
    <Screen><KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <LogoAnimation size={72} style={styles.brand} />
        <Text accessibilityRole="header" style={styles.heading}>{step === "sent" ? "Check your email"
          : step === "email" ? purpose === "registration" ? "Create account" : "Recover password" : label}</Text>
        <Text style={styles.sub}>{step === "login" ? "Use the email and password you registered with"
          : step === "sent" ? `Open the verification link sent to ${email.trim()}. Open it to finish here in WIBEZ.`
          : purpose === "recovery" ? "Verify your email, then reset your password here."
          : "Verify your email, then choose your name and password here."}</Text>
        {step === "login" && DEV_AUTH_ENABLED && devUsers.some(u => u.local_admin) && (
          <Card tone="amber" outlined>
            <Text style={styles.sub}>Local testing: open the app without an email verification step</Text>
            <Button label="Continue as local test admin" disabled={busy}
              onPress={() => void run(async () => {
                const admin = devUsers.find(u => u.local_admin)!;
                await setDevUser(admin.id);
                router.replace(destination as Href);
              })} />
          </Card>
        )}
        {(step === "login" || step === "email") && <>
          <Text style={styles.label}>Email</Text>
          <TextInput accessibilityLabel="Email" style={styles.input} value={email} onChangeText={setEmail}
            keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
            textContentType="username" editable={!busy} placeholder="you@example.com" placeholderTextColor={t.dim} />
        </>}
        {step === "login" && <>
          <Text style={styles.label}>Password</Text>
          <TextInput accessibilityLabel="Password" style={styles.input}
            value={password} onChangeText={setPassword} secureTextEntry={!showPassword} autoCapitalize="none"
            autoCorrect={false} autoComplete="current-password"
            textContentType="password" maxLength={128} editable={!busy} />
          <Button variant="ghost" label={showPassword ? "Hide password" : "Show password"}
            onPress={() => setShowPassword(!showPassword)} disabled={busy} />
        </>}
        {error && <Card tone="red"><Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text></Card>}
        {message && <Text accessibilityLiveRegion="polite" style={styles.sub}>{message}</Text>}
        {step !== "sent" && <Button label={busy ? "Please wait…" : label} onPress={submit} disabled={busy} />}
        {step === "login" ? <>
          <Button label="Create account" variant="secondary" onPress={() => restart("email", "registration")} disabled={busy} />
          <Button label="Forgot password?" variant="ghost" onPress={() => restart("email", "recovery")} disabled={busy} />
        </> : <>
          {step === "sent" && <Button label="Send another link" variant="secondary" onPress={sendLink} disabled={busy} />}
          {step !== "email" && <Button label="Use a different email" variant="ghost" onPress={() => restart("email")} disabled={busy} />}
          <Button label="Back to sign in" variant="ghost" onPress={() => restart()} disabled={busy} />
        </>}
        {step === "login" && DEV_AUTH_ENABLED && <>
          <Text style={styles.devTitle}>Development: sign in as</Text>
          {devError && <Text accessibilityRole="alert" style={styles.error}>{devError}</Text>}
          {!devError && devUsers.length === 0 && <Text style={styles.sub}>No test accounts loaded. Check the local database seed.</Text>}
          {devUsers.slice(0, 8).map(u => <Button key={u.id} variant="secondary" disabled={busy}
            label={`${u.display_name}${u.role === "admin" ? " · admin" : ""}`}
            onPress={() => void run(async () => { await setDevUser(u.id); router.replace(destination as Href); })} />)}
        </>}
      </ScrollView>
    </KeyboardAvoidingView></Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  fill:      { flex: 1, minHeight: 0 },
  content:   { width: "100%", maxWidth: 520, alignSelf: "center", padding: space.xl, gap: space.sm, flexGrow: 1, justifyContent: "center" },
  brand:     { marginBottom: space.xl },
  heading:   { ...type.title, color: t.text },
  sub:       { ...type.body, color: t.muted, marginBottom: space.lg, lineHeight: 22 },
  input:     { backgroundColor: t.surface, borderRadius: radius.md, padding: space.md, minHeight: 48, borderWidth: 1, borderColor: t.border,
               color: t.text, ...type.body },
  label: { ...type.label, color: t.text, marginTop: space.sm },
  error:     { ...type.small, color: t.text },
  devTitle:  { ...type.label, color: t.dim, marginTop: space.lg },
}));
