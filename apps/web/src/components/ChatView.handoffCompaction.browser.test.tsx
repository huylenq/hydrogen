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

import { AppRoot } from "~/AppRoot";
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

// The socket is the only fake layer.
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

it("toggles Live Voice on one native thread with a silent WebRTC peer and preserves the draft", async () => {
  await import("~/index.css");
  const original = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1200, 1140);
  const prior = threadWithHistory("voice-test", 4);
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
  const thread = { ...prior, runs: [prior.runs[0]!], items: items.slice(0, 4) };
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
  using _environment = installFakeEnvironment([{ ...thread, providerThreads: [providerThread] }], {
    acceptCommands: true,
    keybindings: compileResolvedKeybindingsConfig([
      { key: "ctrl+alt+v", command: "chat.liveVoice" },
    ]),
  });
  const remote = new RTCPeerConnection();
  const context = new AudioContext();
  const mic = context.createMediaStreamDestination().stream;
  const capture = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(mic);
  await using _cleanup = {
    async [Symbol.asyncDispose]() {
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
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  using _bridge = stubGlobal("desktopBridge", {
    getClientPlatform: () => "darwin",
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
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const editor = page.getByTestId("composer-editor");
  await expectOrder(4);
  await userEvent.type(editor, "keep this draft");
  const start = page.getByRole("button", { name: "Live Voice", exact: true });
  await start.click();

  await expect
    .element(page.getByRole("button", { name: "End Live Voice", exact: true }))
    .toBeEnabled();
  expect(target).toMatchObject({ threadId: thread.id, nativeId });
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
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toEqual([]);
  await userEvent.keyboard("{Control>}{Alt>}v{/Alt}{/Control}");
  await expect.element(start).toBeEnabled();
  await expectOrder(6);
  expect(mic.getAudioTracks()[0]?.readyState).toBe("ended");
  expect(capture).toHaveBeenCalledOnce();
  await expect.element(editor).toHaveTextContent("keep this draft");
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
      i.type === "user_message" && i.ordinal === 3000001 ? { ...i, messageId: sent.messageId } : i,
    ),
  };
  publishThreadSnapshot(reloaded);
  await expectOrder(8);
});
