import { assert } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { CodexProviderCapabilities } from "../src/orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "../src/orchestration-v2/EffectWorker.ts";
import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import { importedMessageEvents } from "../src/orchestration-v2/importedHistory.ts";
import * as Orchestrator from "../src/orchestration-v2/Orchestrator.ts";
import * as ProviderSessionManager from "../src/orchestration-v2/ProviderSessionManager.ts";
import {
  TEST_MODEL_SELECTION as modelSelection,
  TEST_PROVIDER_DRIVER as driver,
} from "./PersistenceFixtures.ts";

export const liveVoiceRoundTrip = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sink = yield* EventSink.EventSinkV2;
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const cwd = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
    prefix: "voice-run-",
  });
  const threadId = ThreadId.make("runtime-voice");
  const nativeId = "01a2b130-3a20-70a2-aee9-2b30fecb3436";
  const providerSessionId = ProviderSessionId.make("voice-session");
  const providerThreadId = ProviderThreadId.make("voice-thread");
  const providerTurnId = ProviderTurnId.make("voice-turn");
  const now = yield* DateTime.now;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("voice-create"),
    createdBy: "user",
    creationSource: "web",
    threadId,
    projectId: ProjectId.make("voice-project"),
    title: "Story",
    modelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: cwd,
  });
  const providerThread = {
    id: providerThreadId,
    driver,
    providerInstanceId: modelSelection.instanceId,
    providerSessionId,
    appThreadId: threadId,
    ownerNodeId: null,
    nativeThreadRef: { driver, nativeId, strength: "strong" as const },
    nativeConversationHeadRef: null,
    status: "idle" as const,
    firstRunOrdinal: null,
    lastRunOrdinal: null,
    handoffIds: [],
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
  };
  yield* sink.write({
    events: [
      {
        id: EventId.make("voice-provider"),
        type: "provider-thread.updated",
        threadId,
        driver,
        occurredAt: now,
        payload: providerThread,
      },
      ...importedMessageEvents({
        prefix: "fixture",
        threadId,
        index: 0,
        message: {
          role: "assistant",
          text: "Mango found a hat.",
          createdAt: DateTime.formatIso(now),
        },
      }),
    ],
  });
  const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
  const sessionSpy = vi.spyOn(sessions, "open").mockReturnValue(
    Effect.succeed({
      driver,
      providerSessionId,
      instanceId: modelSelection.instanceId,
      providerSession: { capabilities: CodexProviderCapabilities },
      events: Stream.fromQueue(events),
      resumeThread: () => Effect.succeed(providerThread),
      startTurn: () => Effect.die("duplicate turn/start"),
      liveVoice: (
        input: Parameters<
          NonNullable<ProviderAdapter.ProviderAdapterSessionRuntime["liveVoice"]>
        >[0],
      ) =>
        Effect.gen(function* () {
          yield* input.answer("answer");
          const task = yield* input.adopt("Write another story.", false);
          const nodeId = task.rootNodeId;
          const runId = task.runId;
          const messageId = MessageId.make("voice-reply");
          const text = "Mango flew a kite. A mouse waved from the basket.";
          yield* Queue.offerAll(events, [
            {
              type: "provider_turn.updated",
              driver,
              threadId,
              providerTurn: {
                id: providerTurnId,
                providerThreadId,
                nodeId,
                runAttemptId: task.attemptId,
                nativeTurnRef: null,
                ordinal: task.providerTurnOrdinal,
                status: "running",
                startedAt: now,
                completedAt: null,
              },
            },
            {
              type: "message.updated",
              driver,
              message: {
                id: messageId,
                threadId,
                runId,
                nodeId,
                role: "assistant",
                text,
                createdBy: "agent",
                creationSource: "server",
                attachments: [],
                streaming: false,
                createdAt: now,
                updatedAt: now,
              },
            },
            {
              type: "turn_item.updated",
              driver,
              turnItem: {
                id: TurnItemId.make("voice-item"),
                threadId,
                runId,
                nodeId,
                providerThreadId,
                providerTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                type: "assistant_message",
                status: "completed",
                messageId,
                text,
                streaming: false,
                title: null,
                startedAt: now,
                completedAt: now,
                updatedAt: now,
              },
            },
            {
              type: "turn.terminal",
              driver,
              providerThreadId,
              providerTurnId,
              runOrdinal: task.runOrdinal,
              status: "completed",
              failure: null,
              threadDisposition: "reusable",
            },
          ]);
          yield* input.stop;
          yield* input.transcript("user", "Who waved?");
          yield* input.transcript("assistant", "A mouse.");
        }),
    } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime),
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => sessionSpy.mockRestore()));
  const target = { threadId, nativeId, callId: "ac1e142e-9b49-4204-a37e-35f297b47e13" };
  const settled = yield* orchestrator.streamDomainEvents.pipe(
    Stream.filter(
      (e) => e.type === "run.updated" && e.threadId === threadId && e.payload.status !== "running",
    ),
    Stream.take(1),
    Stream.runDrain,
    Effect.forkScoped,
  );
  const call = yield* orchestrator.startLiveVoice({ ...target, offer: "offer" }).pipe(
    Stream.runDrain,
    Effect.tapError((e) => Effect.logError(e.message)),
    Effect.forkScoped,
  );
  yield* Fiber.join(settled);
  yield* orchestrator.stopLiveVoice(target);
  yield* Fiber.join(call);
  yield* worker.drain();
  const result = yield* orchestrator.getThreadProjection(threadId);
  assert.deepEqual(
    result.runs.map((r) => r.status),
    ["completed"],
  );
  assert.deepEqual(
    result.messages.map((m) => m.text),
    [
      "Mango found a hat.",
      "Write another story.",
      "Mango flew a kite. A mouse waved from the basket.",
      "Who waved?",
      "A mouse.",
    ],
  );
  assert.equal(result.providerThreads[0]?.status, "idle");
  assert.deepEqual(
    result.visibleTurnItems
      .filter((r) => r.item.type === "user_message" || r.item.type === "assistant_message")
      .map((r) => r.item.ordinal),
    [1, 1000001, 1000002, 1000003, 1000004],
  );
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("typed"),
    createdBy: "user",
    creationSource: "web",
    threadId,
    messageId: MessageId.make("typed"),
    text: "What did Mango fly?",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
  });
  assert.deepEqual(
    (yield* orchestrator.getThreadProjection(threadId)).runs.map((r) => r.ordinal),
    [1, 2],
  );
});
