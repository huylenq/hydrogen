/* oxlint-disable effecttsgo/node-builtin-import -- The test fixture generates and inspects a real ACP subprocess protocol and executable paths. */
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { execScriptSource, writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import {
  ProviderAdapterRuntimePolicy,
  type ProviderAdapter,
  type ProviderAdapterEvent,
  type ProviderAdapterSessionRuntime,
} from "@t3tools/provider-core/server/ProviderAdapter";

const peer = NodeURL.fileURLToPath(
  new URL("../../provider/testFixtures/hermesMockPeer.mjs", import.meta.url),
);

export const hermesTestRuntimePolicy = ProviderAdapterRuntimePolicy.make({
  runtimeMode: "approval-required",
  interactionMode: "default",
  cwd: process.cwd(),
});

/**
 * Writes a `hermes` executable backed by the mock ACP peer. It records each
 * launch's argv and every JSON-RPC line it receives.
 */
export const writeHermesMockCli = Effect.fn("writeHermesMockCli")(function* (
  environment: Record<string, string> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "hermes-peer-" });
  const log = NodePath.join(directory, "requests.jsonl");
  const argvLog = NodePath.join(directory, "argv.log");
  const binaryPath = writeFakeCli({
    directory,
    name: "hermes",
    source: execScriptSource({ scriptPath: peer }),
    env: { HERMES_TEST_LOG: log, HERMES_TEST_ARGV_LOG: argvLog, ...environment },
  });
  return {
    directory,
    binaryPath,
    argv: fs.readFileString(argvLog).pipe(Effect.map((text) => text.trim().split("\n"))),
    requests: fs.readFileString(log).pipe(
      Effect.map((text) =>
        text
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                readonly method?: string;
                readonly params?: { readonly value?: unknown };
              },
          ),
      ),
    ),
  };
});

let sessionOrdinal = 0;

/** Opens a provider session and buffers its events for `nextEvent`. */
export const openHermesSession = Effect.fn("openHermesSession")(function* (
  adapter: ProviderAdapter["Service"],
  modelSelection: ModelSelection,
  initialNativeThreadId?: string,
  policy = hermesTestRuntimePolicy,
) {
  sessionOrdinal += 1;
  const threadId = ThreadId.make(`hermes-thread-${sessionOrdinal}`);
  const session = yield* adapter.openSession({
    threadId,
    providerSessionId: ProviderSessionId.make(`hermes-session-${sessionOrdinal}`),
    modelSelection,
    runtimePolicy: policy,
    ...(initialNativeThreadId === undefined ? {} : { initialNativeThreadId }),
  });
  const events = yield* Queue.unbounded<ProviderAdapterEvent>();
  yield* session.events.pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  const providerThread = yield* session.ensureThread({
    threadId,
    modelSelection,
    runtimePolicy: policy,
  });
  return { session, threadId, events, providerThread };
});

export const nextEvent = <T extends ProviderAdapterEvent["type"]>(
  events: Queue.Queue<ProviderAdapterEvent>,
  type: T,
) =>
  Effect.gen(function* () {
    while (true) {
      const event = yield* Queue.take(events);
      if (event.type === type) return event as Extract<ProviderAdapterEvent, { type: T }>;
    }
  });

export interface HermesTurnRequest {
  readonly session: ProviderAdapterSessionRuntime;
  readonly events: Queue.Queue<ProviderAdapterEvent>;
  readonly threadId: ThreadId;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly text: string;
  readonly ordinal: number;
  readonly modelSelection: ModelSelection;
}

export const startHermesTurn = Effect.fn("startHermesTurn")(function* (input: HermesTurnRequest) {
  const now = yield* DateTime.now;
  const suffix = `${input.threadId}:${input.ordinal}`;
  yield* input.session.startTurn({
    appThread: {
      createdBy: "user",
      creationSource: "web",
      id: input.threadId,
      projectId: ProjectId.make(`project:${input.threadId}`),
      title: "Hermes adapter test",
      providerInstanceId: input.modelSelection.instanceId,
      modelSelection: input.modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: input.providerThread.id,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: input.threadId },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    threadId: input.threadId,
    runId: RunId.make(`run:${suffix}`),
    runOrdinal: input.ordinal,
    providerTurnOrdinal: input.ordinal,
    attemptId: RunAttemptId.make(`attempt:${suffix}`),
    rootNodeId: NodeId.make(`node:${suffix}`),
    providerThread: input.providerThread,
    message: {
      createdBy: "user",
      creationSource: "web",
      messageId: MessageId.make(`message:${suffix}`),
      text: input.text,
      attachments: [],
    },
    modelSelection: input.modelSelection,
    runtimePolicy: hermesTestRuntimePolicy,
  });
});

/** Runs one turn and returns its terminal event. */
export const runHermesTurn = (input: HermesTurnRequest) =>
  startHermesTurn(input).pipe(Effect.andThen(nextEvent(input.events, "turn.terminal")));
