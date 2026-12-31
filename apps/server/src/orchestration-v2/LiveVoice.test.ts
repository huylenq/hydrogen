import { makeLiveVoice, liveVoiceHistory, voiceParentDigest } from "./LiveVoice.ts";
import { RunExecutionServiceV2 } from "./RunExecutionService.ts";
import { RuntimePolicyV2 } from "./RuntimePolicy.ts";
import { importedMessageEvents } from "./importedHistory.ts";
import { assert, it } from "@effect/vitest";
import { LiveVoiceError, SIDE_VOICE_CONTEXT_TOKENS } from "@t3tools/contracts/rpc";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as EventSink from "./EventSink.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import {
  makeCapturingCodexAdapter,
  type CapturedTurn,
} from "../../testkit/CapturingCodexAdapter.ts";
import {
  makeThread,
  makeProviderThread,
  providerThreadUpdatedEvent,
  threadCreatedEvent,
  TEST_MODEL_SELECTION as modelSelection,
  TEST_PROVIDER_DRIVER as driver,
} from "../../testkit/PersistenceFixtures.ts";
import { layerWithRegistry } from "../../testkit/ProviderReplayHarness.ts";

const nativeId = "01a2b130-3a20-70a2-aee9-2b30fecb3436";
const runtimePolicy = {
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: process.cwd(),
} as const;
const emptyState = { resumeCount: 0, interruptCount: 0, unloadCount: 0 };

function voiceTestLayer(state: Ref.Ref<typeof emptyState>) {
  const registry = Layer.unwrap(
    Effect.gen(function* () {
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const adapter = makeCapturingCodexAdapter(turns, {
        response: "unexpected turn",
        modelSelection,
      });
      return ProviderAdapterRegistry.layerSingle({
        ...adapter,
        openSession: (params) =>
          adapter.openSession(params).pipe(
            Effect.map((session) => ({
              ...session,
              idleTimeoutMs: 1000,
              resumeThread: ({ providerThread }) =>
                Ref.update(state, (s) => ({ ...s, resumeCount: s.resumeCount + 1 })).pipe(
                  Effect.as(providerThread),
                ),
              unloadThread: () =>
                Ref.update(state, (s) => ({ ...s, unloadCount: s.unloadCount + 1 })),
              interruptTurn: () =>
                Ref.update(state, (s) => ({ ...s, interruptCount: s.interruptCount + 1 })),
            })),
          ),
      });
    }),
  );
  return Layer.mergeAll(
    layerWithRegistry({ name: "live-voice" }, registry, { runEffectWorker: false }),
    IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer)),
    Layer.succeed(RunExecutionServiceV2, {
      forkBaseline: () => Effect.die("unexpected fork"),
      startRootRun: (input) =>
        Effect.sync(() => {
          assert.isTrue(input.alreadyStarted);
          assert.equal(input.run.id, input.attempt.runId);
          assert.equal(input.rootNode.checkpointScopeId, input.checkpointScope.id);
        }),
    }),
    Layer.succeed(RuntimePolicyV2, { resolve: () => Effect.succeed(runtimePolicy) }),
  );
}

