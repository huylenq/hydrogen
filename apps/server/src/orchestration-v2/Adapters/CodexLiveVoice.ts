import { LiveVoiceError } from "@t3tools/contracts/rpc";
import type { ProviderAdapterSessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import type { CodexAppServerClient } from "effect-codex-app-server/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const isVoiceError = Schema.is(LiveVoiceError);
const isHandoff = Schema.is(
  Schema.Struct({ type: Schema.Literal("handoff_request"), input_transcript: Schema.String }),
);
const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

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
      failed: Deferred.Deferred<LiveVoiceError>;
      adopt: Parameters<LiveVoice>[0]["adopt"];
      hasTranscriptItems?: boolean;
      pending?: string;
      turnId?: string;
      readback?: string;
      spoken?: string;
      adopted?: string;
      transcript: Parameters<LiveVoice>[0]["transcript"];
    }
  >();
  yield* client.handleServerNotification("thread/realtime/sdp", ({ threadId, sdp }) => {
    const call = calls.get(threadId);
    return call ? Deferred.succeed(call.answer, sdp).pipe(Effect.asVoid) : Effect.void;
  });
  yield* client.handleServerNotification("thread/realtime/itemAdded", ({ threadId, item }) =>
    Effect.sync(() => {
      const call = calls.get(threadId);
      if (call && isHandoff(item)) call.pending = item.input_transcript.trim();
    }),
  );
  // V3 completes transcript items even when hang-up cuts a reply short. The flat
  // stream repeats normal completions but omits that tail. Use one stream per call.
  const completeTranscript = Effect.fnUntraced(function* (
    threadId: string,
    role: string,
    text: string,
    source: "item" | "flat",
  ) {
    const call = calls.get(threadId);
    if (!call || (call.hasTranscriptItems && source === "flat")) return;
    if (source === "item") call.hasTranscriptItems = true;
    const body = text.trim();
    if (!body || (role !== "user" && role !== "assistant")) return;
    // The final transcript can precede or follow the handoff. The adopted run owns its prompt.
    if (role === "user") {
      const duplicate = call.adopted && words(call.adopted) === words(body);
      delete call.adopted;
      if (duplicate) return;
      delete call.readback;
      call.spoken = body;
    } else {
      delete call.spoken;
      const readback = call.readback;
      delete call.readback;
      if (readback) {
        const spoken = words(body);
        if (spoken === readback || (readback.length > 30 && spoken.endsWith(readback))) return;
      }
    }
    yield* call.transcript(role, body).pipe(Effect.catch((e) => Deferred.succeed(call.failed, e)));
  });
  yield* client.handleServerNotification("thread/realtime/item/completed", ({ threadId, item }) =>
    item.type === "transcriptSegment"
      ? completeTranscript(threadId, item.role, item.text, "item")
      : Effect.void,
  );
  yield* client.handleServerNotification(
    "thread/realtime/transcript/done",
    ({ threadId, role, text }) => completeTranscript(threadId, role, text, "flat"),
  );
  yield* client.handleServerNotification("thread/realtime/error", ({ threadId }) => {
    const call = calls.get(threadId);
    return call ? Deferred.succeed(call.failed, unavailable).pipe(Effect.asVoid) : Effect.void;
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
      failed: yield* Deferred.make<LiveVoiceError>(),
      adopt: input.adopt,
      transcript: input.transcript,
    };
    if (calls.has(threadId)) return yield* failure("Live Voice is already running on this thread.");
    calls.set(threadId, call);
    let needsStop = false;
    const finish = Effect.gen(function* () {
      if (!needsStop || (yield* Deferred.isDone(call.closed))) return;
      needsStop = false;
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
          includeStartupContext: input.includeStartupContext ?? true,
          ...(input.sideChatInstructions
            ? { realtimeStartInstructions: input.sideChatInstructions }
            : {}),
          initialItems: [
            {
              role: "developer",
              text: [
                input.sideChatInstructions &&
                  "Delegate main thread lookups and explicitly requested sends to the Codex task agent.",
                input.sideChatInstructions,
                "The following messages are past task context. Wait for the user's new spoken request. When you delegate a request, wait for the task result and use that answer. If asked to read it aloud, read the full final answer verbatim without rewriting it.",
              ]
                .filter(Boolean)
                .join("\n"),
            },
            ...input.initialItems,
          ],
          flushTranscriptTailOnSessionEnd: true,
          // Codex starts the delegated turn itself and forwards its result to the voice model.
          clientManagedHandoffs: false,
          delegationAckFiller: false,
        })
        .pipe(
          // A missing acknowledgement can still leave an active session. An explicit
          // rejection must not stop a call we did not start.
          Effect.timeoutOption("10 seconds"),
          Effect.flatMap((ack) => {
            needsStop = true;
            return Option.isSome(ack) ? Effect.void : Effect.fail(unavailable);
          }),
          Effect.uninterruptible,
        );
      yield* input.answer(yield* Deferred.await(call.answer));
    }).pipe(Effect.timeout("25 seconds"));
    const disconnected = Effect.raceFirst(
      Deferred.await(call.failed).pipe(Effect.flatMap(Effect.fail)),
      Deferred.await(call.closed).pipe(Effect.andThen(Effect.fail(unavailable))),
    );
    yield* begin.pipe(
      Effect.andThen(input.stop),
      Effect.raceFirst(disconnected),
      Effect.raceFirst(client.awaitTermination),
      Effect.mapError((e) => (isVoiceError(e) ? e : unavailable)),
      Effect.andThen(finish),
      // Final transcript notifications may still arrive during stop, after the race above.
      Effect.andThen(
        Effect.gen(function* () {
          if (yield* Deferred.isDone(call.failed))
            return yield* Deferred.await(call.failed).pipe(Effect.flatMap(Effect.fail));
        }),
      ),
      Effect.ensuring(finish.pipe(Effect.ignore)),
      Effect.ensuring(
        Effect.sync(() => {
          calls.delete(threadId);
        }),
      ),
    );
  });
  return Object.assign(run, {
    adoptTurn: Effect.fnUntraced(function* (threadId: string, turnId: string) {
      const call = calls.get(threadId);
      if (!call?.pending) return;
      const text = call.pending;
      delete call.pending;
      call.turnId = turnId;
      const reuse = call.spoken !== undefined && words(call.spoken) === words(text);
      if (!reuse) call.adopted = text;
      delete call.spoken;
      return yield* call
        .adopt(text, reuse)
        .pipe(Effect.tapError((e) => Deferred.succeed(call.failed, e)));
    }),
    recordReply(threadId: string, turnId: string, text: string) {
      const call = calls.get(threadId);
      if (call?.turnId === turnId) call.readback = words(text);
    },
  });
});
