import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Touchable } from "./ui";
import { useTheme } from "./theme";
import { api } from "@/lib/session";

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;

function sessionToken(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Search a Singapore address. Suggestions come from WIBEZ's server, which asks
 * Google Places with a key that never reaches this device. The chosen address
 * is saved only on this device (onboarding keeps it locally).
 */
export function LocationPicker({ address, onAddress }: { address: string; onAddress: (v: string) => void }) {
  const { t } = useTheme();
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const session = useRef(sessionToken());
  const latest = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_CHARS) { setSuggestions([]); setBusy(false); return; }
    const id = ++latest.current;
    setBusy(true);
    const timer = setTimeout(() => {
      api.placeSuggestions(q, session.current)
        .then((r) => { if (id === latest.current) { setSuggestions(r.suggestions); setError(""); } })
        .catch((e: unknown) => {
          if (id !== latest.current) return;
          setSuggestions([]);
          setError(e instanceof Error && e.message ? e.message : "Address search isn't available. Choose your district below.");
        })
        .finally(() => { if (id === latest.current) setBusy(false); });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const choose = (text: string) => {
    onAddress(text);
    setQuery("");
    setSuggestions([]);
    session.current = sessionToken();
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: t.border, borderRadius: 12, paddingHorizontal: 12, backgroundColor: t.surface }}>
        <Ionicons name="search" size={16} color={t.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search a neighbourhood, MRT or address"
          placeholderTextColor={t.muted}
          accessibilityLabel="Search Singapore locations"
          autoCorrect={false}
          autoCapitalize="none"
          style={{ flex: 1, paddingVertical: 12, color: t.text, fontSize: 15 }}
        />
        {busy && <ActivityIndicator size="small" color={t.muted} />}
      </View>
      {suggestions.length > 0 && (
        <View accessibilityRole="list" style={{ borderWidth: 1, borderColor: t.border, borderRadius: 12, overflow: "hidden", backgroundColor: t.surface }}>
          {suggestions.map((s, i) => (
            <Touchable key={s} accessibilityRole="button" accessibilityLabel={`Use ${s}`} onPress={() => choose(s)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
              <Ionicons name="location-outline" size={16} color={t.muted} />
              <Text style={{ color: t.text, flex: 1, lineHeight: 20 }} numberOfLines={2}>{s}</Text>
            </Touchable>
          ))}
        </View>
      )}
      {!!error && <Text accessibilityRole="alert" style={{ color: t.red, lineHeight: 20 }}>{error}</Text>}
      {!!address && <Text style={{ color: t.violet, fontWeight: "600", lineHeight: 22 }}>{address}</Text>}
      <Text style={{ color: t.muted, fontSize: 12, lineHeight: 18 }}>
        Searches go through WIBEZ to Google and are not stored. The address you pick is saved only on this device.
      </Text>
    </View>
  );
}
