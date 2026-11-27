import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const state = vi.hoisted(() => ({ phase: "generating", buttons: [] as { label: string; onPress: () => void }[], back: vi.fn(), dismissTo: vi.fn() }));
vi.mock("react-native", () => {
  const element = ({ children }: { children?: React.ReactNode }) => createElement("div", null, children);
  return { View: element, Text: element, ScrollView: element, KeyboardAvoidingView: element, TextInput: () => null, Platform: { OS: "web" }, AccessibilityInfo: {} };
});
vi.mock("expo-router", () => ({ router: { back: state.back, dismissTo: state.dismissTo }, useLocalSearchParams: () => ({ id: "test" }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@/lib/session", () => ({ api: {} }));
vi.mock("@/lib/dialog", () => ({ confirmAction: vi.fn() }));
vi.mock("@/components/share-note", () => ({ ShareNote: () => null }));
vi.mock("@/lib/use-suggestion-set", () => ({ useSuggestionPolling: () => ({ set: { id: "test", group_id: "group", status: "generating", generating_version: 1, current_version: 0, suggestions: [], is_creator: true, refinements_left: 5 }, stop: null }) }));
vi.mock("@/lib/plan-suggestions", async importOriginal => ({ ...await importOriginal<object>(), phaseOf: () => state.phase, permissionsFor: () => ({}), visibleOptions: () => [], lastRefineError: () => null }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ t: {} }), makeStyles: () => () => ({}), type: {}, radius: {}, space: {} }));
vi.mock("@/components/suggestion-parts", () => ({ ByW: () => null, GeneratingMark: () => null, Inline: "div", OptionBody: () => null }));
vi.mock("@/components/ui", () => ({ Screen: "main", Card: "div", Loading: () => null, Touchable: "button", Button: (props: { label: string; onPress: () => void }) => { state.buttons.push(props); return createElement("button", null, props.label); } }));
import Suggestions from "../../app/suggestions/[id]";
it("Stop waiting returns to the composer without relying on browser history", () => {
  state.buttons = []; state.phase = "generating";
  renderToStaticMarkup(createElement(Suggestions));
  state.buttons.find(b => b.label === "Stop waiting")!.onPress();
  expect(state.dismissTo).toHaveBeenCalledWith("/groups/group/plan");
  expect(state.back).not.toHaveBeenCalled();
});

it("Back to chat returns to the conversation rather than the composer", () => {
  state.buttons = []; state.phase = "shared"; state.dismissTo.mockClear();
  renderToStaticMarkup(createElement(Suggestions));
  state.buttons.find(b => b.label === "Back to chat")!.onPress();
  expect(state.dismissTo).toHaveBeenCalledWith("/groups/group/chat");
});
