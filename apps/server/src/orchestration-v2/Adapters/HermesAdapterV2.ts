import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type HermesSettings } from "@t3tools/contracts/settings";
import { type OrchestrationV2ProviderCapabilities } from "@t3tools/contracts/orchestrationV2";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import type { SelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/compat";
import * as EffectAcpErrors from "effect-acp/errors";

import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  AcpProviderCapabilities,
  makeAcpAdapter,
  type AcpAdapterFlavor,
  type AcpAdapterRuntimeInput,
} from "@t3tools/provider-acp/server/adapter";
import { acpPermissionDisposition } from "@t3tools/provider-acp/server/clientPolicy";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  acpSelectionTransition,
  type ProviderSelectionTransitionInput,
  type ProviderSelectionTransitionPlan,
} from "@t3tools/provider-core/server/selectionTransition";
import { isHermesProfileName, selectedHermesProfile } from "../../provider/HermesProfiles.ts";
import { hermesNativePrompt } from "../../provider/HermesSlashCommands.ts";
import {
  applyHermesModelSelection,
  hermesApprovalOptions,
  makeHermesAcpRuntime,
} from "../../provider/acp/HermesAcpSupport.ts";

const HERMES_PROVIDER = ProviderDriverKind.make("hermes");
const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);

/** Plan mode, rollback, and delegation are documented as unavailable for Hermes. */
export const HermesProviderCapabilitiesV2 = {
  ...AcpProviderCapabilities,
  sessions: {
    ...AcpProviderCapabilities.sessions,
    // Hermes switches models with `session/set_model`, not a model config option.
    supportsModelSwitchInSession: true,
  },
  threads: {
    ...AcpProviderCapabilities.threads,
    canRollbackThread: false,
  },
  checkpointing: {
    ...AcpProviderCapabilities.checkpointing,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
  },
} satisfies OrchestrationV2ProviderCapabilities;

export interface HermesAdapterV2Options {
  readonly instanceId: ProviderInstanceId;
  /** `homePath` is already resolved to the instance's Hermes home. */
  readonly settings: HermesSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly nativeLogging?: Parameters<typeof makeAcpAdapter>[0]["nativeLogging"];
  readonly continuationRequests?: Parameters<typeof makeAcpAdapter>[0]["continuationRequests"];
  /** Observes every session setup, so the driver can publish discovered models. */
  readonly onSessionStarted?: (
    started: AcpSessionRuntime.AcpSessionRuntimeStartResult,
  ) => Effect.Effect<void>;
  /** Whether a prompt confirmed backend access; slash commands and cancels report nothing. */
  readonly onTurnResult?: (succeeded: boolean) => Effect.Effect<void>;
  /** Receives the slash commands each session advertises. */
  readonly onAvailableCommands?: (
    commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
  ) => Effect.Effect<void>;
}

/** Hermes edit-approval modes; Auto asks like Supervised. */
function hermesSessionMode(
  runtimeMode: ProviderAdapter.ProviderAdapterRuntimePolicy["runtimeMode"],
) {
  return runtimeMode === "full-access"
    ? "dont_ask"
    : runtimeMode === "auto-accept-edits"
      ? "accept_edits"
      : "default";
}

/**
 * A profile is a launch argument and owns its sessions, so changing it needs a
 * new Hermes process; the previous profile's session is never loaded there.
 */
export function hermesSelectionTransition(
  input: ProviderSelectionTransitionInput,
): ProviderSelectionTransitionPlan {
  if (
    selectedHermesProfile(input.current.options) !== selectedHermesProfile(input.target.options)
  ) {
    return { type: "restart_session" };
  }
  return acpSelectionTransition({
    ...input,
    sessionCapabilities: {
      ...input.sessionCapabilities,
      sessions: { ...input.sessionCapabilities.sessions, supportsModelSwitchInSession: true },
    },
  });
}

/** Hermes reads slash commands only from the start of the first prompt block. */
const withNativeSlashCommands = (
  runtime: AcpSessionRuntime.AcpSessionRuntime["Service"],
): AcpSessionRuntime.AcpSessionRuntime["Service"] => ({
  ...runtime,
  prompt: (payload, options) => {
    const [first, ...rest] = payload.prompt;
    return runtime.prompt(
      first?.type === "text"
        ? { ...payload, prompt: [{ ...first, text: hermesNativePrompt(first.text) }, ...rest] }
        : payload,
      options,
    );
  },
});

/** Native slash commands and cancelled prompts say nothing about backend access. */
const observeTurnResults = (
  runtime: AcpSessionRuntime.AcpSessionRuntime["Service"],
  onTurnResult: (succeeded: boolean) => Effect.Effect<void>,
): AcpSessionRuntime.AcpSessionRuntime["Service"] => ({
  ...runtime,
  prompt: (payload, options) => {
    const first = payload.prompt[0];
    const isCommand = first?.type === "text" && first.text.trimStart().startsWith("/");
    if (isCommand) return runtime.prompt(payload, options);
    return runtime.prompt(payload, options).pipe(
      Effect.tap((result) =>
        result.stopReason === "cancelled"
          ? Effect.void
          : // Hermes also ends caught backend errors with end_turn; only
            // generated tokens prove that inference succeeded.
            onTurnResult(result.stopReason === "end_turn" && (result.usage?.outputTokens ?? 0) > 0),
      ),
      Effect.tapError(() => onTurnResult(false)),
    );
  },
});

