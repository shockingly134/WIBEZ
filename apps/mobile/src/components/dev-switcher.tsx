import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { DEV_AUTH_ENABLED, api, currentDevUser, setDevUser } from "@/lib/session";
import { Avatar, Card } from "./ui";
import { makeStyles, space, type, useTheme } from "./theme";

type SeededUser = { id: string; display_name: string; wibez_score: number };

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
    // The seeded users are reachable through any authenticated call; the queue
    // console's own listing is admin-only, so this uses the group it can see.
    void api.listGroups()
      .then(async (groups) => {
        if (groups.length === 0) return;
        const members = await api.listMembers(groups[0]!.id);
        setUsers(members.map((m) => ({
          id: m.user_id, display_name: m.display_name, wibez_score: m.wibez_score,
        })));
      })
      .catch(() => undefined);
  }, []);

  if (!DEV_AUTH_ENABLED) return null;

  return (
    <Card tone="amber" style={{ gap: space.md }}>
      <Text style={styles.title}>Dev: become someone else</Text>
      <Text style={styles.body}>
        Development builds only. Never present in a release build.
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
            <Text style={[styles.rowText, current === u.id && { color: t.amber }]}>
              {u.display_name}
            </Text>
          </View>
          <Text style={styles.meta}>Wibez {u.wibez_score}</Text>
        </Pressable>
      ))}
      {users.length === 0 && (
        <Text style={styles.body}>
          Run `pnpm db:seed` and set EXPO_PUBLIC_DEV_USER_ID to a seeded id.
        </Text>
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
