import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorNotice, Loading, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * The quiz. Six questions on a five-point scale.
 *
 * Deliberately short: a long quiz is a drop-off funnel, and the marginal
 * question buys less than the person who quits before finishing it.
 */
const SCALE = [0, 1, 2, 3, 4];

export default function QuizScreen() {
  const styles = useStylesSheet();
  const quiz = useApi(() => api.matching.quiz());
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (quiz.data && !quiz.data.needs_retake) setAnswers(quiz.data.answers);
  }, [quiz.data]);

  if (quiz.loading && !quiz.data) return <Screen><Loading /></Screen>;
  if (quiz.error) {
    return <Screen><ErrorNotice message={quiz.error} onRetry={quiz.reload} /></Screen>;
  }

  const questions = quiz.data?.questions ?? [];
  const done = questions.every((q) => typeof answers[q.id] === "number");

  async function save() {
    setBusy(true);
    try {
      await api.matching.saveQuiz(answers);
      router.replace("/matching/pool");
    } catch (e) {
      Alert.alert("Couldn't save that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>A few questions</Text>
        <Text style={styles.sub}>
          Six of them. We use these to put you with people who want the same kind of
          evening — nobody else sees your answers.
        </Text>

        {questions.map((q, i) => (
          <Card key={q.id} style={{ gap: space.md }}>
            <Text style={styles.number}>{i + 1} of {questions.length}</Text>
            <Text style={styles.prompt}>{q.prompt}</Text>

            <View style={styles.scale}>
              {SCALE.map((v) => {
                const on = answers[q.id] === v;
                return (
                  <Pressable
                    key={v}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setAnswers((a) => ({ ...a, [q.id]: v }));
                    }}
                    style={[styles.dot, on && styles.dotOn,
                            { width: 26 + Math.abs(v - 2) * 6, height: 26 + Math.abs(v - 2) * 6 }]}
                  />
                );
              })}
            </View>

            <View style={styles.ends}>
              <Text style={styles.end}>{q.low}</Text>
              <Text style={[styles.end, { textAlign: "right" }]}>{q.high}</Text>
            </View>
          </Card>
        ))}

        <View style={{ gap: space.sm }}>
          <Button
            label={busy ? "Saving…" : done ? "Done" : `${Object.keys(answers).length} of ${questions.length} answered`}
            onPress={save}
            disabled={!done || busy}
          />
          <Button label="Not now" variant="ghost" onPress={() => router.back()} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  heading: { ...type.display, color: t.text },
  sub: { ...type.small, color: t.muted, lineHeight: 20, marginTop: -space.sm },
  number: { ...type.micro, color: t.dim, letterSpacing: 0 },
  prompt: { ...type.heading, color: t.text, lineHeight: 23 },
  scale: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
           paddingHorizontal: space.sm },
  dot: { borderRadius: 999, backgroundColor: t.surfaceAlt },
  dotOn: { backgroundColor: t.brand },
  ends: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  end: { ...type.micro, color: t.dim, letterSpacing: 0, flex: 1, lineHeight: 15 },
}));