function makeHermesAcpAdapterFlavor(
  options: HermesAdapterV2Options & { readonly profile: string },
): AcpAdapterFlavor {
  const makeRuntime = (input: AcpAdapterRuntimeInput) => {
    const { processEnvironment, runtimePolicy: _runtimePolicy, ...runtimeInput } = input;
    const runtime = makeHermesAcpRuntime({
      ...runtimeInput,
      hermesSettings: { ...options.settings, profile: options.profile },
      environment: { ...options.environment, ...processEnvironment },
    });
    const onTurnResult = options.onTurnResult;
    return runtime.pipe(
      Effect.map((created) => {
        const native = withNativeSlashCommands(created);
        return onTurnResult === undefined ? native : observeTurnResults(native, onTurnResult);
      }),
    );
  };
  return {
    driver: HERMES_PROVIDER,
    runtimeHarness: "Hermes",
    capabilities: HermesProviderCapabilitiesV2,
    compactViaAdvertisedCommand: true,
    advertisedCompactCommandName: "compress",
    makeRuntime,
    ...(options.onAvailableCommands === undefined
      ? {}
      : { onAvailableCommandsUpdate: options.onAvailableCommands }),
    applyModelSelection: ({ runtime, startResult, modelSelection }) =>
      applyHermesModelSelection({
        runtime,
        currentModel: startResult.sessionSetupResult.models?.currentModelId,
        model: modelSelection.model,
        reasoningEffort: getModelSelectionStringOptionValue(modelSelection, "reasoningEffort"),
      }).pipe(Effect.tap(() => options.onSessionStarted?.(startResult) ?? Effect.void)),
    lockSessionModeToPolicy: true,
    ownedModelOptionIds: ["hermesProfile", "reasoningEffort", "edit_approval_policy"],
    sessionModeForPolicy: (policy) => hermesSessionMode(policy.runtimeMode),
    permissionDisposition: (policy, request) =>
      acpPermissionDisposition(
        policy.runtimeMode === "auto" ? { ...policy, runtimeMode: "approval-required" } : policy,
        request,
      ),
    approvalOptions: hermesApprovalOptions,
    promptFailure: (cause) =>
      makeProviderFailure({
        cause,
        ...(isAcpRequestError(cause)
          ? { message: cause.errorMessage, code: String(cause.code), class: "provider_error" }
          : { class: "provider_error" }),
      }),
  };
}

/**
 * Each provider session runs one Hermes process for the profile its
 * conversation selected; every launch passes that profile explicitly.
 */
export const makeHermesAdapterV2 = Effect.fn("makeHermesAdapterV2")(function* (
  options: HermesAdapterV2Options,
) {
  // The ACP adapter is built per session because its flavor carries the
  // session's profile; capture its services once so sessions reuse them.
  const acpAdapterContext =
    yield* Effect.context<Effect.Services<ReturnType<typeof makeAcpAdapter>>>();
  return ProviderAdapter.ProviderAdapter.of({
    instanceId: options.instanceId,
    driver: HERMES_PROVIDER,
    getCapabilities: Effect.fn("HermesAdapterV2.getCapabilities")(() =>
      Effect.succeed(HermesProviderCapabilitiesV2),
    ),
    planSelectionTransition: Effect.fn("HermesAdapterV2.planSelectionTransition")((input) =>
      Effect.succeed(hermesSelectionTransition(input)),
    ),
    openSession: Effect.fn("HermesAdapterV2.openSession")(function* (
      input: ProviderAdapter.ProviderAdapterOpenSessionInput,
    ) {
      const profile = selectedHermesProfile(input.modelSelection.options);
      if (!isHermesProfileName(profile)) {
        return yield* new ProviderAdapter.ProviderAdapterProtocolError({
          driver: HERMES_PROVIDER,
          detail: `Invalid Hermes profile name '${profile}'.`,
        });
      }
      const acpAdapter = yield* makeAcpAdapter({
        instanceId: options.instanceId,
        flavor: makeHermesAcpAdapterFlavor({ ...options, profile }),
        selfInvocation: options.selfInvocation,
        ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
        ...(options.continuationRequests === undefined
          ? {}
          : { continuationRequests: options.continuationRequests }),
      }).pipe(Effect.provideContext(acpAdapterContext));
      const session = yield* acpAdapter.openSession(input);
      const requireTurnSupport = (turnInput: ProviderAdapter.ProviderAdapterTurnInput) => {
        if (turnInput.runtimePolicy.interactionMode === "plan") {
          return Effect.fail(
            new ProviderAdapter.ProviderAdapterProtocolError({
              driver: HERMES_PROVIDER,
              detail: "Hermes ACP does not support plan mode.",
            }),
          );
        }
        // The orchestrator restarts the session on a profile change; a turn that
        // still reaches this process would run under the wrong profile.
        const turnProfile = selectedHermesProfile(turnInput.modelSelection.options);
        return turnProfile === profile
          ? Effect.void
          : Effect.fail(
              new ProviderAdapter.ProviderAdapterProtocolError({
                driver: HERMES_PROVIDER,
                detail: `This Hermes session runs profile '${profile}', not '${turnProfile}'.`,
              }),
            );
      };
      const compactThread = session.compactThread;
      return {
        ...session,
        startTurn: (turnInput) =>
          requireTurnSupport(turnInput).pipe(Effect.andThen(session.startTurn(turnInput))),
        ...(compactThread === undefined
          ? {}
          : {
              compactThread: (turnInput: ProviderAdapter.ProviderAdapterTurnInput) =>
                requireTurnSupport(turnInput).pipe(Effect.andThen(compactThread(turnInput))),
            }),
      } satisfies ProviderAdapter.ProviderAdapterSessionRuntime;
    }),
  });
});
