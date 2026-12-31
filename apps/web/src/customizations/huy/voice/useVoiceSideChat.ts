import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { CommandId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Atom from "effect/reactivity/Atom";
import { useMessages, msg } from "gt-react";
import { useRef } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { newThreadId, randomUUID } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { readThreadShell, waitForThreadShell } from "~/state/entities";
import { environmentThreadShells, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

const emptyShells = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);

function matches(shell: EnvironmentThreadShell, parent: ScopedThreadRef, model: ModelSelection) {
  return (
    shell.environmentId === parent.environmentId &&
    shell.lineage.parentThreadId === parent.threadId &&
    shell.lineage.sideChat &&
    shell.lineage.voiceSideChat &&
    shell.archivedAt === null &&
    shell.modelSelection.instanceId === model.instanceId
  );
}

// A voice fork has no starter turn, draft or full history transfer. Keep its retry
// state separate from ordinary side chats so a typed question can't claim it.
export function useVoiceSideChat(
  parent: ScopedThreadRef,
  model: ModelSelection | null,
  runtimeMode: RuntimeMode,
  onError: (message: string) => void,
) {
  const m = useMessages();
  const fork = useAtomCommand(threadEnvironment.forkSideChat, { reportFailure: false });
  const setMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const discard = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const pending = useRef<{
    parentKey: string;
    model: ModelSelection;
    commandId: CommandId;
    targetThreadId: ThreadId;
  } | null>(null);
  // The side tab list only tracks changes to presentation, not provider switches.
  const voiceId = useAtomValue(
    model ? environmentThreadShells.quietThreadShellsAtom : emptyShells,
    (shells) => (model ? (shells.find((s) => matches(s, parent, model))?.id ?? null) : null),
  );
  const open = useStableCallback(async (current: () => boolean) => {
    if (!model || !current()) return null;
    const { environmentId, threadId: sourceThreadId } = parent;
    const parentKey = scopedThreadKey(parent);
    const prior = pending.current;
    const retry =
      prior?.parentKey === parentKey && prior.model.instanceId === model.instanceId ? prior : null;
    const creating = !voiceId || voiceId === retry?.targetThreadId;
    const targetThreadId = voiceId ?? retry?.targetThreadId ?? newThreadId();
    const target = scopeThreadRef(environmentId, targetThreadId);
    if (!voiceId) {
      const request = retry ?? {
        parentKey,
        model,
        commandId: CommandId.make(randomUUID()),
        targetThreadId,
      };
      pending.current = request;
      const result = await fork({
        environmentId,
        input: {
          commandId: request.commandId,
          sourceThreadId,
          targetThreadId,
          // oxlint-disable-next-line t3code/no-untranslated-copy -- stored on the server as the shared thread title
          title: "Voice chat",
          voiceModelSelection: request.model,
        },
      });
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return null;
        if (pending.current === request && !isAtomCommandOutcomeUnknown(result))
          pending.current = null;
        if (current())
          onError(
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              m(msg("Could not start a side chat.")),
          );
        return null;
      }
      if (!current()) return null;
      if (!(await waitForThreadShell(target))) {
        if (current())
          onError(m(msg("The side chat was created, but it did not reach this client.")));
        return null;
      }
    }
    if (!current()) return null;
    const child = readThreadShell(target);
    if (!child || !matches(child, parent, model)) {
      pending.current = null;
      onError(m(msg("The side chat is no longer available.")));
      return null;
    }
    if (creating && child.runtimeMode !== runtimeMode) {
      const mode = await setMode({
        environmentId,
        input: { threadId: targetThreadId, runtimeMode, createdAt: new Date().toISOString() },
      });
      if (mode._tag === "Failure") {
        if (!current()) return null;
        pending.current = null;
        void discard({ environmentId, input: { threadId: targetThreadId, onlyIfUnused: true } });
        if (!isAtomCommandInterrupted(mode))
          onError(
            thrownErrorMessage(squashAtomCommandFailure(mode), m) ??
              m(msg("Could not set the side chat's permission mode.")),
          );
        return null;
      }
    }
    if (!current()) return null;
    pending.current = null;
    useRightPanelStore.getState().openThread(parent, targetThreadId);
    return scopedThreadKey(target);
  });
  return model ? { reuse: !!voiceId, open } : null;
}
