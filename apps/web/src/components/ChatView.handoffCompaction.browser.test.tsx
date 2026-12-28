import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderSessionId,
  WS_METHODS,
  TurnItemId,
  EventId,
  type LiveVoiceInput,
  type LiveVoiceTarget,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Deferred from "effect/Deferred";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { createSilentAudioContext } from "~/speech/liveVoiceMeter";
import { liveVoiceAction, useLiveVoiceState } from "~/speech/liveVoiceState";
import { inspectFlowConversation, useFlowStore } from "~/flowStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AppRoot } from "~/AppRoot";
import { toastManager } from "./ui/toast";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  dispatchedCommands,
  answerRpc,
  installFakeEnvironment,
  publishThreadSnapshot,
  publishThreadEvent,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render, stubGlobal } from "../../test/render";

// These fixtures mount AppRoot without main.tsx's managed auth shell, even when
// the developer has configured T3 Connect in .env.local.
vi.mock(import("../cloud/publicConfig"), async (original) => ({
  ...(await original()),
  hasCloudPublicConfig: () => false,
}));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** A Claude thread whose 250k-token context went cold long ago, with its native thread kept for handoff. */
function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native-claude", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("sends a Codex follow-up on a cold Claude thread without compacting first", async () => {
  const thread = coldClaudeThread();
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(compactAndSend).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  // The picker lists only the active provider's models until you search.
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  // Picking a model leaves the composer's settings menu open.
  await userEvent.keyboard("{Escape}");

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "keep going");
  await userEvent.keyboard("{Enter}");

  const messages = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, instanceId: command.modelSelection?.instanceId }]
        : [],
    );
  const sent = { text: "keep going", instanceId: CODEX_PROVIDER.instanceId };
  await vi.waitFor(() => expect(messages()).toContainEqual(sent));
  expect(messages()).toEqual([sent]);
});

function desktopBridge(silent = false) {
  return stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
    isAudioOutputSilent: async () => silent,
    getLocalEnvironmentEnabled: () => true,
    getLocalEnvironmentBootstraps: () => [],
    getWindowZoomFactor: () => 1,
    getSystemLocale: () => null,
    getPreferredSystemLanguages: () => [],
    getAppBranding: () => null,
    onQuitShortcut: () => () => {},
    onNotificationBadgeClear: () => () => {},
    onMenuAction: () => () => {},
    onTrackpadScrollBegin: () => () => {},
    onTrackpadScrollEnd: () => () => {},
  });
}