it.effect.each([false, true])(
  "Live Voice pins one loaded thread, rejects stale calls and appends both speakers before typing resumes (side chat = %s)",
  (side) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const sink = yield* EventSink.EventSinkV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("live-voice");
        const providerSessionId = idAllocator.derive.providerSession({
          providerInstanceId: modelSelection.instanceId,
        });
        const target = { threadId, nativeId, callId: "ac1e142e-9b49-4204-a37e-35f297b47e13" };
        const providerThread = makeProviderThread(
          threadId,
          idAllocator.derive.providerThread({ driver, nativeThreadId: nativeId }),
          now,
          {
            providerSessionId,
            nativeThreadRef: { driver, nativeId, strength: "strong" },
            firstRunOrdinal: null,
            lastRunOrdinal: null,
          },
        );
        const parentThreadId = ThreadId.make("busy-parent");
        yield* sink.write({
          events: [
            threadCreatedEvent(
              "live",
              makeThread(threadId, now, {
                activeProviderThreadId: providerThread.id,
                ...(side
                  ? {
                      lineage: {
                        parentThreadId,
                        rootThreadId: parentThreadId,
                        relationshipToParent: "fork",
                        sideChat: true,
                      },
                    }
                  : {}),
              }),
            ),
            providerThreadUpdatedEvent("voice-thread", providerThread),
            ...importedMessageEvents({
              prefix: "sample",
              threadId,
              index: 0,
              message: { role: "user", text: "lime 443", createdAt: DateTime.formatIso(now) },
            }),
          ],
        });
        const runtime = yield* sessions.open({
          threadId,
          providerSessionId,
          modelSelection,
          runtimePolicy,
        });
        yield* runtime.resumeThread({ threadId, providerThread, modelSelection, runtimePolicy });
        const voice = yield* makeLiveVoice.pipe(
          Effect.provideService(ProviderSessionManager.ProviderSessionManagerV2, {
            ...sessions,
            open: (params) =>
              sessions.open(params).pipe(
                Effect.map((session) => ({
                  ...session,
                  liveVoice: (input) =>
                    Effect.gen(function* () {
                      assert.deepEqual(input.initialItems, [{ role: "user", text: "lime 443" }]);
                      assert.equal(input.nativeId, nativeId);
                      if (side) {
                        assert.include(
                          input.sideChatInstructions,
                          "t3_thread_read on thread busy-parent",
                        );
                        assert.include(
                          input.sideChatInstructions,
                          "Only if the user explicitly asks",
                        );
                        assert.include(input.sideChatInstructions, "t3_thread_send");
                      } else assert.isUndefined(input.sideChatInstructions);
                      yield* input.transcript("user", "orange panda");
                      const task = yield* input.adopt("orange panda", true);
                      assert.equal(task.providerThread.nativeThreadRef?.nativeId, nativeId);
                      assert.equal(task.runOrdinal, 1);
                      const saved = yield* store
                        .getThreadRecords(threadId, ["turnItems", "runs"])
                        .pipe(Effect.orDie);
                      assert.equal(saved.runs[0]?.userMessageId, task.message.messageId);
                      assert.deepEqual(
                        saved.turnItems.map((i) => i.ordinal).toSorted((a, b) => a - b),
                        [1, 1000001],
                      );
                      yield* input.transcript("assistant", "lime 443, orange panda");
                      yield* input.answer("answer");
                      yield* input.stop;
                    }),
                })),
              ),
          }),
        );
        const ready = yield* Deferred.make<void>();
        const wrong = voice.start({
          ...target,
          nativeId: "01a2b130-3a20-70a2-aee9-2b30fecb3437",
          offer: "offer",
        });
        assert.isTrue(Exit.isFailure(yield* Effect.exit(Stream.runDrain(wrong))));
        assert.isFalse(voice.held(threadId));
        const stream = voice.start({ ...target, offer: "offer" });
        const fiber = yield* stream.pipe(
          Stream.tap((event) =>
            event.type === "answer" ? Deferred.succeed(ready, undefined) : Effect.void,
          ),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.raceFirst(Deferred.await(ready), Fiber.join(fiber));
        assert.isTrue(voice.held(threadId));
        assert.isFalse(voice.held(ThreadId.make("other")));
        assert.isTrue(Exit.isFailure(yield* Effect.exit(Stream.runDrain(stream))));
        assert.isTrue(
          Exit.isFailure(yield* Effect.exit(voice.stop({ ...target, callId: "stale" }))),
        );
        yield* TestClock.adjust("5 minutes");
        assert.isTrue(yield* sessions.isLive(providerSessionId));
        yield* voice.stop(target);
        assert.deepEqual(yield* Fiber.join(fiber), [
          { type: "answer", sdp: "answer" },
          { type: "ended" },
        ]);
        assert.isFalse(voice.held(threadId));
        yield* runtime.resumeThread({ threadId, providerThread, modelSelection, runtimePolicy });
        const stats = yield* Ref.get(state);
        assert.equal(stats.resumeCount, 1);
        assert.equal(stats.interruptCount, 0);
        assert.equal(stats.unloadCount, 0);
        const records = yield* store.getThreadRecords(threadId, ["turnItems"]);
        assert.deepEqual(
          records.turnItems.map((i) => i.ordinal).toSorted((a, b) => a - b),
          [1, 1000001, 1000002],
        );
        assert.deepEqual(liveVoiceHistory(records.turnItems), [
          { role: "user", text: "lime 443" },
          { role: "user", text: "orange panda" },
          { role: "assistant", text: "lime 443, orange panda" },
        ]);
      }).pipe(Effect.provide(voiceTestLayer(state)));
    }),
);

