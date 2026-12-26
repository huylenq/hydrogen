import {
  LiveVoiceError,
  LiveVoiceTarget,
  type LiveVoiceInput,
  type LiveVoiceEvent,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { estimateTextTokens } from "@t3tools/provider-core/server/handoffBudget";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { BackgroundCompactions } from "./BackgroundCompactionService.ts";
import { EventSinkV2 } from "./EventSink.ts";
import { importedMessageEvents, type ImportedHistoryMessage } from "./importedHistory.ts";
import { ProjectionStoreV2 } from "./ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "./ProviderSessionManager.ts";
import { RuntimePolicyV2 } from "./RuntimePolicy.ts";
import { ThreadCommandExecutor } from "./ThreadCommandExecutor.ts";

// V3 permits 128 items and 8192 estimated tokens. Leave some margin and use Hydrogen’s existing text estimate. This
// keeps a contiguous recent suffix without sending reasoning, tool I/O or attachments.
export function liveVoiceHistory(items: ReadonlyArray<OrchestrationV2TurnItem>) {
  const history: Array<{ role: "user" | "assistant"; text: string }> = [];
  let tokens = 7680;
  for (const item of items.toSorted((a, b) => b.ordinal - a.ordinal)) {
    if (
      item.status !== "completed" ||
      (item.type !== "user_message" && item.type !== "assistant_message")
    )
      continue;
    if (
      item.type === "user_message" &&
      (item.idleCompaction || item.senderThreadId || item.workflowScript)
    )
      continue;
    const text = item.text.trim();
    if (!text) continue;
    tokens -= estimateTextTokens(text);
    if (tokens < 0 || history.length >= 128) break;
    history.push({ role: item.type === "user_message" ? "user" : "assistant", text });
  }
  return history.reverse();
}

const error = (message: string) => new LiveVoiceError({ message });
const isVoiceError = Schema.is(LiveVoiceError);
const sameCall = Schema.toEquivalence(LiveVoiceTarget);
export const makeLiveVoice = Effect.gen(function* () {
  const store = yield* ProjectionStoreV2;
  const sink = yield* EventSinkV2;
  const lock = yield* ThreadCommandExecutor;
  const sessions = yield* ProviderSessionManagerV2;
  const policy = yield* RuntimePolicyV2;
  const compactions = yield* BackgroundCompactions;
  let active: { target: LiveVoiceTarget; stop: Deferred.Deferred<void> } | undefined;
  const held = (id: ThreadId) => active?.target.threadId === id;
  const stop = (target: LiveVoiceTarget) =>
    Effect.suspend(() =>
      active && sameCall(active.target, target)
        ? Deferred.succeed(active.stop, undefined).pipe(Effect.asVoid)
        : Effect.fail(error("This Live Voice call is no longer active.")),
    );
  const run = Effect.fn("LiveVoice.run")(function* (
    input: LiveVoiceInput,
    signal: Deferred.Deferred<void>,
    answer: (sdp: string) => Effect.Effect<void>,
  ) {
    const { threadId, nativeId } = input;
    const records = yield* store.getThreadRecords(threadId, [
      "runs",
      "runtimeRequests",
      "providerThreads",
      "providerSessions",
      "providerTurns",
      "turnItems",
    ]);
    const { thread, providerThreads } = records;
    const providerThread = providerThreads.find((t) => t.id === thread.activeProviderThreadId);
    if (
      !providerThread ||
      providerThread.nativeThreadRef?.driver !== "codex" ||
      providerThread.nativeThreadRef.nativeId !== nativeId ||
      providerThread.nativeThreadRef.strength !== "strong" ||
      providerThread.appThreadId !== threadId ||
      providerThread.providerSessionId === null ||
      providerThread.providerInstanceId !== thread.modelSelection.instanceId ||
      thread.lineage.sideChat ||
      thread.lineage.relationshipToParent === "subagent" ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      (thread.handoff && thread.handoff.state !== "failed") ||
      !["idle", "not_loaded", "closed"].includes(providerThread.status)
    )
      return yield* error("Open an existing idle local Codex conversation.");
    if (
      records.runs.some(
        (r) =>
          !["completed", "interrupted", "cancelled", "failed", "rolled_back"].includes(r.status),
      ) ||
      records.runtimeRequests.some((r) => r.status === "pending") ||
      records.providerTurns.some((t) => t.status === "running") ||
      providerThreads.some(
        (t) =>
          t.status === "active" || t.goal?.status === "active" || t.pendingBackgroundTasks?.length,
      ) ||
      (yield* compactions.has(providerThread.id))
    )
      return yield* error("Finish pending work and approvals before starting Live Voice.");
    const initialItems = liveVoiceHistory(records.turnItems);
    if (!initialItems.length)
      return yield* error("Live Voice needs recent text that fits in the Codex voice context.");
    const { modelSelection } = thread;
    const providerSessionId = providerThread.providerSessionId;
    const previous = records.providerSessions.find((s) => s.id === providerSessionId);
    const runtimePolicy = yield* policy.resolve({ thread, modelSelection });
    const session = yield* sessions.open({
      threadId,
      providerSessionId,
      modelSelection,
      runtimePolicy,
      expectedDriver: providerThread.driver,
      initialNativeThreadId: nativeId,
      ...(previous ? { resumeFromSession: previous } : {}),
    });
    const voice = session.liveVoice;
    if (!voice) return yield* error("This provider does not support Live Voice.");
    yield* sessions.holdForTurnStart(
      { providerSessionId, providerThreadId: providerThread.id, runOrdinal: "voice" },
      Effect.gen(function* () {
        // The manager reuses its loaded thread, resuming only if it was already cold.
        const current = yield* session.resumeThread({
          threadId,
          providerThread,
          modelSelection,
          runtimePolicy,
        });
        if (
          current.nativeThreadRef?.nativeId !== nativeId ||
          (yield* session.hasPendingBackgroundWorkForThread?.(current) ?? Effect.succeed(false))
        )
          return yield* error("The original Codex thread is unavailable or busy.");
        if (yield* Deferred.isDone(signal)) return;
        const messages: ImportedHistoryMessage[] = [];
        const save = Effect.gen(function* () {
          if (!messages.length) return;
          const ordinal = yield* store.getNextTurnItemOrdinal(threadId);
          yield* sink.write({
            events: messages.flatMap((message, index) =>
              importedMessageEvents({
                prefix: "live-voice",
                threadId,
                index: ordinal + index - 1,
                message,
              }),
            ),
          });
        });
        // The native tail flush supplies model context. Project text for display only,
        // never dispatch another user turn or send the transcript as a prompt.
        const result = yield* Effect.exit(
          voice({
            ...input,
            initialItems,
            answer,
            stop: Deferred.await(signal),
            transcript: (role, text) =>
              messages.push({ role, text, createdAt: DateTime.formatIso(DateTime.nowUnsafe()) }),
          }),
        ).pipe(Effect.onInterrupt(() => save.pipe(Effect.ignore)));
        yield* save.pipe(
          Effect.mapError(() => error("Could not save the voice transcript in Hydrogen.")),
        );
        return yield* result;
      }),
    );
  });
  const start = (input: LiveVoiceInput) =>
    Stream.callback<LiveVoiceEvent, LiveVoiceError>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Deferred.make<void>();
        // Opening a cold session also takes the command lock. Reserve before opening.
        yield* Effect.acquireUseRelease(
          lock.withLock(
            input.threadId,
            Effect.suspend(() => {
              if (active) return Effect.fail(error("End the active Live Voice call first."));
              active = { target: input, stop: signal };
              return Effect.void;
            }),
          ),
          () =>
            run(input, signal, (sdp) =>
              Queue.offer(queue, { type: "answer", sdp }).pipe(Effect.asVoid),
            ),
          () =>
            Effect.sync(() => {
              active = undefined;
            }),
        );
        yield* Queue.offer(queue, { type: "ended" });
        yield* Queue.end(queue);
      }).pipe(
        Effect.mapError((cause) =>
          isVoiceError(cause)
            ? cause
            : error("Could not use the existing Codex thread. Check the provider and try again."),
        ),
      ),
    );
  return { start, stop, held };
});
