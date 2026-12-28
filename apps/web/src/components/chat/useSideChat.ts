import { useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import {
  CommandId,
  type ModelSelection,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  makeUnconfirmedSideChatForks,
  sideChatHasStarted,
} from "@t3tools/client-runtime/unconfirmed-side-chat-fork";
import { useRef } from "react";

import { newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell, waitForThreadShell, useVoiceSideChatId } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

const unconfirmedForks = makeUnconfirmedSideChatForks(() => window.sessionStorage);

export type SideChatMessage = Pick<
  StartThreadTurnInput["message"],
  "text" | "attachments" | "context"
> & { readonly titleSeed: string };

type SideChatStart = {
  readonly message?: SideChatMessage;
  readonly draft?: string;
  readonly voice?: { model: ModelSelection; current: () => boolean };
};

/**
 * Starts side chats from `threadRef`, or offers none when it is null. `open` forks the thread,
 * sends `message` with `readSettings()` and shows the tab; it resolves false when the side chat did
 * not start. `openDraft` leaves `draft` unsent in the side chat's composer instead, and returns false
 * at once when another side chat is still starting, so the caller can keep what it would have sent.
 */
export function useSideChat(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly voiceModel?: ModelSelection | null;
  readonly readSettings: () => {
    readonly runtimeMode: RuntimeMode;
    readonly modelSelection: ModelSelection | undefined;
  };
  readonly onError: (message: string) => void;
}) {
  const m = useMessages();
  const pendingRef = useRef(false);
  const voiceId = useVoiceSideChatId(input.threadRef, input.voiceModel?.instanceId);
  const forkSideChat = useAtomCommand(threadEnvironment.forkSideChat, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const setThreadRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const reportFailure = (
    failure: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
    fallback: string,
  ) => {
    if (isAtomCommandInterrupted(failure)) return;
    const error = squashAtomCommandFailure(failure);
    input.onError(thrownErrorMessage(error, m) ?? fallback);
  };
  const start = async (
    threadRef: ScopedThreadRef,
    content: SideChatStart,
    reuseUnconfirmed = true,
  ): Promise<string | null> => {
    const { message, draft, voice } = content;
    const { runtimeMode, modelSelection } = input.readSettings();
    const reused =
      !voice && reuseUnconfirmed
        ? unconfirmedForks.readReusable(threadRef, (targetThreadId) =>
            readThreadShell(scopeThreadRef(threadRef.environmentId, targetThreadId)),
          )
        : null;
    const { targetThreadId, commandId } = reused ?? {
      targetThreadId: newThreadId(),
      commandId: CommandId.make(randomUUID()),
    };
    // Stored before sending so a reload while the fork is in flight still resends it.
    if (!voice) unconfirmedForks.write(threadRef, { targetThreadId, commandId });
    const fork = await forkSideChat({
      environmentId: threadRef.environmentId,
      input: {
        commandId,
        sourceThreadId: threadRef.threadId,
        targetThreadId,
        // oxlint-disable-next-line t3code/no-untranslated-copy -- stored on the server as the thread title, shared by every viewer
        title: voice ? "Voice chat" : "Side chat",
        ...(voice ? { voiceModelSelection: voice.model } : {}),
      },
    });
    const outcomeUnknown =
      fork._tag === "Failure" &&
      (isAtomCommandOutcomeUnknown(fork) || isAtomCommandInterrupted(fork));
    if (!voice && !outcomeUnknown) unconfirmedForks.write(threadRef, null);
    if (fork._tag === "Failure") {
      reportFailure(fork, m(msg("Could not start a side chat.")));
      return null;
    }
    // Drops the empty side chat a failed start leaves behind; one that got its message stays.
    const discard = () =>
      void deleteThread({
        environmentId: threadRef.environmentId,
        input: { threadId: targetThreadId, onlyIfUnused: true },
      });
    const targetRef = scopeThreadRef(threadRef.environmentId, targetThreadId);
    if (!(await waitForThreadShell(targetRef))) {
      discard();
      // The resent fork's side chat was deleted since; start a new one instead.
      if (reused !== null) return start(threadRef, content, false);
      input.onError(m(msg("The side chat was created, but it did not reach this client.")));
      return null;
    }
    const sideChat = readThreadShell(targetRef);
    if (sideChat === null) {
      input.onError(m(msg("The side chat is no longer available.")));
      discard();
      return null;
    }
    // A reused side chat not yet loaded at the retry may turn out to have its own run.
    if (reused !== null && sideChatHasStarted(sideChat)) return start(threadRef, content, false);
    if (runtimeMode !== sideChat.runtimeMode) {
      const mode = await setThreadRuntimeMode({
        environmentId: threadRef.environmentId,
        input: { threadId: targetThreadId, runtimeMode, createdAt: new Date().toISOString() },
      });
      if (mode._tag === "Failure") {
        reportFailure(mode, m(msg("Could not set the side chat's permission mode.")));
        discard();
        return null;
      }
    }
    if (voice) {
      if (
        !voice.current() ||
        !sideChat.lineage.voiceSideChat ||
        sideChat.modelSelection.instanceId !== voice.model.instanceId
      ) {
        discard();
        if (voice.current()) input.onError(m(msg("Could not start a side chat.")));
        return null;
      }
    }
    // Send before showing the tab: closing a tab whose side chat has no run deletes it.
    if (message) {
      const { titleSeed, ...content } = message;
      const turn = await startThreadTurn({
        environmentId: threadRef.environmentId,
        input: {
          threadId: targetThreadId,
          message: { messageId: newMessageId(), role: "user", ...content },
          ...(modelSelection === undefined ? {} : { modelSelection }),
          titleSeed,
          runtimeMode,
          interactionMode: "default",
          createdAt: new Date().toISOString(),
          // The server confirms a resent command id from its receipt, so a lost reply cannot
          // restore a question it already accepted.
          resendUntilAnswered: true,
        },
      });
      if (turn._tag === "Failure") {
        reportFailure(turn, m(msg("Could not send the side chat message.")));
        discard();
        return null;
      }
    } else if (!voice) {
      const drafts = useComposerDraftStore.getState();
      if (modelSelection !== undefined) drafts.setModelSelection(targetRef, modelSelection);
      if (draft !== undefined) drafts.setPrompt(targetRef, draft);
    }
    useRightPanelStore.getState().openThread(threadRef, targetThreadId);
    return scopedThreadKey(targetRef);
  };
  const begin = async (content: SideChatStart) => {
    const { threadRef } = input;
    if (!threadRef || pendingRef.current) return null;
    pendingRef.current = true;
    return start(threadRef, content).finally(() => {
      pendingRef.current = false;
    });
  };
  return {
    available: input.threadRef !== null,
    voiceId,
    openVoice: useStableCallback(async (current: () => boolean) => {
      const { threadRef, voiceModel } = input;
      if (!threadRef || !voiceModel || !current()) return null;
      if (voiceId) {
        useRightPanelStore.getState().openThread(threadRef, voiceId);
        return scopedThreadKey(scopeThreadRef(threadRef.environmentId, voiceId));
      }
      return begin({ voice: { model: voiceModel, current } });
    }),
    open: useStableCallback(
      async (message?: SideChatMessage) => (await begin(message ? { message } : {})) !== null,
    ),
    openDraft: useStableCallback((draft: string) => {
      if (!input.threadRef || pendingRef.current) return false;
      void begin({ draft });
      return true;
    }),
  };
}
