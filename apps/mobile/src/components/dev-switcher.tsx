import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { DEV_AUTH_ENABLED, api, currentDevUser, setDevUser } from "@/lib/session";
import { Avatar, Card } from "./ui";
import { makeStyles, space, type, useTheme } from "./theme";

type SeededUser = {
  id: string; display_name: string; email: string | null;
  role: string; wibez_score: number; group_count: number;
};

/**
 * Dev-only account switcher — CLAUDE.md rule 11.
 *
 * Renders nothing at all unless `DEV_AUTH_ENABLED`, which needs both `__DEV__`
 * and the env flag. `apps/mobile/src/lib/__tests__/dev-switcher.test.ts` proves
 * it cannot ship, and the API applies the same two-part check on its side.
 */
export function DevAccountSwitcher() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const [users, setUsers] = useState<SeededUser[]>([]);
  const [current, setCurrent] = useState<string | null>(currentDevUser());

  useEffect(() => {
    if (!DEV_AUTH_ENABLED) return;
    // Every seeded account, from the development-only listing. This used to
    // read the members of whichever group you happened to be in, so it was
    // empty for anybody in no groups — the admin, most obviously — and could
    // never show somebody you had not already met.
    void api.devUsers().then(setUsers).catch(() => undefined);
  }, []);

  if (!DEV_AUTH_ENABLED) return null;

  return (
    <Card tone="amber" style={{ gap: space.md }}>
      <Text style={styles.title}>Dev: become someone else</Text>
      <Text style={styles.body}>
        Tap somebody to become them. Signs you out of your own session first.
        Development builds only, never present in a release build.
      </Text>
      {users.map((u) => (
        <Pressable
          key={u.id}
          onPress={async () => {
            await setDevUser(u.id);
            setCurrent(u.id);
            router.replace("/(tabs)/groups");
          }}
          style={styles.row}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1 }}>
            <Avatar name={u.display_name} size={26} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowText, current === u.id && { color: t.amber }]}>
                {u.display_name}{u.role === "admin" ? " · admin" : ""}
              </Text>
              <Text style={styles.meta}>{u.email ?? "no email"}</Text>
            </View>
          </View>
          <Text style={styles.meta}>
            {u.group_count} {u.group_count === 1 ? "group" : "groups"}
          </Text>
        </Pressable>
      ))}
      {users.length === 0 && (
        <Text style={styles.body}>No accounts yet — run `pnpm db:seed`.</Text>
      )}
    </Card>
  );
}

const useStylesSheet = makeStyles((t) => ({
  title: { ...type.bodyMed, color: t.amber },
  body: { ...type.small, color: t.muted, lineHeight: 19 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowText: { ...type.small, color: t.text },
  meta: { ...type.micro, color: t.dim },
}));
