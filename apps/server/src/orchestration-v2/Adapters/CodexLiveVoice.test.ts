import { assert, it } from "@effect/vitest";
import { LiveVoiceError } from "@t3tools/contracts/rpc";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { codexRpcError, makeFakeCodexClient } from "./CodexFakeClient.ts";
import { makeCodexLiveVoice } from "./CodexLiveVoice.ts";

it.effect(
  "Live Voice waits for scoped WebRTC signaling and a confirmed close, with ChatGPT auth only",
  () =>
    Effect.gen(function* () {
      const threadId = "voice-native";
      let auth = "apiKey";
      let startResult: "success" | "timeout" | "refusal" = "success";
      const calls: string[] = [];
      const { client } = yield* makeFakeCodexClient({
        onRequest: (method, params, controller, other) => {
          if (method === "account/read") return Effect.succeed({ account: { type: auth } });
          calls.push(method);
          if (method === "thread/realtime/start")
            return Effect.gen(function* () {
              if (startResult === "timeout") return yield* Effect.never;
              if (startResult === "refusal")
                return yield* codexRpcError(method, -32600, "Already active");
              assert.include(params as Record<string, unknown>, {
                threadId,
                version: "v3",
                clientManagedHandoffs: false,
                delegationAckFiller: false,
                flushTranscriptTailOnSessionEnd: true,
                includeStartupContext: true,
              });
              const history = (params as { initialItems: { role: string; text: string }[] })
                .initialItems;
              assert.equal(history[0]?.role, "developer");
              assert.include(history[0]?.text, "past task context");
              if (calls.length === 1) {
                assert.propertyVal(
                  params as object,
                  "realtimeStartInstructions",
                  "Check parent-42 only when asked.",
                );
                assert.include(history[0]?.text, "Check parent-42 only when asked.");
                assert.deepEqual(history.slice(1), [{ role: "user", text: "previous" }]);
              } else {
                assert.notProperty(params as object, "realtimeStartInstructions");
                assert.notInclude(history[0]?.text, "parent-42");
              }
              yield* controller.emitNotification("thread/realtime/sdp", {
                threadId: "foreign",
                sdp: "wrong",
              });
              yield* controller.emitNotification("thread/realtime/transcript/done", {
                threadId: "foreign",
                role: "user",
                text: "wrong",
              });
              yield* controller.emitNotification("thread/realtime/sdp", {
                threadId,
                sdp: "answer",
              });
              // A normal Codex V3 segment is followed by a second, flat completion.
              yield* controller.emitNotification("thread/realtime/item/completed", {
                threadId,
                item: {
                  id: "question",
                  realtimeSessionId: "session",
                  type: "transcriptSegment",
                  role: "user",
                  text: "hello",
                },
              });
              yield* controller.emitNotification("thread/realtime/transcript/done", {
                threadId,
                role: "user",
                text: "hello",
              });
              return {};
            });
          if (method === "thread/realtime/stop")
            return Effect.gen(function* () {
              // Hanging up mid-reply only produces the item completion.
              yield* controller.emitNotification("thread/realtime/item/completed", {
                threadId,
                item: {
                  id: "reply",
                  realtimeSessionId: "session",
                  type: "transcriptSegment",
                  role: "assistant",
                  text: "hi",
                },
              });
              yield* controller.emitNotification("thread/realtime/closed", {
                threadId,
                reason: "requested",
              });
              return {};
            });
          return other();
        },
      });
      const voice = yield* makeCodexLiveVoice(client);
      const seen: string[] = [];
      const call = voice({
        threadId: ThreadId.make("voice"),
        nativeId: threadId,
        callId: "scratch",
        offer: "offer",
        sideChatInstructions: "Check parent-42 only when asked.",
        initialItems: [{ role: "user", text: "previous" }],
        answer: (sdp) =>
          Effect.sync(() => {
            seen.push(sdp);
          }),
        stop: Effect.void,
        adopt: () => Effect.die("Unexpected handoff"),
        transcript: (role, text) =>
          Effect.sync(() => {
            seen.push(role + " " + text);
          }),
      });
      assert.isTrue(Exit.isFailure(yield* Effect.exit(call)));
      assert.deepEqual(calls, []);
      auth = "chatgpt";
      yield* call;
      assert.deepEqual(calls, ["thread/realtime/start", "thread/realtime/stop"]);
      assert.deepEqual(seen, ["user hello", "answer", "assistant hi"]);
      const ready = yield* Deferred.make<void>();
      const pending = yield* voice({
        threadId: ThreadId.make("voice"),
        nativeId: threadId,
        callId: "next",
        offer: "offer",
        initialItems: [],
        answer: () => Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
        stop: Effect.never,
        adopt: () => Effect.die("Unexpected handoff"),
        transcript: () => Effect.void,
      }).pipe(Effect.forkChild);
      yield* Effect.raceFirst(Deferred.await(ready), Fiber.join(pending));
      yield* Fiber.interrupt(pending);
      assert.deepEqual(calls.slice(2), ["thread/realtime/start", "thread/realtime/stop"]);
      const failure = yield* Effect.flip(
        voice({
          threadId: ThreadId.make("voice"),
          nativeId: threadId,
          callId: "tail",
          offer: "offer",
          initialItems: [],
          answer: () => Effect.void,
          stop: Effect.void,
          adopt: () => Effect.die("unexpected task"),
          transcript: (role) =>
            role === "assistant"
              ? Effect.fail(new LiveVoiceError({ message: "tail failed" }))
              : Effect.void,
        }),
      );
      assert.equal(failure.message, "tail failed");
      startResult = "refusal";
      yield* Effect.flip(call);
      assert.equal(calls.at(-1), "thread/realtime/start");
      startResult = "timeout";
      const stalled = yield* call.pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust("11 seconds");
      yield* Fiber.join(stalled);
      assert.deepEqual(calls.slice(-2), ["thread/realtime/start", "thread/realtime/stop"]);
    }).pipe(Effect.scoped),
);
