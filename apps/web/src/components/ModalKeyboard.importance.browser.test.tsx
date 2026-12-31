/* oxlint-disable t3code/require-disposable-render -- These fixtures reset synthetic globals and any mounted root together in teardown to exercise keyboard and focus lifetimes. */
import { act, type ReactNode } from "react";
import { GTProvider, getTranslationsSnapshot } from "gt-react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useModalKeyboardStore } from "../modalKeyboardStore";
import { captureModalReturnFocus, modalPickerFinalFocus } from "../modalKeyboardDom";
import { useSessionImportanceStore } from "../customizations/huy/sessionImportance";
import { ModalKeyboard } from "./ModalKeyboard";
import { dispatchTimelineCommand } from "../customizations/huy/useHuyChatIntegration";
import { ComposerHandleContext } from "../composerHandleContext";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { WorkingSessionGrid } from "../customizations/huy/BalancedWorkingSessions";
import { registerAppCommands } from "../appCommands";
import { CustomSnoozeDialogHost } from "./LazyRootDialogs";
import {
  createThreadSnoozeCommand,
  resolveThreadSnoozeTarget,
} from "../customizations/huy/threadSnoozeCommand";

vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => DEFAULT_RESOLVED_KEYBINDINGS,
}));
vi.mock("../state/server", () => ({ primaryServerKeybindingsAtom: null }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useLocation: () => "/env/open",
  useParams: () => ({ environmentId: "env", threadId: "open" }),
}));
vi.mock("../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { modalKeyboardEnabled: boolean }) => unknown) =>
    select({ modalKeyboardEnabled: true }),
  updateClientSettings: vi.fn(),
  getClientSettings: () => ({ modalKeyboardEnabled: true }),
}));
vi.mock("./ui/sidebar", () => ({
  useSidebar: () => ({
    open: false,
    openMobile: false,
    isMobile: false,
    setOpen: vi.fn(),
    setOpenMobile: vi.fn(),
    toggleSidebar: vi.fn(),
  }),
}));
vi.mock("../customizations/huy/useHuyChatIntegration", () => ({
  dispatchTimelineCommand: vi.fn(),
}));
vi.mock("../customizations/huy/flowSessionInspection", () => ({ escapeToFlowOverview: vi.fn() }));

let root: Root;
let host: HTMLDivElement;
const openKey = scopedThreadKey(scopeThreadRef(EnvironmentId.make("env"), ThreadId.make("open")));

beforeEach(async () => {
  await getTranslationsSnapshot("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  useSessionImportanceStore.setState({ keys: new Set() });
  useModalKeyboardStore.setState(useModalKeyboardStore.getInitialState(), true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
function render(node: ReactNode) {
  root.render(<GTProvider locale="en">{node}</GTProvider>);
}
afterEach(async () => {
  await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function ReorderingPreviews() {
  const flagged = useSessionImportanceStore((state) => state.keys.has("env:focused"));
  // Move the selected card from the second row to the first; the grid remounts both keyed rows.
  const ids = flagged ? ["focused", "a", "b", "c", "d", "f"] : ["a", "b", "c", "d", "focused", "f"];
  return (
    <main data-modal-surface="conversation" data-modal-grid="working-sessions" tabIndex={-1}>
      <WorkingSessionGrid>
        {ids.map((id) => (
          <button
            key={id}
            data-modal-item=""
            data-modal-key={`env:${id}`}
            data-flow-session-key={`env:${id}`}
            data-flow-session-name={id}
          >
            {id}
          </button>
        ))}
      </WorkingSessionGrid>
      <ModalKeyboard hasThread={false} workingSessionGrid />
    </main>
  );
}

it("keeps the selected preview focused when flagging and unflagging move it between grid rows", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const rect = { top: 0, bottom: 400, left: 0, right: 1200, width: 1200, height: 400 } as DOMRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    rect,
  ] as unknown as DOMRectList);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  await act(() => render(<ReorderingPreviews />));
  const selected = () => host.querySelector<HTMLButtonElement>('[data-modal-key="env:focused"]')!;
  const original = selected();
  await act(() => original.focus());
  await press("t");
  await press("f");
  expect(original.isConnected).toBe(false);
  expect(document.activeElement).toBe(selected());
  expect(useModalKeyboardStore.getState().bookmarks.conversation?.key).toBe("env:focused");
  await press("t");
  await press("f");
  expect(useSessionImportanceStore.getState().keys.size).toBe(0);
  expect(document.activeElement).toBe(selected());
});

async function press(key: string, repeat = false) {
  await act(() => {
    (document.activeElement ?? window).dispatchEvent(
      new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true }),
    );
  });
}

it("opens the quick snooze duration dialog with s on a focused Flow preview", async () => {
  vi.setSystemTime(new Date("2026-10-14T03:00:00.000Z"));
  const focusedRef = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("focused"));
  const focusedKey = scopedThreadKey(focusedRef);
  const threads = new Map([
    [
      focusedKey,
      {
        id: focusedRef.threadId,
        environmentId: focusedRef.environmentId,
        title: "Focused session",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
      },
    ],
    [
      openKey,
      {
        id: ThreadId.make("open"),
        environmentId: EnvironmentId.make("env"),
        title: "Underlying route",
        hasPendingApprovals: false,
        hasPendingUserInput: false,
      },
    ],
  ]);
  const snooze = vi.fn();
  const grid = document.createElement("main");
  grid.setAttribute("data-modal-surface", "conversation");
  grid.setAttribute("data-modal-grid", "working-sessions");
  grid.innerHTML = `<button data-modal-item data-modal-key="${focusedKey}" data-flow-session-key="${focusedKey}" data-flow-session-name="Focused session">Focused session</button>`;
  document.body.append(grid);
  const unregister = registerAppCommands(
    createThreadSnoozeCommand({
      readTarget: () => resolveThreadSnoozeTarget(threads, openKey),
      supportsSnooze: () => true,
      snooze,
      unsnooze: vi.fn(),
    }),
  );
  try {
    await act(() =>
      render(
        <>
          <ModalKeyboard hasThread={false} workingSessionGrid />
          <CustomSnoozeDialogHost />
        </>,
      ),
    );
    await act(() => grid.querySelector("button")!.focus());
    await press("s");
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')?.textContent ?? "").toContain(
        "Snooze thread",
      );
    });
    const input = document.querySelector<HTMLInputElement>(
      'input[placeholder="30s, 15m, 24h, 2d, or 15"]',
    );
    expect(input).not.toBeNull();
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "15m");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() =>
      document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click(),
    );
    expect(snooze).toHaveBeenCalledExactlyOnceWith(focusedRef, {
      snoozedUntil: "2026-10-14T03:15:00.000Z",
    });
  } finally {
    unregister();
  }
});