const parentId = ThreadId.make("parent");
const sample = (index: number, text: string, role: "user" | "assistant" | "reasoning" = "user") =>
  importedMessageEvents({
    prefix: "parent",
    threadId: parentId,
    index,
    message: {
      role,
      text,
      createdAt: DateTime.formatIso(DateTime.makeUnsafe(1700000000000 + index)),
    },
  });

it("keeps the most recent parent excerpts within the side call budget", () => {
  const many = Array.from({ length: 48 }, (_, i) =>
    sample(100 - i, "選択肢".repeat(500) + i),
  ).flatMap((events) => events.flatMap((e) => (e.type === "turn-item.updated" ? [e.payload] : [])));
  const digest = voiceParentDigest(many);
  assert.isAbove(digest.lines.length, 0);
  assert.isBelow(digest.lines.length, many.length);
  assert.isTrue(digest.lines.at(-1)?.endsWith("0"));
  assert.isAtMost(Buffer.byteLength(digest.lines.join("\n")), SIDE_VOICE_CONTEXT_TOKENS * 4);
});

it.effect.each(["success", "rejected", "disconnected", "new-text"] as const)(
  "seeds the native side thread once and delivers pending context on retry (%s)",
  (scenario) =>
    Effect.gen(function* () {
      const state = yield* Ref.make(emptyState);
      yield* Effect.gen(function* () {
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const sink = yield* EventSink.EventSinkV2;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const now = yield* DateTime.now;
        const threadId = ThreadId.make("side");
        const parent = threadCreatedEvent("parent", makeThread(parentId, now));
        const child = threadCreatedEvent(
          "child",
          makeThread(threadId, now, {
            projectId: parent.payload.projectId,
            lineage: {
              parentThreadId: parentId,
              rootThreadId: parentId,
              relationshipToParent: "fork",
              sideChat: true,
              voiceSideChat: true,
            },
          }),
        );
        yield* sink.write({
          events: [
            parent,
            ...sample(0, "old choice"),
            ...sample(1, "lime 443", "assistant"),
            ...sample(2, "private", "reasoning"),
          ],
        });
        yield* sink.write({ events: [child] });
        const injected: string[] = [];
        const spoken: string[][] = [];
        let created = 0;
        const voice = yield* makeLiveVoice.pipe(
          Effect.provideService(ProviderSessionManager.ProviderSessionManagerV2, {
            ...sessions,
            open: (params) =>
              sessions.open(params).pipe(
                Effect.map((session) => ({
                  ...session,
                  ensureThread: () =>
                    Effect.sync(() => {
                      created++;
                      return makeProviderThread(
                        threadId,
                        idAllocator.derive.providerThread({ driver, nativeThreadId: nativeId }),
                        now,
                        {
                          providerSessionId: params.providerSessionId,
                          nativeThreadRef: { driver, nativeId, strength: "strong" },
                          firstRunOrdinal: null,
                          lastRunOrdinal: null,
                        },
                      );
                    }),
                  injectHistory: ({ context, messages }) =>
                    Effect.sync(() => {
                      assert.isEmpty(messages);
                      injected.push(context);
                      return true;
                    }),
                  liveVoice: (input) =>
                    Effect.gen(function* () {
                      assert.equal(input.nativeId, nativeId);
                      assert.isFalse(input.includeStartupContext);
                      spoken.push(input.initialItems.map((i) => i.text));
                      if (
                        spoken.length === 1 &&
                        (scenario === "rejected" || scenario === "new-text")
                      )
                        return yield* new LiveVoiceError({ message: "Connection rejected" });
                      yield* input.answer("answer");
                      if (spoken.length === 1 && scenario === "disconnected") return;
                      if (spoken.length === (scenario === "success" ? 1 : 2))
                        yield* input.transcript("assistant", "Here is the answer");
                    }),
                })),
              ),
          }),
        );
        const target = {
          threadId,
          nativeId: null,
          callId: "ac1e142e-9b49-4204-a37e-35f297b47e13",
          offer: "offer",
        };
        const first = yield* Effect.exit(Stream.runDrain(voice.start(target)));
        assert.equal(Exit.isFailure(first), scenario === "rejected" || scenario === "new-text");
        if (scenario !== "success") {
          const pending = yield* store.getThreadRecords(threadId, ["providerThreads"]);
          assert.isUndefined(pending.providerThreads[0]?.voiceParentThrough);
          assert.equal(pending.providerThreads[0]?.voiceParentInjectedThrough, 1700000000001);
          if (scenario === "new-text") yield* sink.write({ events: sample(3, "during retry") });
          yield* Stream.runDrain(voice.start({ ...target, nativeId }));
          assert.include(spoken[1]?.[0], "lime 443");
          if (scenario === "new-text") {
            assert.include(spoken[1]?.[0], "during retry");
            assert.include(injected[1], "during retry");
            assert.notInclude(injected[1], "lime 443");
          } else assert.deepEqual(spoken[1], spoken[0]);
        }
        const saved = yield* store.getThreadRecords(threadId, [
          "runs",
          "providerThreads",
          "providerSessions",
          "turnItems",
        ]);
        assert.equal(saved.thread.activeProviderThreadId, saved.providerThreads[0]?.id);
        assert.equal(saved.providerSessions.length, 1);
        assert.isEmpty(saved.runs);
        assert.equal(saved.turnItems.length, 1);
        assert.equal(
          saved.providerThreads[0]?.voiceParentThrough,
          scenario === "new-text" ? 1700000000003 : 1700000000001,
        );
        assert.isTrue(Exit.isFailure(yield* Effect.exit(Stream.runDrain(voice.start(target)))));
        yield* Stream.runDrain(voice.start({ ...target, nativeId }));
        yield* sink.write({ events: sample(4, "new choice") });
        yield* Stream.runDrain(voice.start({ ...target, nativeId }));
        assert.equal(created, 1);
        assert.equal(injected.length, scenario === "new-text" ? 3 : 2);
        assert.include(injected[0], "lime 443");
        assert.notInclude(injected[0], "private");
        assert.notInclude(injected.at(-1), "lime 443");
        assert.include(injected.at(-1), "new choice");
        assert.deepEqual(spoken[0], [injected[0]]);
        assert.deepEqual(spoken.slice(-2), [
          ["Here is the answer"],
          ["Here is the answer", injected.at(-1)],
        ]);
        const source = yield* store.getThreadRecords(parentId, [
          "runs",
          "turnItems",
          "providerThreads",
        ]);
        assert.isEmpty(source.runs);
        assert.isEmpty(source.providerThreads);
        assert.equal(source.turnItems.length, scenario === "new-text" ? 5 : 4);
      }).pipe(Effect.provide(voiceTestLayer(state)));
    }),
);
