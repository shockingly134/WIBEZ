import { useState } from "react";
import { FlatList, Text, TextInput, View, Modal, ScrollView } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { confirmAction } from "@/lib/dialog";
import { useApi } from "@/lib/use-api";
import { Avatar, Button, ErrorNotice, ListSkeleton, Screen } from "@/components/ui";
import { makeStyles, space, type } from "@/components/theme";
import type { MemberWithScore } from "@wibez/core";

export default function MembersScreen() {
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const members = useApi(() => api.listMembers(id!), [id]);
  const group = useApi(() => api.getGroup(id!), [id]);
  const me = useApi(() => api.me(), []);
  const blocks = useApi(() => api.listBlocks(), []);
  const [selected, setSelected] = useState<MemberWithScore | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState("");
  const [reporting, setReporting] = useState(false);
  const refresh = async () => { await Promise.all([members.reload(), group.reload(), blocks.reload()]); };
  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); setSelected(null); setReporting(false); setDetail(""); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not complete that action"); }
    finally { setBusy(false); }
  }
  if (!members.data && members.loading) return <Screen><ListSkeleton rows={4} /></Screen>;
  if (members.error || group.error) return <Screen><ErrorNotice message={members.error ?? group.error!} onRetry={refresh} /></Screen>;
  const isOwner = group.data?.my_role === "owner";
  const isAdmin = group.data?.my_role === "admin";
  const blocked = selected && blocks.data?.some(b => b.user_id === selected.user_id);
  return <Screen>
    <FlatList data={members.data ?? []} keyExtractor={m => m.user_id}
      contentContainerStyle={{ padding: space.lg, gap: space.md }}
      ListHeaderComponent={<Text style={styles.hint}>Blocking hides each other&apos;s content and prevents new invites. Existing shared groups and expense records remain.</Text>}
      renderItem={({ item }) => <View style={styles.row}>
        <Avatar name={item.display_name} url={item.avatar_url} size={44} />
        <View style={{ flex: 1 }}><Text style={styles.name}>{item.display_name}</Text><Text style={styles.hint}>{item.role}</Text></View>
        {item.user_id !== me.data?.id && <Button label="Manage" variant="secondary" onPress={() => { setSelected(item); setError(null); setReporting(false); }} />}
      </View>} />
    <Modal transparent visible={!!selected} onRequestClose={() => setSelected(null)} animationType="fade">
      <View style={styles.backdrop}><ScrollView style={styles.modal} contentContainerStyle={{ padding: space.lg, gap: space.md }}>
        <Text style={styles.name}>{selected?.display_name}</Text>
        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {selected && isOwner && <>
          <Button disabled={busy} label={selected.role === "admin" ? "Make member" : "Make admin"} onPress={() => void act(() => api.setMemberRole(id!, selected.user_id, selected.role === "admin" ? "member" : "admin"))} />
          <Button disabled={busy} label="Transfer group ownership" variant="secondary" onPress={() => confirmAction("Transfer ownership?", `${selected.display_name} becomes owner. You remain an admin.`, () => act(() => api.transferGroup(id!, selected.user_id)), "Transfer")} />
        </>}
        {selected && (isOwner || (isAdmin && selected.role === "member")) && <Button disabled={busy} label="Remove from group" variant="danger" onPress={() => confirmAction("Remove member?", "Their past messages and expense records remain.", () => act(() => api.removeMember(id!, selected.user_id)), "Remove")} />}
        {selected && <Button disabled={busy} label={blocked ? "Unblock member" : "Block member"} variant="secondary" onPress={() => confirmAction(blocked ? "Unblock member?" : "Block member?", "Existing shared groups and money records remain. Blocking hides content and prevents joining each other's groups.", () => act(() => blocked ? api.unblock(selected.user_id) : api.block(selected.user_id)), blocked ? "Unblock" : "Block")} />}
        <Button disabled={busy} label="Report member" variant="secondary" onPress={() => setReporting(true)} />
        {reporting && selected && <>
          <Text style={styles.hint}>Describe the concern. Reports are visible to the moderation team.</Text>
          <TextInput accessibilityLabel="Report details" multiline maxLength={4000} value={detail} onChangeText={setDetail} style={styles.input} />
          <Button disabled={busy || !detail.trim()} label="Submit report" onPress={() => void act(() => api.report({ reported_user_id: selected.user_id, group_id: id!, reason: "other", detail: detail.trim() }))} />
        </>}
        <Button label="Close" variant="ghost" disabled={busy} onPress={() => setSelected(null)} />
      </ScrollView></View>
    </Modal>
  </Screen>;
}
const useStylesSheet = makeStyles(t => ({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: t.surface, borderRadius: 20, padding: space.md },
  name: { ...type.bodyMed, color: t.text }, hint: { ...type.small, color: t.muted },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.5)", justifyContent: "center", padding: space.lg },
  modal: { backgroundColor: t.surface, borderRadius: 20, maxHeight: "85%" },
  error: { ...type.small, color: t.red },
  input: { ...type.body, color: t.text, backgroundColor: t.surfaceAlt, padding: space.md, borderRadius: 12, minHeight: 100 },
}));