it.each(["flow", "grid"])(
  "flags the focused %s session without navigating and toggles it back",
  async (surface) => {
    const navigation = document.createElement("main");
    navigation.setAttribute("data-modal-surface", surface === "flow" ? "flow" : "conversation");
    if (surface === "grid") navigation.setAttribute("data-modal-grid", "working-sessions");
    navigation.innerHTML =
      '<button data-flow-session-key="env:focused" data-flow-session-name="Focused session">Session</button>';
    document.body.append(navigation);
    await act(() =>
      render(<ModalKeyboard hasThread={false} workingSessionGrid={surface === "grid"} />),
    );
    const card = navigation.querySelector("button")!;
    await act(() => card.focus());
    await press("t");
    await press("f");
    expect([...useSessionImportanceStore.getState().keys]).toEqual(["env:focused"]);
    expect(document.activeElement).toBe(card);
    expect(useModalKeyboardStore.getState().feedback).toBe("Marked important: Focused session");
    await press("f", true);
    expect(useSessionImportanceStore.getState().keys.has("env:focused")).toBe(true);
    await press("t");
    await press("f");
    expect(useSessionImportanceStore.getState().keys.size).toBe(0);
    expect(useModalKeyboardStore.getState().feedback).toBe(
      "Removed important flag: Focused session",
    );
  },
);

it("flags the open thread from a conversation and leaves editing keys alone", async () => {
  useModalKeyboardStore.setState({
    threadContext: {
      title: "Open session",
      isServer: true,
      isGitRepo: false,
      hasProject: true,
      canPin: false,
      pinned: false,
      canSettle: false,
      settled: false,
      rightOpen: false,
      maximized: false,
      canMaximize: false,
      terminalOpen: false,
      question: "none",
    },
  });
  await act(() => render(<ModalKeyboard hasThread />));
  await press("t");
  await press("f");
  expect(useSessionImportanceStore.getState().keys.has(openKey)).toBe(true);
  const input = document.createElement("input");
  document.body.append(input);
  await act(() => input.focus());
  await press("t");
  await press("f");
  expect(useSessionImportanceStore.getState().keys.has(openKey)).toBe(true);
  expect(useModalKeyboardStore.getState().pending).toEqual([]);
});

