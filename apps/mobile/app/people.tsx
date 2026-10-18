import { useEffect, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import {
  Avatar,
  Button,
  ErrorNotice,
  Loading,
  Screen,
  Touchable,
} from "@/components/ui";
import { PersonCard } from "@/components/social";
import { makeStyles, type, useTheme } from "@/components/theme";
export default function PeopleScreen() {
  const { t } = useTheme();
  const s = styles();
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<
      "suggested" | "followers" | "following" | "requests"
    >(
      params.mode === "followers" ||
        params.mode === "following" ||
        params.mode === "requests"
        ? params.mode
        : "suggested",
    ),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const people = useApi(
      () => api.people(mode === "requests" ? "suggested" : mode, search),
      [mode, search],
    ),
    connections = useApi(() => api.connections());
  const reload = () => {
    void people.reload();
    void connections.reload();
  };
  async function act(id: string, accept: boolean) {
    if (busy) return;
    setBusy(id);
    setError("");
    try {
      if (accept) await api.acceptConnection(id);
      else await api.removeConnection(id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update request");
    } finally {
      setBusy(null);
    }
  }
  return (
    <Screen>
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.title}>Find your people.</Text>
        <Text style={s.body}>
          Follow their moments. Send a connection request to become friends.
        </Text>
        <TextInput
          accessibilityLabel="Search people by name"
          value={query}
          onChangeText={setQuery}
          placeholder="Search people by name"
          placeholderTextColor={t.muted}
          style={s.input}
        />
        <View style={s.wrap}>
          {(["suggested", "followers", "following", "requests"] as const).map(
            (value) => (
              <Touchable
                key={value}
                selected={mode === value}
                onPress={() => setMode(value)}
                style={[
                  s.chip,
                  mode === value && { backgroundColor: t.violetSoft },
                ]}
              >
                <Text
                  style={[s.chipText, mode === value && { color: t.violet }]}
                >
                  {value === "requests"
                    ? "Requests & friends"
                    : value[0].toUpperCase() + value.slice(1)}
                </Text>
              </Touchable>
            ),
          )}
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.red }}>
            {error}
          </Text>
        )}
        {mode === "requests" ? (
          <>
            {connections.error && (
              <ErrorNotice
                message={connections.error}
                onRetry={connections.reload}
              />
            )}
            {connections.loading && !connections.data && <Loading />}
            {(connections.data ?? [])
              .filter((p) =>
                p.display_name.toLowerCase().includes(query.toLowerCase()),
              )
              .map((person) => (
                <View key={person.id} style={s.request}>
                  <View style={s.row}>
                    <Avatar
                      name={person.display_name}
                      url={person.avatar_url}
                      size={44}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={s.name}>{person.display_name}</Text>
                      <Text style={s.body}>
                        {person.status === "accepted"
                          ? "Connected"
                          : person.incoming
                            ? "Wants to connect"
                            : "Request sent"}
                      </Text>
                    </View>
                  </View>
                  <View style={s.row}>
                    {person.status === "pending" && person.incoming && (
                      <Button
                        full={false}
                        label={busy === person.id ? "Updating…" : "Accept"}
                        disabled={busy !== null}
                        onPress={() => void act(person.id, true)}
                      />
                    )}
                    <Button
                      full={false}
                      label={
                        person.status === "accepted"
                          ? "Remove connection"
                          : person.incoming
                            ? "Decline"
                            : "Cancel request"
                      }
                      variant="secondary"
                      disabled={busy !== null}
                      onPress={() => void act(person.id, false)}
                    />
                  </View>
                </View>
              ))}
            {!connections.loading && !connections.data?.length && (
              <Text style={s.body}>
                No connection requests yet. Find someone in Suggested to get
                started.
              </Text>
            )}
          </>
        ) : (
          <>
            {people.error && (
              <ErrorNotice message={people.error} onRetry={people.reload} />
            )}
            {people.loading && !people.data && <Loading />}
            <View style={s.wrap}>
              {(people.data ?? [])
                .filter((person) =>
                  person.display_name
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((person) => (
                  <PersonCard
                    key={person.id}
                    person={person}
                    onChange={reload}
                  />
                ))}
            </View>
            {!people.loading && !people.data?.length && (
              <Text style={s.body}>No people here yet.</Text>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  content: {
    padding: 20,
    gap: 20,
    maxWidth: 700,
    width: "100%",
    alignSelf: "center",
  },
  title: { ...type.display, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 21 },
  input: {
    padding: 16,
    borderRadius: 20,
    backgroundColor: t.surface,
    color: t.text,
    ...type.body,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  chip: {
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: t.surface,
    justifyContent: "center",
  },
  chipText: { ...type.smallMed, color: t.muted },
  row: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    flexWrap: "wrap",
  },
  name: { ...type.bodyMed, color: t.text },
  request: {
    padding: 18,
    borderRadius: 24,
    gap: 16,
    backgroundColor: t.surface,
  },
}));