it.each(["Normal", "Flow", "Flow grid"])(
  "opens and reuses one Codex voice side chat from a working Claude parent in %s",
  async (mode) => {
    await import("~/index.css");
    const original = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1440, 960);
    const thread = coldClaudeThread("parent-voice-" + mode);
    const parent = {
      ...thread,
      runs: thread.runs.map((run, i) =>
        i === 2 ? { ...run, status: "running" as const, completedAt: null } : run,
      ),
      providerThreads: thread.providerThreads.map((p) => ({ ...p, status: "active" as const })),
    };
    using _environment = installFakeEnvironment([parent], {
      acceptCommands: true,
      providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      modalKeyboardEnabled: true,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
    );
    await router.load();
    using _bridge = desktopBridge();
    const context = createSilentAudioContext();
    await using _cleanup = {
      async [Symbol.asyncDispose]() {
        useFlowStore.getState().setOpen(false);
        await context.close();
        await page.viewport(original.width, original.height);
      },
    };
    using capture = vi
      .spyOn(navigator.mediaDevices, "getUserMedia")
      .mockImplementation(async () => context.createMediaStreamDestination().stream);
    const calls: LiveVoiceTarget[] = [];
    using _rpc = answerRpc(WS_METHODS.liveVoice, (input: LiveVoiceInput) => {
      calls.push(input);
      return Stream.never;
    });
    await using _app = await render(<AppRoot router={router} />, { router: false });
    const first = page.getByRole("button", { name: "Start a Codex side call", exact: true });
    await expect.element(first).toBeEnabled();
    if (mode === "Flow") {
      useFlowStore.getState().setOpen(true);
      inspectFlowConversation(scopeThreadRef(ENVIRONMENT_ID, parent.id));
      await vi.waitFor(() => expect(document.querySelector("[data-flow]")).not.toBeNull());
    }
    const editor = page.getByTestId("composer-editor").first();
    await userEvent.type(editor, "save my draft v");
    expect(capture).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(first.element().className).toContain("bg-warning-surface");
    if (mode === "Flow grid") {
      useFlowStore.getState().toggleOverview();
      const tile = await vi.waitFor(() => {
        const card = document.querySelector<HTMLElement>("[data-flow-preview]");
        if (!card) throw new Error("Waiting for Flow preview");
        return card;
      });
      tile.focus();
    }
    await userEvent.keyboard("v");
    const end = page
      .getByTestId("side-thread-pane")
      .getByRole("button", { name: "End Live Voice", exact: true });
    await expect.element(end).toBeEnabled();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const fork = dispatchedCommands().find((c) => c.type === "thread.fork");
    expect(fork).toMatchObject({
      sideChat: true,
      sourceThreadId: parent.id,
      voiceModelSelection: { instanceId: CODEX_PROVIDER.instanceId },
    });
    if (!fork?.voiceModelSelection) throw new Error("Expected a Codex voice side chat");
    expect(calls[0]).toMatchObject({ threadId: fork.targetThreadId, nativeId: null });
    const nativeId = "01a2b130-3a20-70a2-aee9-2b30fecb3436";
    const driver = ProviderDriverKind.make("codex");
    // The first call attaches its native thread while capture is still active.
    publishThreadSnapshot({
      ...threadWithHistory(fork.targetThreadId, 0, fork.voiceModelSelection),
      id: fork.targetThreadId,
      sideChatOf: parent.id,
      voiceSideChat: true,
      providerThreads: [
        {
          ...thread.providerThreads[0]!,
          id: ProviderThreadId.make("native-voice-child"),
          driver,
          appThreadId: fork.targetThreadId,
          providerInstanceId: fork.voiceModelSelection.instanceId,
          providerSessionId: ProviderSessionId.make("voice-side"),
          nativeThreadRef: { driver, nativeId, strength: "strong" },
          firstRunOrdinal: null,
          lastRunOrdinal: null,
        },
      ],
    });
    const repeat = new KeyboardEvent("keydown", { key: "v", repeat: true, bubbles: true });
    document.activeElement?.dispatchEvent(repeat);
    await expect.element(end).toBeEnabled();
    await userEvent.keyboard("v");
    const resume = page.getByRole("button", { name: "Resume Codex side call", exact: true });
    await expect.element(resume).toBeEnabled();
    expect(resume.element().className).not.toContain("bg-warning-surface");
    await resume.click();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ threadId: fork.targetThreadId, nativeId });
    await end.click();
    expect(dispatchedCommands().filter((c) => c.type === "thread.fork")).toHaveLength(1);
    expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toHaveLength(0);
    await expect.element(editor).toHaveTextContent("save my draft v");
    await expect
      .element(page.getByRole("button", { name: "Claude Opus 4.6", exact: true }))
      .toBeVisible();
  },
);

