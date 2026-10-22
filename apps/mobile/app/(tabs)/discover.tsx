import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { router, type Href } from "expo-router";
import { useIsFocused } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import * as Speech from "expo-speech";
import * as Crypto from "expo-crypto";
import type { AssistantConversation, AssistantThread } from "@wibez/core";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { assistantReferencePath } from "@/lib/assistant-links";
import { useDictation } from "@/lib/use-dictation";
import { useReducedMotion } from "@/lib/motion";
import { AssistantOrb, type AssistantState } from "@/components/assistant-orb";
import { ElectricBackground } from "@/components/electric-background";
import { AssistantActionReview } from "@/components/assistant-action";
import { useAssistantStyles } from "@/components/assistant-design";
import { Button, ErrorNotice, FadeIn, Touchable } from "@/components/ui";
import { useTheme } from "@/components/theme";
const prompts = [
  { icon: "sunny-outline", title: "My day", text: "What plans do I have coming up?" },
  { icon: "chatbubbles-outline", title: "Catch up", text: "Summarise recent planning in my selected chats. Point out decisions still needed." },
  { icon: "sparkles-outline", title: "Make a plan", text: "Suggest a Singapore activity for my selected group. Draft a proposal for me to review." },
  { icon: "wallet-outline", title: "Balances", text: "Show my group balances and pending payments." },
] as const;
const empty: AssistantThread = { messages: [], actions: [], generating: false, generation_error: null };