it("routes Space, Shift+Space and Enter to voice only in the conversation", async () => {
  const keys: string[] = [];
  const composer = {
    handleVoiceKey(event: KeyboardEvent) {
      keys.push(event.shiftKey && event.key === " " ? "Shift+Space" : event.key);
      event.preventDefault();
      return true;
    },
  } as ChatComposerHandle;
  await act(() =>
    render(
      <ComposerHandleContext value={{ current: composer }}>
        <ModalKeyboard hasThread />
        <main data-modal-surface="conversation" tabIndex={-1}>
          <div data-assistant-citation-source="answer" tabIndex={-1}>
            <p data-reading-cursor="">Answer text</p>
            <button type="button">Copy</button>
          </div>
        </main>
        <textarea />
      </ComposerHandleContext>,
    ),
  );
  await act(() => host.querySelector("main")!.focus());
  await press(" ");
  await press("Enter");
  expect(keys).toEqual([" ", "Enter"]);
  keys.length = 0;
  const answer = host.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
  await act(() => answer.focus());
  await press("?");
  expect(host.querySelector('[data-modal-command="Space"]')?.textContent).toContain(
    "Tap again or release a hold to send",
  );
  expect(host.querySelector('[data-modal-command="Shift+Space"]')?.textContent).toContain(
    "Record and review before sending",
  );
  await press("?");
  vi.mocked(dispatchTimelineCommand).mockClear();
  await press("j");
  await press(" ");
  await press("Enter");
  await act(() => {
    const shifted = new KeyboardEvent("keydown", {
      key: " ",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement!.dispatchEvent(shifted);
    expect(shifted.defaultPrevented).toBe(true);
  });
  await press("k");
  await act(() => host.querySelector("button")!.focus());
  await press(" ");
  await act(() => answer.focus());
  expect(vi.mocked(dispatchTimelineCommand).mock.calls).toEqual([["next"], ["previous"]]);
  expect(keys).toEqual([" ", "Enter", "Shift+Space"]);
  await press("w");
  await press(" ");
  await act(() => host.querySelector("textarea")!.focus());
  await press(" ");
  await press("Enter");
  expect(keys).toEqual([" ", "Enter", "Shift+Space"]);
});

it("does not flag the underlying route from an empty grid", async () => {
  const grid = document.createElement("main");
  grid.setAttribute("data-modal-grid", "working-sessions");
  grid.tabIndex = -1;
  document.body.append(grid);
  await act(() => render(<ModalKeyboard hasThread={false} workingSessionGrid />));
  await act(() => grid.focus());
  await press("t");
  await press("f");
  expect(useSessionImportanceStore.getState().keys.size).toBe(0);
  expect(useModalKeyboardStore.getState().feedback).toBe(
    "Focus a Flow session or open a thread first",
  );
});

it("does not flag the open thread when the bench's more control has focus", async () => {
  useModalKeyboardStore.setState({
    threadContext: {
      title: "Open session",
      isServer: true,
      isGitRepo: false,
      hasProject: true,
      canPin: false,
      pinned: false,
      canSettle: false,
      settled: false,
      rightOpen: false,
      maximized: false,
      canMaximize: false,
      terminalOpen: false,
      question: "none",
    },
  });
  const bar = document.createElement("section");
  bar.setAttribute("data-modal-surface", "flow");
  bar.innerHTML = '<button data-flow-card data-modal-key="flow-bench-more">+3 more</button>';
  document.body.append(bar);
  await act(() => render(<ModalKeyboard hasThread />));
  await act(() => bar.querySelector("button")!.focus());
  await press("t");
  await press("f");
  expect(useSessionImportanceStore.getState().keys.size).toBe(0);
  expect(useModalKeyboardStore.getState().feedback).toBe(
    "Focus a Flow session or open a thread first",
  );
});

it("returns a pointer-opened model picker to the latest Normal-mode surface", async () => {
  await act(() =>
    render(
      <>
        <ModalKeyboard hasThread />
        <button data-modal-surface="rightPanel" data-testid="previous">
          Previous control
        </button>
        <main data-modal-surface="conversation" tabIndex={-1} />
        <button data-chat-provider-model-picker="true">Model</button>
      </>,
    ),
  );
  const previous = host.querySelector<HTMLElement>('[data-testid="previous"]')!;
  const conversation = host.querySelector<HTMLElement>("main")!;
  const trigger = host.querySelector<HTMLElement>("[data-chat-provider-model-picker]")!;
  await act(() => {
    previous.focus();
    captureModalReturnFocus(previous);
    conversation.focus();
    trigger.focus();
  });
  const popup = document.createElement("div");
  popup.setAttribute("role", "dialog");
  popup.innerHTML = '<input aria-label="Model search" />';
  document.body.append(popup);
  await act(() => popup.querySelector("input")!.focus());
  await act(() => {
    modalPickerFinalFocus(true);
    popup.remove();
  });
  expect(document.activeElement).toBe(conversation);
  expect(useModalKeyboardStore.getState().mode).toBe("normal");
});