it("initializes a fresh Claude side chat with a typed Codex turn before enabling capture", async () => {
  await import("~/index.css");
  const original = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1250, 920);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(original.width, original.height),
  };
  const parent = coldClaudeThread("parent-for-fresh");
  const side = { ...threadWithHistory("fresh", 0, parent.modelSelection), sideChatOf: parent.id };
  using _environment = installFakeEnvironment([parent, side], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
    keybindings: compileResolvedKeybindingsConfig([
      { key: "ctrl+space", command: "chat.liveVoice" },
    ]),
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  using _bridge = desktopBridge();
  using capture = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockRejectedValue(new Error("Unexpected capture"));
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 2 for parent-for-fresh.")).toBeVisible();
  useRightPanelStore.getState().openThread(scopeThreadRef(ENVIRONMENT_ID, parent.id), side.id);
  const pane = page.getByTestId("side-thread-pane");
  const start = pane.getByRole("button", { name: "Live Voice", exact: true });
  const model = pane.getByRole("button", { name: "Claude Opus 4.6", exact: true });
  await expect.element(model).toBeVisible();
  await expect.element(start).not.toBeInTheDocument();
  await model.click();
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await userEvent.keyboard("{Control>}[Space]{/Control}");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByPlaceholder("Search models...")).not.toBeInTheDocument();
  await expect.element(start).toBeVisible();
  await start.click();
  await expect
    .element(page.getByText("Available after the first message.", { exact: true }))
    .toBeVisible();
  expect(capture).not.toHaveBeenCalled();
  const editor = pane.getByTestId("composer-editor");
  await editor.click();
  await userEvent.type(editor, "What is the parent doing?");
  await expect.element(editor).toHaveTextContent("What is the parent doing?");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toMatchObject([
      {
        threadId: side.id,
        text: "What is the parent doing?",
        modelSelection: { instanceId: CODEX_PROVIDER.instanceId },
      },
    ]),
  );
});

