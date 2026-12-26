import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderSessionId,
  WS_METHODS,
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
  await page.viewport(1280, 800);
  const prior = threadWithHistory("voice-test", 2);
  // A prior voice exchange has no associated agent run.
  const thread = {
    ...prior,
    items: prior.items.map((item) => (item.ordinal < 2 ? item : { ...item, runId: null })),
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
  await expect.element(page.getByText("Answer 1 for voice-test.")).toBeVisible();
  await userEvent.type(editor, "keep this draft");
  const start = page.getByRole("button", { name: "Live Voice", exact: true });
  await start.click();

  await expect
    .element(page.getByRole("button", { name: "End Live Voice", exact: true }))
    .toBeEnabled();
  expect(target).toMatchObject({ threadId: thread.id, nativeId });
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toEqual([]);
  await userEvent.keyboard("{Control>}{Alt>}v{/Alt}{/Control}");
  await expect.element(start).toBeEnabled();
  expect(mic.getAudioTracks()[0]?.readyState).toBe("ended");
  expect(capture).toHaveBeenCalledOnce();
  await expect.element(editor).toHaveTextContent("keep this draft");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toMatchObject([
      { threadId: thread.id, text: "keep this draft" },
    ]),
  );
});