export default function AssistantScreen() {
  const { t } = useTheme(), s = useAssistantStyles(), focused = useIsFocused(), reduced = useReducedMotion();
  const overview = useApi(() => api.assistant.overview());
  const [conversation, setConversation] = useState<AssistantConversation | null>(null);
  const [thread, setThread] = useState<AssistantThread>(empty), [text, setText] = useState("");
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [voiceNoticeOpen, setVoiceNoticeOpen] = useState(false), voiceConsent = useRef(false);
  const [contextOpen, setContextOpen] = useState(false), [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<AssistantConversation[]>([]);
  const [busy, setBusy] = useState(false), [opening, setOpening] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const nonce = useRef<{ text: string; value: string } | null>(null), submitting = useRef(false), generation = useRef(0), scroll = useRef<ScrollView>(null);
  const speechGeneration = useRef(0), speechLevel = useRef(new Animated.Value(0)).current;
  const voice = useDictation(setText, setError), cancelDictation = voice.cancel;
  const stopReading = useCallback(() => { speechGeneration.current++; speechLevel.stopAnimation(); speechLevel.setValue(0); setSpeakingId(null); void Speech.stop(); }, [speechLevel]);
  const working = busy || thread.generating;
  const recording = voice.status !== "off";
  const state: AssistantState = recording ? "listening" : working ? "thinking" : speakingId ? "speaking" : "ready";
  useEffect(() => { if (!focused) { stopReading(); cancelDictation(); setSpeakingId(null); } return () => { stopReading(); cancelDictation(); }; }, [focused, stopReading, cancelDictation]);
  useEffect(() => () => { generation.current += 1; }, []);
  useEffect(() => onSessionChange(() => {
    generation.current += 1; setConversation(null); setThread(empty); setSelectedGroups([]);
    setText(""); setHistory([]); setHistoryOpen(false); setContextOpen(false); setVoiceNoticeOpen(false); voiceConsent.current = false; setError(null); nonce.current = null;
    submitting.current = false; setBusy(false); setOpening(false);
    cancelDictation();
    speechGeneration.current++; void Speech.stop(); setSpeakingId(null);
  }), [cancelDictation]);
  useEffect(() => {
    if (!conversation || !focused) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const selected = generation.current;
    const poll = async () => {
      try {
        const result = await api.assistant.messages(conversation.id);
        if (cancelled || selected !== generation.current) return;
        setThread(result);
        if (result.generation_error) setError(result.generation_error);
        if (result.generating) timer = setTimeout(poll, 1800);
      } catch (e) { if (!cancelled && selected === generation.current) { setError(e instanceof Error ? e.message : "Could not refresh the conversation."); timer = setTimeout(poll, 6000); } }
    };
    if (thread.generating) timer = setTimeout(poll, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [conversation, focused, thread.generating]);
  async function send(content = text) {
    if (!content.trim() || submitting.current || thread.generating) return;
    submitting.current = true; setBusy(true); setError(null); speechGeneration.current++; void Speech.stop(); setSpeakingId(null);
    const currentGeneration = generation.current;
    try {
      let current = conversation;
      if (!current) { current = await api.assistant.createConversation({ title: content.slice(0, 70) }); if (generation.current !== currentGeneration) return; setConversation(current); }
      const signature = `${current.id}:${content}:${selectedGroups.join(",")}`;
      if (nonce.current?.text !== signature) nonce.current = { text: signature, value: Crypto.randomUUID() };
      const result = await api.assistant.send(current.id, { content: content.trim(), group_ids: selectedGroups, client_nonce: nonce.current.value });
      if (generation.current !== currentGeneration) return;
      setThread(result); setText(""); nonce.current = null; void overview.reload();
      setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50);
    } catch (e) { if (generation.current === currentGeneration) setError(e instanceof Error ? e.message : "Could not reach your assistant. Your message is still here."); }
    finally { if (generation.current === currentGeneration) { submitting.current = false; setBusy(false); } }
  }
  async function showHistory() {
    const currentGeneration = generation.current;
    setOpening(true); setError(null);
    try { const conversations = await api.assistant.conversations(); if (currentGeneration !== generation.current) return; setHistory(conversations); setHistoryOpen(true); }
    catch (e) { if (currentGeneration === generation.current) setError(e instanceof Error ? e.message : "Could not load conversations."); }
    finally { if (currentGeneration === generation.current) setOpening(false); }
  }
  async function open(item: AssistantConversation) {
    if (busy) return; setOpening(true);
    const currentGeneration = ++generation.current;
    try { const result = await api.assistant.messages(item.id); if (currentGeneration !== generation.current) return; stopReading(); setSpeakingId(null); setConversation(item); setThread(result); setHistoryOpen(false); setError(null); }
    catch (e) { if (currentGeneration === generation.current) setError(e instanceof Error ? e.message : "Could not open that conversation."); }
    finally { if (currentGeneration === generation.current) setOpening(false); }
  }
  async function readAloud(id: string, content: string) {
    cancelDictation();
    const current = ++speechGeneration.current;
    try {
      await Speech.stop();
      if (current !== speechGeneration.current) return;
      if (speakingId === id) { setSpeakingId(null); return; }
      setSpeakingId(id);
      const limit = Math.min(3000, Speech.maxSpeechInputLength);
      const chunks: string[] = []; let chunk = "";
      for (const character of content) { if (chunk.length + character.length > limit) { chunks.push(chunk); chunk = ""; } chunk += character; }
      if (chunk) chunks.push(chunk);
      const finish = () => { if (current === speechGeneration.current) { setSpeakingId(null); speechLevel.stopAnimation(); speechLevel.setValue(0); } };
      const pulse = () => { if (current !== speechGeneration.current) return; speechLevel.stopAnimation(); Animated.sequence([Animated.timing(speechLevel, { toValue: .8, duration: 85, useNativeDriver: true }), Animated.timing(speechLevel, { toValue: .12, duration: 220, useNativeDriver: true })]).start(); };
      const speak = (index: number) => {
        if (current !== speechGeneration.current) return;
        if (!chunks[index]) { finish(); return; }
        Speech.speak(chunks[index], { language: "en-SG", rate: .96, onStart: pulse, onBoundary: pulse, onDone: () => speak(index + 1), onStopped: finish, onError: () => { finish(); if (current === speechGeneration.current) setError("Read aloud is unavailable on this device."); } });
      };
      speak(0);
    } catch { if (current === speechGeneration.current) { setSpeakingId(null); setError("Read aloud is unavailable on this device."); } }
  }
  const o = overview.data;
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ElectricBackground />
    <View style={s.header}>
      <Text style={[s.title, { flex: 1 }]}>W Assistant</Text>
      {!!thread.messages.length && <Touchable accessibilityLabel="New conversation" disabled={working || recording} onPress={() => { stopReading(); generation.current++; setConversation(null); setThread(empty); nonce.current = null; setError(null); }} style={s.icon}><Ionicons name="add-outline" size={23} color={t.text} /></Touchable>}
      <Touchable accessibilityLabel="Conversation history" disabled={opening || working || recording} onPress={() => void showHistory()} style={s.icon}><Ionicons name="time-outline" size={22} color={t.muted} /></Touchable>
      <Touchable accessibilityLabel="Assistant settings and calendar" onPress={() => router.push("/settings/assistant")} style={s.icon}><Ionicons name="options-outline" size={22} color={t.muted} /></Touchable>
    </View>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, !thread.messages.length && s.emptyContent]} refreshControl={<RefreshControl refreshing={overview.loading} onRefresh={overview.reload} tintColor={t.blue} />}>
      <View style={[s.hero, !!thread.messages.length && !recording && s.compactHero]}>
        <AssistantOrb state={state} focused={focused} level={recording ? voice.level : speechLevel} compact={!!thread.messages.length && !recording} />
        {!thread.messages.length && !recording && <><Text style={s.greeting}>Hi{o?.display_name ? `, ${o.display_name.split(" ")[0]}` : ""}.</Text><Text style={s.heroCopy}>What would you like to do?</Text></>}
        {recording && <Text style={s.heroCopy}>{voice.status === "starting" ? "Opening microphone…" : "Speak, then tap stop."}</Text>}
      </View>
      {overview.error && <ErrorNotice message={overview.error} onRetry={overview.reload} />}
      {!thread.messages.length && !recording && <View style={s.promptGrid}>{prompts.map(p => <Touchable surfaceFeedback key={p.title} disabled={working} onPress={() => { setText(p.text); if ((p.title === "Catch up" || p.title === "Make a plan") && !selectedGroups.length) setContextOpen(true); }} style={s.prompt}><Ionicons name={p.icon} size={16} color={t.blue} /><Text style={s.promptText}>{p.title}</Text></Touchable>)}</View>}
      {thread.messages.map((message) => <FadeIn key={message.id}><View style={[s.message, message.role === "user" && s.myMessage]}><View style={s.row}><Text style={[s.cardLabel, { flex: 1 }]}>{message.role === "user" ? "YOU" : "W ASSISTANT"}</Text>{message.role === "assistant" && <Touchable accessibilityLabel={speakingId === message.id ? "Stop reading" : "Read reply aloud"} onPress={() => readAloud(message.id, message.content)} style={s.smallIcon}><Ionicons name={speakingId === message.id ? "stop-circle-outline" : "volume-medium-outline"} size={22} color={t.blue} /></Touchable>}</View><Text selectable style={s.messageText}>{message.content}</Text>{!!message.references.length && <View style={s.references}>{message.references.map((ref, index) => { const path = assistantReferencePath(ref); return path ? <Touchable key={`${ref.kind}:${ref.id}:${index}`} onPress={() => router.push(path as Href)} style={s.reference}><Ionicons name="link-outline" size={15} color={t.blue} /><Text style={s.referenceText}>{ref.label}</Text></Touchable> : null; })}</View>}</View></FadeIn>)}
      {thread.actions.map((action) => <AssistantActionReview key={action.id} groups={o?.groups} action={action} onChange={(updated) => { setThread((current) => ({ ...current, actions: current.actions.map((item) => item.id === updated.id ? updated : item) })); void overview.reload(); }} />)}
      {working && <View style={s.row} accessibilityLiveRegion="polite"><ActivityIndicator color={t.blue} /><Text style={s.secondary}>Thinking…</Text></View>}
      {error && <ErrorNotice message={error} onRetry={() => setError(null)} />}
    </ScrollView>
    <View style={s.composerWrap}>
      <View style={s.composerMeta}>
        <Touchable accessibilityLabel="Choose group context" accessibilityHint="Only selected chats are shared with the assistant" onPress={() => setContextOpen(true)} style={s.context}><Ionicons name="people-outline" size={16} color={t.blue} /><Text style={s.contextLabel}>{selectedGroups.length ? `${selectedGroups.length} selected chats` : "Add chat context"}</Text><Ionicons name="chevron-down" size={12} color={t.muted} /></Touchable>
        {o && !o.provider.configured && <Touchable accessibilityLabel="AI not connected. Open assistant settings" onPress={() => router.push("/settings/assistant")} style={s.connection}><View style={s.offlineDot} /><Text style={s.contextLabel}>AI not connected</Text></Touchable>}
      </View>
      <View style={[s.composer, recording && { borderColor: t.blue }]}>
        <TextInput accessibilityLabel="Message your assistant" style={s.input} placeholder={recording ? "Listening…" : "Message W…"} placeholderTextColor={t.muted} value={text} onChangeText={setText} multiline maxLength={4000} editable={!working && !recording} />
        <Touchable accessibilityLabel={recording ? "Stop dictation" : "Dictate a message"} accessibilityHint="Speech fills your draft. Review it before sending." disabled={working} onPress={() => { if (recording) { voice.stop(); return; } if (!voiceConsent.current) { setVoiceNoticeOpen(true); return; } stopReading(); setSpeakingId(null); setError(null); scroll.current?.scrollTo({ y: 0, animated: !reduced }); voice.start(text); }} style={[s.mic, recording && { backgroundColor: t.blueSoft }]}><Ionicons name={recording ? "stop" : "mic-outline"} size={22} color={recording ? t.blue : t.text} /></Touchable>
        <Touchable accessibilityLabel="Send to assistant" disabled={working || recording || !text.trim() || !o?.provider.configured} onPress={() => void send()} style={s.send}>{working ? <ActivityIndicator color={t.bg} /> : <Ionicons name="arrow-up" size={23} color={t.bg} />}</Touchable>
      </View>
      <Text style={s.privacyNote}>{recording ? "Review the transcript before sending." : "Private chat · Review actions before applying"}</Text>
    </View>
    <Modal visible={voiceNoticeOpen} transparent animationType={reduced ? "none" : "slide"} onRequestClose={() => setVoiceNoticeOpen(false)}><View style={s.backdrop}><View style={s.sheet}><Text style={s.section}>Voice input</Text><Text style={s.secondary}>Your device’s speech service converts audio to text and may process it online. Review the text before you send it.</Text><Button label="Start dictation" onPress={() => { voiceConsent.current = true; setVoiceNoticeOpen(false); stopReading(); setSpeakingId(null); setError(null); scroll.current?.scrollTo({ y: 0, animated: !reduced }); voice.start(text); }} /><Button label="Cancel" variant="ghost" onPress={() => setVoiceNoticeOpen(false)} /></View></View></Modal>
    <Modal visible={contextOpen} transparent animationType={reduced ? "none" : "slide"} onRequestClose={() => setContextOpen(false)}><View style={s.backdrop}><View style={s.sheet}><Text style={s.section}>Chat context</Text><Text style={s.secondary}>Select up to 3 chats. Recent relevant messages go to the AI provider. Group AI access must be on. You approve any posts or plan changes.</Text><ScrollView style={{ maxHeight: 330 }}>{o?.groups.map((g) => <Touchable key={g.id} disabled={!g.host_enabled || working || (!selectedGroups.includes(g.id) && selectedGroups.length >= 3)} onPress={() => setSelectedGroups((selected) => selected.includes(g.id) ? selected.filter((id) => id !== g.id) : [...selected, g.id])} style={s.groupRow}><Ionicons name={selectedGroups.includes(g.id) ? "checkbox" : "square-outline"} color={g.host_enabled ? t.blue : t.dim} size={25} /><View style={{ flex: 1 }}><Text style={s.name}>{g.name}</Text><Text style={s.secondary}>{g.host_enabled ? "AI access enabled" : "AI access off in this group"}</Text></View></Touchable>)}{!o?.groups.length && <Text style={s.secondary}>Join a group to use chat context.</Text>}</ScrollView><Button label="Done" onPress={() => setContextOpen(false)} /></View></View></Modal>
    <Modal visible={historyOpen} transparent animationType={reduced ? "none" : "slide"} onRequestClose={() => setHistoryOpen(false)}><View style={s.backdrop}><View style={s.sheet}><Text style={s.section}>Conversations</Text><ScrollView style={{ maxHeight: 400 }}>{history.map((item) => <View key={item.id} style={s.row}><View style={{ flex: 1 }}><Touchable disabled={opening} onPress={() => void open(item)} style={s.groupRow}><Text style={s.name}>{item.title}</Text></Touchable></View><Touchable accessibilityLabel={`Delete conversation ${item.title}`} disabled={opening} onPress={async () => { const currentGeneration = generation.current; setOpening(true); try { await api.assistant.deleteConversation(item.id); if (currentGeneration !== generation.current) return; setHistory((old) => old.filter((entry) => entry.id !== item.id)); if (conversation?.id === item.id) { setConversation(null); setThread(empty); } } catch (e) { if (currentGeneration === generation.current) setError(e instanceof Error ? e.message : "Could not delete conversation."); } finally { if (currentGeneration === generation.current) setOpening(false); } }} style={s.icon}><Ionicons name="trash-outline" size={20} color={t.red} /></Touchable></View>)}{!history.length && <Text style={s.secondary}>Conversations will appear here.</Text>}</ScrollView><Button label="Close" variant="secondary" onPress={() => setHistoryOpen(false)} /></View></View></Modal>
  </KeyboardAvoidingView>;
}