it.each(["main", "side", "standalone", "docked"])(
  "toggles Live Voice in %s with a synthetic microphone and preserves the draft",
  async (surface) => {
    const embedded = surface === "side";
    const docked = surface === "docked";
    const claude = coldClaudeThread("working-parent");
    const parent = {
      ...claude,
      title: "Illustrated storybook",
      items: claude.items.map((item, i) => ({
        ...item,
        text: [
          "Plan a picture book about a little owl.",
          "I’d start with a snowy forest and give the owl a familiar landmark on every page.",
          "How should the short stories fit together?",
          "One adventure per spread, with a color or sound that leads into the next.",
          "Sketch a page layout and check the margins.",
          "I’m checking the illustration margins.",
        ][i]!,
      })),
      runs: claude.runs.map((run, i) =>
        i === 2
          ? {
              ...run,
              status: "running" as const,
              completedAt: null,
            }
          : run,
      ),
      providerThreads: claude.providerThreads.map((p) => ({ ...p, status: "active" as const })),
    };
    await import("~/index.css");
    const original = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1440, 1050);
    const prior = threadWithHistory("voice-" + surface, 4);
    const messages = [
      "Write a story about Mango the owl.",
      "Mango found a red hat in the snow. A mouse was sleeping inside.",
      "What color was the hat?",
      "The hat was red.",
      "Write another story about a kite.",
      "Mango tied a bell to her kite. Now she could hear the wind.",
      "keep this draft",
      "Mango flew a kite.",
    ];
    const items = prior.items
      .map((item, i) => {
        const time = DateTime.makeUnsafe(1773774748000 + i * 1000);
        const legacy = i === 2 || i === 3;
        return {
          ...item,
          text: messages[i]!,
          startedAt: time,
          completedAt: time,
          updatedAt: time,
          ...(legacy
            ? { id: TurnItemId.make("live-voice:turn-item:" + i), runId: null, ordinal: i - 1 }
            : { ordinal: (i < 2 ? 1 : i < 6 ? 2 : 3) * 1_000_000 + (i % 2) + 1 }),
        };
      })
      .toSorted((a, b) => a.ordinal - b.ordinal);
    const thread = {
      ...prior,
      title: "Mango the owl",
      ...(embedded || surface === "standalone" ? { sideChatOf: parent.id } : {}),
      runs: [prior.runs[0]!],
      items: items.slice(0, 4),
    };
    const expectOrder = async (count: number) => {
      let previous = Number.NEGATIVE_INFINITY;
      for (const text of messages.slice(0, count)) {
        const row = page.getByText(text, { exact: true });
        await expect.element(row).toBeVisible();
        const top = row.element().getBoundingClientRect().top;
        expect(top, text).toBeGreaterThan(previous);
        previous = top;
      }
    };
    const driver = ProviderDriverKind.make("codex");
    const nativeId = "01a2b130-3a20-70a2-aee9-2b30fecb3436";
    const providerThread = {
      ...coldClaudeThread().providerThreads[0]!,
      driver,
      appThreadId: thread.id,
      providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
      providerSessionId: ProviderSessionId.make("local"),
      nativeThreadRef: { driver, nativeId, strength: "strong" as const },
    };
    const side = threadWithHistory("codex-side", 1);
    const otherCodex = {
      ...side,
      sideChatOf: thread.id,
      providerThreads: [
        {
          ...providerThread,
          id: ProviderThreadId.make("other-codex"),
          appThreadId: side.id,
          providerSessionId: ProviderSessionId.make("other-local"),
          nativeThreadRef: {
            ...providerThread.nativeThreadRef,
            nativeId: "01a2b130-3a20-70a2-aee9-2b30fecb3402",
          },
        },
      ],
    };
    using _environment = installFakeEnvironment(
      [
        { ...thread, providerThreads: [providerThread] },
        ...(docked ? [otherCodex] : thread.sideChatOf ? [parent] : []),
      ],
      {
        providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
        acceptCommands: true,
        keybindings: compileResolvedKeybindingsConfig([
          { key: "ctrl+space", command: "chat.liveVoice" },
        ]),
      },
    );
    const remote = new RTCPeerConnection();
    const context = createSilentAudioContext();
    // A separate silent return track exercises actual WebRTC playback without audible output.
    const reply = context.createMediaStreamDestination().stream;
    remote.addTrack(reply.getAudioTracks()[0]!, reply);
    using play = vi.spyOn(HTMLMediaElement.prototype, "play");
    const destination = context.createMediaStreamDestination();
    const mic = destination.stream;
    const capture = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(mic);
    await using _cleanup = {
      async [Symbol.asyncDispose]() {
        if (docked) useFlowStore.getState().setOpen(false);
        capture.mockRestore();
        remote.close();
        await context.close();
        await page.viewport(original.width, original.height);
      },
    };
    let target: LiveVoiceTarget | undefined;
    const stopped = Deferred.makeUnsafe<void>();
    using _rpc = answerRpc(WS_METHODS.liveVoice, ({ offer, ...input }: LiveVoiceInput) => {
      target = input;
      return Stream.concat(
        Stream.fromEffect(
          Effect.promise(async () => {
            await remote.setRemoteDescription({ type: "offer", sdp: offer });
            await remote.setLocalDescription(await remote.createAnswer());
            if (remote.iceGatheringState !== "complete")
              await new Promise<void>((resolve) => {
                remote.onicegatheringstatechange = () => {
                  if (remote.iceGatheringState === "complete") resolve();
                };
              });
            return { type: "answer", sdp: remote.localDescription!.sdp };
          }),
        ),
        Stream.fromEffect(Deferred.await(stopped).pipe(Effect.as({ type: "ended" }))),
      );
    });
    using _stop = answerRpc(WS_METHODS.stopLiveVoice, (input: LiveVoiceTarget) => {
      expect(input).toEqual(target);
      return Deferred.succeed(stopped, undefined).pipe(Effect.asVoid);
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({
        initialEntries: [`/${ENVIRONMENT_ID}/${embedded ? parent.id : thread.id}`],
      }),
    );
    await router.load();
    const silentOutput = surface === "main" || embedded;
    using _bridge = desktopBridge(silentOutput);
    using toast = vi.spyOn(toastManager, "add");
    await using _app = await render(<AppRoot router={router} />, { router: false });
    if (embedded) {
      await expect.element(page.getByText("I’m checking the illustration margins.")).toBeVisible();
      useRightPanelStore
        .getState()
        .openThread(scopeThreadRef(ENVIRONMENT_ID, parent.id), thread.id);
      await expect.element(page.getByTestId("side-thread-pane")).toBeVisible();
    }
    await expectOrder(4);
    const pane = page.getByTestId("side-thread-pane");
    const sideStart = pane.getByRole("button", { name: "Live Voice", exact: true });
    if (docked) {
      useRightPanelStore.getState().openThread(scopeThreadRef(ENVIRONMENT_ID, thread.id), side.id);
      await expect.element(sideStart).toBeEnabled();
    }
    const mainEditor = page.getByTestId("composer-editor").first();
    const sideEditor = pane.getByTestId("composer-editor");
    const editor = embedded ? sideEditor : mainEditor;
    const checkPhone = (control: Element, owner: Element) => {
      const form = owner.closest("[data-chat-composer-form]")!;
      expect(form.querySelector("[data-chat-composer-footer]")?.contains(control)).toBe(true);
    };
    await userEvent.type(editor, "keep this draft");
    const buttons = page.getByRole("button", { name: "Live Voice", exact: true });
    expect(buttons.elements()).toHaveLength(docked ? 2 : 1);
    const start = buttons.first();
    checkPhone(start.element(), editor.element());
    if (docked) checkPhone(sideStart.element(), sideEditor.element());
    const shortcut = "{Control>}[Space]{/Control}";
    // Text inputs and IME events must not activate the chat beneath them.
    const field = document.createElement("input");
    editor.element().parentElement!.append(field);
    const chord = { key: " ", code: "Space", ctrlKey: true, bubbles: true, cancelable: true };
    field.dispatchEvent(new KeyboardEvent("keydown", chord));
    field.remove();
    editor.element().dispatchEvent(new KeyboardEvent("keydown", { ...chord, isComposing: true }));
    expect(capture).not.toHaveBeenCalled();
    const state = useLiveVoiceState.getState();
    expect(liveVoiceAction(state)).toBe((embedded ? state.side : state.main)?.toggle);
    document.body.dispatchEvent(new KeyboardEvent("keydown", chord));
    expect(capture).not.toHaveBeenCalled();
    if (surface === "standalone") await start.click();
    else await userEvent.keyboard(shortcut);

    await expect
      .element(page.getByRole("button", { name: "End Live Voice", exact: true }))
      .toBeEnabled();
    const live = page.getByRole("status").filter({ hasText: "Listening" });
    await expect.element(live).toBeInTheDocument();
    expect(target).toMatchObject({ threadId: thread.id, nativeId });
    const playback = await vi.waitFor(() => {
      const audio = play.mock.contexts.find(
        (media) => media instanceof HTMLAudioElement && media.srcObject instanceof MediaStream,
      );
      expect(audio).toMatchObject({ paused: false, muted: false });
      return audio;
    });
    expect(
      toast.mock.calls.filter(
        ([notice]) => notice.title === "Turn up or unmute your Mac’s sound to hear the reply.",
      ),
    ).toHaveLength(silentOutput ? 1 : 0);
    if (docked) {
      useFlowStore.getState().setOpen(true);
      inspectFlowConversation(scopeThreadRef(ENVIRONMENT_ID, thread.id));
      await vi.waitFor(() => expect(document.querySelector("[data-flow]")).not.toBeNull());
      await sideEditor.click();
      checkPhone(sideStart.element(), sideEditor.element());
      await expect.element(sideStart).toBeDisabled();
    }
    if (embedded) {
      const panel = pane.element() as HTMLElement;
      panel.style.width = "340px";
      const end = page.getByRole("button", { name: "End Live Voice", exact: true }).element();
      expect(end.getBoundingClientRect().right).toBeLessThanOrEqual(
        panel.getBoundingClientRect().right,
      );
      expect(panel.contains(end)).toBe(true);
      expect(panel.firstElementChild!.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
      panel.style.removeProperty("width");
    }
    const meter = document.querySelector<HTMLCanvasElement>('[data-live-voice="live"] canvas')!;
    const stack = editor.element().closest("[data-chat-composer-stack]")!;
    expect(stack.contains(meter)).toBe(true);
    expect(meter.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      stack.getBoundingClientRect().top,
    );
    expect(stack.querySelector('[data-slot="live-voice-start"]')).toBeNull();
    const ink = () => {
      const { data } = meter.getContext("2d")!.getImageData(0, 0, meter.width, meter.height);
      let alpha = 0;
      for (let i = 3; i < data.length; i += 4) alpha += data[i]!;
      return alpha;
    };
    await vi.waitFor(() => expect(ink()).toBeGreaterThan(0));
    const silent = ink();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.135;
    oscillator.connect(gain).connect(destination);
    await context.resume();
    oscillator.start();
    await vi.waitFor(() => expect(ink()).toBeGreaterThan(silent * 2), { timeout: 2500 });
    oscillator.stop();
    await vi.waitFor(() => expect(ink()).toBe(silent), { timeout: 3000 });
    const task = {
      ...thread,
      providerThreads: [providerThread],
      runs: [...thread.runs, { ...prior.runs[2]!, ordinal: 2 }],
      items: items.slice(0, 6),
    };
    const run = task.runs[1]!;
    const event = { threadId: thread.id, runId: run.id, occurredAt: items[4]!.updatedAt };
    publishThreadEvent({
      ...event,
      id: EventId.make("voice-start"),
      type: "run.created",
      payload: { ...run, status: "running", completedAt: null },
    });
    publishThreadEvent({
      ...event,
      id: EventId.make("voice-prompt"),
      type: "turn-item.updated",
      payload: items[4]!,
    });
    await expectOrder(5);
    await expect
      .element(page.getByRole("button", { name: "End Live Voice", exact: true }))
      .toBeEnabled();
    expect(mic.getAudioTracks()[0]?.readyState).toBe("live");
    await userEvent.click(editor);
    await userEvent.keyboard("{Enter}");
    expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toEqual([]);
    if (embedded || docked) {
      if (docked) useFlowStore.getState().setOpen(false);
      await (embedded ? mainEditor : sideEditor).click();
      expect(liveVoiceAction(useLiveVoiceState.getState())).toBe(useLiveVoiceState.getState().end);
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { ...chord, repeat: true }),
      );
      expect(mic.getAudioTracks()[0]?.readyState).toBe("live");
      await userEvent.keyboard(shortcut);
      await vi.waitFor(() => expect(mic.getAudioTracks()[0]?.readyState).toBe("ended"));
      expect(dispatchedCommands().map((c) => c.type)).not.toContain("run.interrupt");
    }
    publishThreadEvent({
      ...event,
      id: EventId.make("voice-reply"),
      type: "turn-item.updated",
      payload: items[5]!,
    });
    publishThreadEvent({
      ...event,
      id: EventId.make("voice-completed"),
      type: "run.updated",
      payload: run,
    });
    await expectOrder(6);
    if (surface === "main")
      await page.getByRole("button", { name: "End Live Voice", exact: true }).click();
    if (surface === "standalone") {
      (editor.element() as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
      await userEvent.keyboard(shortcut);
    }
    await expect.element(start).toBeEnabled();
    await expectOrder(6);
    expect(mic.getAudioTracks()[0]?.readyState).toBe("ended");
    expect(capture).toHaveBeenCalledOnce();
    expect(playback).toMatchObject({ paused: true, srcObject: null });
    await expect.element(editor).toHaveTextContent("keep this draft");
    await editor.click();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toMatchObject([
        { threadId: thread.id, text: "keep this draft" },
      ]),
    );
    const sent = dispatchedCommands().find((c) => c.type === "message.dispatch")!;
    const reloaded = {
      ...task,
      runs: [...task.runs, { ...prior.runs[3]!, ordinal: 3, userMessageId: sent.messageId }],
      items: items.map((i) =>
        i.type === "user_message" && i.ordinal === 3000001
          ? { ...i, messageId: sent.messageId }
          : i,
      ),
    };
    publishThreadSnapshot(reloaded);
    await expectOrder(8);
  },
);
