import { LiveVoiceError } from "@t3tools/contracts";
import type { ProviderAdapterSessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import type { CodexAppServerClient } from "effect-codex-app-server/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

type LiveVoice = NonNullable<ProviderAdapterSessionRuntime["liveVoice"]>;
const failure = (message: string) => new LiveVoiceError({ message });
const unavailable = failure(
  "Codex Live Voice could not connect. Check ChatGPT sign-in, network access and Codex WebRTC support.",
);

// Register once per app-server process. Media travels directly between WebRTC peers.
// Only final transcripts are projected. V3 also emits overlapping item and text deltas.
export const makeCodexLiveVoice = Effect.fn("CodexLiveVoice.make")(function* (
  client: CodexAppServerClient["Service"],
) {
  const calls = new Map<
    string,
    {
      answer: Deferred.Deferred<string>;
      closed: Deferred.Deferred<void>;
      failed: Deferred.Deferred<void>;
      transcript: Parameters<LiveVoice>[0]["transcript"];
    }
  >();
  yield* client.handleServerNotification("thread/realtime/sdp", ({ threadId, sdp }) => {
    const call = calls.get(threadId);
    return call ? Deferred.succeed(call.answer, sdp).pipe(Effect.asVoid) : Effect.void;
  });
  yield* client.handleServerNotification(
    "thread/realtime/transcript/done",
    ({ threadId, role, text }) =>
      Effect.sync(() => {
        if ((role === "user" || role === "assistant") && text.trim())
          calls.get(threadId)?.transcript(role, text.trim());
      }),
  );
  yield* client.handleServerNotification("thread/realtime/error", ({ threadId }) => {
    const call = calls.get(threadId);
    return call ? Deferred.succeed(call.failed, undefined).pipe(Effect.asVoid) : Effect.void;
  });
  yield* client.handleServerNotification("thread/realtime/closed", ({ threadId }) => {
    const call = calls.get(threadId);
    return call ? Deferred.succeed(call.closed, undefined).pipe(Effect.asVoid) : Effect.void;
  });
  const run: LiveVoice = Effect.fn("CodexLiveVoice.run")(function* (
    input: Parameters<LiveVoice>[0],
  ) {
    const threadId = input.nativeId;
    const { account } = yield* client.request("account/read", { refreshToken: false }).pipe(
      Effect.timeout("10 seconds"),
      Effect.mapError(() => unavailable),
    );
    if (account?.type !== "chatgpt")
      return yield* failure("Live Voice requires Codex signed in with ChatGPT.");
    const call = {
      answer: yield* Deferred.make<string>(),
      closed: yield* Deferred.make<void>(),
      failed: yield* Deferred.make<void>(),
      transcript: input.transcript,
    };
    if (calls.has(threadId)) return yield* failure("Live Voice is already running on this thread.");
    calls.set(threadId, call);
    let sent = false;
    const finish = Effect.gen(function* () {
      if (!sent || (yield* Deferred.isDone(call.closed))) return;
      sent = false;
      yield* client.raw.request("thread/realtime/stop", { threadId });
      yield* Deferred.await(call.closed);
    }).pipe(
      Effect.timeout("8 seconds"),
      Effect.mapError(() =>
        failure("Codex did not confirm voice shutdown. Check the thread before continuing."),
      ),
    );
    const begin = Effect.gen(function* () {
      yield* client.raw
        .request("thread/realtime/start", {
          threadId,
          voiceSessionId: input.callId,
          version: "v3",
          model: "gpt-live-1.2",
          outputModality: "audio",
          transport: { type: "webrtc", sdp: input.offer },
          includeStartupContext: true,
          initialItems: input.initialItems,
          flushTranscriptTailOnSessionEnd: true,
          // Keep work and approvals in Hydrogen's normal typed run lifecycle.
          clientManagedHandoffs: true,
          realtimeStartInstructions:
            "Use voice for conversation. Ask the user to switch back to typing for tool use or changes. Do not execute tasks during this call.",
        })
        .pipe(
          Effect.timeout("10 seconds"),
          Effect.tap(() =>
            Effect.sync(() => {
              sent = true;
            }),
          ),
          Effect.uninterruptible,
        );
      yield* input.answer(yield* Deferred.await(call.answer));
    }).pipe(Effect.timeout("25 seconds"));
    const disconnected = Effect.raceFirst(
      Deferred.await(call.failed),
      Deferred.await(call.closed),
    ).pipe(Effect.andThen(Effect.fail(unavailable)));
    yield* begin.pipe(
      Effect.andThen(input.stop),
      Effect.raceFirst(disconnected),
      Effect.raceFirst(client.awaitTermination),
      Effect.mapError(() => unavailable),
      Effect.andThen(finish),
      Effect.ensuring(finish.pipe(Effect.ignore)),
      Effect.ensuring(
        Effect.sync(() => {
          calls.delete(threadId);
        }),
      ),
    );
  });
  return run;
});
