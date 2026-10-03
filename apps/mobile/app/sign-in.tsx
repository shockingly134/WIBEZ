import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from "react-native";
import { router } from "expo-router";
import { looksLikeCode, looksLikeEmail } from "@wibez/core";
import { DEV_AUTH_ENABLED, api, setDevUser, setSessionToken } from "@/lib/session";
import { Button, Card, Screen } from "@/components/ui";
import { LogoAnimation } from "@/components/logo";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

type Step = "email" | "code" | "register";

/**
 * Signing in.
 *
 * Email, then a six-digit code, and for an address nobody has used yet, a name
 * and a date of birth. That third step is not optional friction: verifying a
 * code cannot create the account, because an account with no date of birth
 * would walk straight past the 18+ check.
 */
export default function SignInScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [ticket, setTicket] = useState("");
  const [devUsers, setDevUsers] = useState<
    { id: string; display_name: string; email: string | null; role: string }[]
  >([]);

  // Development only — needs both __DEV__ and the env flag, and the API answers
  // 404 for the listing otherwise. The one-time code is printed to the API's own
  // log, which is not somewhere everybody running this is looking: signing in
  // for the first time was impossible without already knowing that.
  useEffect(() => {
    if (!DEV_AUTH_ENABLED) return;
    void api.devUsers().then(setDevUsers).catch(() => undefined);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown, fallback: string) =>
    setError(e instanceof Error ? e.message : fallback);

  /** Back to the address, clearing what the last one produced. */
  function changeEmail() {
    setStep("email");
    setCode("");
    setTicket("");
    setError(null);
  }

  async function sendCode() {
    if (!looksLikeEmail(email)) return setError("That does not look like an email address.");
    setBusy(true); setError(null);
    try {
      await api.requestCode(email.trim());
      setStep("code");
    } catch (e) {
      fail(e, "Could not send that code.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!looksLikeCode(code)) return setError("Codes are six digits.");
    setBusy(true); setError(null);
    try {
      const r = await api.verifyCode(email.trim(), code.trim());
      if (r.registration_required) {
        setTicket(r.signup_ticket);
        setStep("register");
        return;
      }
      await setSessionToken(r.token);
      router.replace("/(tabs)/groups");
    } catch (e) {
      fail(e, "That code did not work.");
    } finally {
      setBusy(false);
    }
  }

  async function register() {
    if (name.trim().length < 2) return setError("What should we call you?");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob.trim())) {
      return setError("Date of birth as YYYY-MM-DD, please.");
    }
    setBusy(true); setError(null);
    try {
      const r = await api.register({
        signup_ticket: ticket, display_name: name.trim(), dob: dob.trim(),
      });
      // The 18+ refusal arrives as an error and is shown as written, not
      // flattened into "something went wrong".
      if (r.token) await setSessionToken(r.token);
      router.replace("/(tabs)/groups");
    } catch (e) {
      fail(e, "Could not finish signing up.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.fill}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <LogoAnimation size={84} style={styles.brand} />

          <Text style={styles.heading}>
            {step === "email" ? "Sign in"
              : step === "code" ? "Check your email"
              : "One more thing"}
          </Text>
          <Text style={styles.sub}>
            {step === "email" ? "We'll email you a six-digit code. No password to forget."
              // The address is shown, not just the generic confirmation: it is
              // the only way to notice you mistyped it.
              : step === "code" ? `Sent to ${email.trim()}. It expires in 10 minutes.`
              : "We haven't seen that address before."}
          </Text>

          {step === "email" && (
            <TextInput
              style={styles.input} value={email} onChangeText={setEmail}
              placeholder="you@gmail.com" placeholderTextColor={t.dim}
              keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
              autoComplete="email" autoFocus
              onSubmitEditing={sendCode}
            />
          )}

          {step === "code" && (
            <TextInput
              style={[styles.input, styles.codeInput]} value={code} onChangeText={setCode}
              placeholder="000000" placeholderTextColor={t.dim}
              keyboardType="number-pad" maxLength={6}
              // Lets iOS offer the code straight from the notification.
              textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus
              onSubmitEditing={verify}
            />
          )}

          {step === "register" && (
            <>
              <TextInput
                style={styles.input} value={name} onChangeText={setName}
                placeholder="Your name" placeholderTextColor={t.dim} autoFocus
              />
              <TextInput
                style={styles.input} value={dob} onChangeText={setDob}
                placeholder="Date of birth — YYYY-MM-DD" placeholderTextColor={t.dim}
                keyboardType="numbers-and-punctuation" maxLength={10}
              />
              <Text style={styles.fine}>
                WIBEZ is 18+. We check this and never show it to anybody else.
              </Text>
            </>
          )}

          {error && <Card tone="red"><Text style={styles.error}>{error}</Text></Card>}

          <Button
            label={busy ? "…"
              : step === "email" ? "Email me a code"
              : step === "code" ? "Sign in"
              : "Create my account"}
            onPress={step === "email" ? sendCode : step === "code" ? verify : register}
            disabled={busy}
          />

          {/* Both steps past the first need a way out. Without it a typo in the
              address was a dead end: the only button resent the code to the
              same wrong place. */}
          {/* Skips the code entirely. Absent in a release build, which has
              neither __DEV__ nor a dev API to ask. */}
          {step === "email" && devUsers.length > 0 && (
            <>
              <Text style={styles.devTitle}>Development: sign in as</Text>
              {devUsers.slice(0, 8).map((u) => (
                <Button
                  key={u.id}
                  label={`${u.display_name}${u.role === "admin" ? " · admin" : ""}`}
                  variant="secondary"
                  onPress={async () => {
                    await setDevUser(u.id);
                    router.replace("/(tabs)/groups");
                  }}
                />
              ))}
            </>
          )}
          {step === "code" && (
            <Button label="Send another code" variant="secondary" onPress={sendCode}
                    disabled={busy} />
          )}
          {step !== "email" && (
            <Button label="Use a different email" variant="ghost" onPress={changeEmail}
                    disabled={busy} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  fill:      { flex: 1 },
  content:   { padding: space.xl, gap: space.sm, flexGrow: 1, justifyContent: "center" },
  brand:     { marginBottom: space.xl },
  heading:   { ...type.title, color: t.text },
  sub:       { ...type.body, color: t.muted, marginBottom: space.lg, lineHeight: 22 },
  input:     { backgroundColor: t.surface, borderRadius: radius.md, padding: space.md,
               color: t.text, ...type.body },
  codeInput: { ...type.heading, textAlign: "center", letterSpacing: 8 },
  fine:      { ...type.micro, color: t.muted, paddingHorizontal: space.xs },
  error:     { ...type.small, color: t.text },
  devTitle:  { ...type.label, color: t.amber, marginTop: space.lg },
}));
