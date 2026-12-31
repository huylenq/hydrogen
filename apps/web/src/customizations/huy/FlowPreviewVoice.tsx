import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import * as Option from "effect/Option";
import { XIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import {
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
} from "react";
import { ComposerPrimaryActions } from "../../components/chat/ComposerPrimaryActions";
import { ComposerDictationLevelPill } from "../../components/chat/ComposerSpeechButton";
import {
  environmentFileUploadLimit,
  fileAttachmentCapabilityBlockReason,
} from "../../components/chat/composerAttachmentFiles";
import { ComposerVoiceControls } from "../../components/chat/ComposerVoiceControls";
import { InlineAudioPreview } from "../../components/files/InlineAudioPreview";
import { recordingFile } from "../../components/files/voiceWaveform";
import { Button } from "../../components/ui/button";
import { Popover, PopoverClose, PopoverPopup } from "../../components/ui/popover";
import { composerSubmissionIntentForKey } from "../../composer-logic";
import { useClientSettings } from "../../hooks/useSettings";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { derivePhase } from "../../session-logic";
import type { ComposerFileAttachment } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { cn, newMessageId, randomUUID } from "../../lib/utils";
import { showModalFeedback } from "../../modalKeyboardStore";
import { useVoiceSpaceShortcut } from "./voice/dictationGestures";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { startComposerTurn } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

export interface FlowPreviewVoiceHandle {
  start(event: KeyboardEvent): boolean;
}

type VoiceDraft = { text: string; audio: ComposerFileAttachment | null };
const EMPTY_DRAFT: VoiceDraft = { text: "", audio: null };

// Both surfaces float over the same tile, outside the grid's measured rows.
const placement = {
  className: "absolute bottom-6 left-1/2 z-20 -translate-x-1/2 [position-anchor:--flow-voice]",
  style: { left: "anchor(center, 50%)", bottom: "calc(anchor(bottom, 0px) + 3.25rem)" },
};

/** A single transient voice draft for the focused preview. Never read or clear the chat draft. */
export function FlowPreviewVoice({
  ref,
  thread,
  open,
  onClose,
}: {
  ref: Ref<FlowPreviewVoiceHandle>;
  thread: EnvironmentThreadShell;
  open: boolean;
  onClose(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, id: threadId } = thread;
  const target = scopeThreadRef(environmentId, threadId);
  const live = useQuietThreadShell(target);
  const ownerKey = `flow-voice:${scopedThreadKey(target)}`;
  const phase = derivePhase(live?.runtime ?? null);
  const running = phase === "running" || phase === "connecting";
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const project = useProject(scopeProjectRef(environmentId, thread.projectId));
  const environment = useEnvironment(environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const disabled = !live || !permitted || environment?.connection.phase !== "connected";
  const config = environment?.serverConfig ?? null;
  const { maxFileAttachmentBytes, indirectRoute } = environmentFileUploadLimit(
    config,
    Option.getOrNull(usePreparedConnection(environmentId)),
  );
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const selection = live?.modelSelection ?? thread.modelSelection;
  const provider = providers?.find((item) => item.instanceId === selection.instanceId);
  const acceptsAudio =
    maxFileAttachmentBytes !== null &&
    provider?.models.some(
      (model) => model.slug === selection.model && model.supportsAudioInput === true,
    ) === true;
  const send = useOrchestrationCommand(startComposerTurn, { reportFailure: false });
  const [error, setError] = useState<string | null>(null);
  // Keep the current surface in place during upload, including on slow connections.
  const [sendingFrom, setSendingFrom] = useState<"meter" | "review" | null>(null);
  const sending = sendingFrom !== null;
  // Recording can finish and trigger submission before React commits the preview.
  const [preview, setPreview] = useState(EMPTY_DRAFT);
  const draft = useRef(preview);
  const updateDraft = (next: VoiceDraft) => {
    draft.current = next;
    setPreview(next);
  };
  const speech = useEnvironmentSpeechInput({
    environmentId,
    projectId: thread.projectId,
    projectName: project?.title,
    ownerKey,
    label: thread.title,
    disabled,
    acceptsAudio,
    inlineSetup: true,
    readsActivity: false,
    offerSetup: false,
    readDraft: () => {
      const { text } = draft.current;
      return { text, selection: { start: text.length, end: text.length } };
    },
    commitDraft: (text) => updateDraft({ text, audio: null }),
    attachAudio: async (wav) => {
      const file = recordingFile(wav);
      const audio: ComposerFileAttachment = {
        id: randomUUID(),
        type: "file",
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        file,
      };
      updateDraft({ text: "", audio });
    },
  });
  const ready = Boolean(preview.audio || preview.text.trim());
  const close = () => {
    speech.cancel();
    updateDraft(EMPTY_DRAFT);
    setError(null);
    onClose();
  };
  const dispatch = useStableCallback(async (text: string, from: "meter" | "review" = "meter") => {
    const { audio } = draft.current;
    if (disabled || sending || (!audio && !text.trim())) return;
    setSendingFrom(from);
    setError(null);
    const sendDraft = async () => {
      const files = audio ? [audio] : [];
      if (audio) {
        const reason = fileAttachmentCapabilityBlockReason(
          {
            files,
            environmentId,
            maxFileAttachmentBytes,
            indirectRoute,
            supportsAttachmentUploads: config !== null,
            attachmentUploadsCapabilityKnown: config !== null,
          },
          m,
        );
        if (reason || !acceptsAudio) throw new Error(reason ?? gt`Voice input is not available`);
        startAttachmentUpload({ environmentId, image: audio });
        await awaitAttachmentUploads([audio.id]);
      }
      const attachments = getUploadedAttachments({ environmentId, images: files });
      if (!attachments) throw new Error(gt`Upload failed`);
      const result = await send({
        environmentId,
        input: {
          threadId,
          runtimeMode: live.runtimeMode,
          interactionMode: live.interactionMode,
          dispatchMode: "queue",
          message: {
            messageId: newMessageId(),
            role: "user",
            text: text.trim() || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
            attachments,
          },
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      close();
    };
    await sendDraft()
      .catch((cause) => setError(thrownErrorMessage(cause, m) ?? gt`Failed to send message.`))
      .finally(() => {
        if (audio) releaseAttachmentUpload(audio.id);
        setSendingFrom(null);
      });
  });
  const canSend = !disabled && !sending && !speech.preparing && (ready || speech.blocksSubmission);
  const submit = () => {
    if (!canSend) return;
    if (ready) void dispatch(preview.text, "review");
    else speech.submitAfterDictation(dispatch);
  };
  const voiceSpace = useVoiceSpaceShortcut(speech, disabled);
  const press = (event: KeyboardEvent) => {
    if (sending || ready) return false;
    if (voiceSpace.press(event, dispatch)) return true;
    showModalFeedback(gt`Voice input is not available`);
    return false;
  };
  useImperativeHandle(ref, () => ({ start: press }));

  const anchor = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Claim the next keystroke on mount. The popover's deferred initial focus can leave Enter on the tile.
  const focusPopup = useStableCallback((node: HTMLDivElement | null) => {
    popup.current = node;
    node?.focus({ preventScroll: true });
  });
  const focusMeter = useStableCallback((node: HTMLButtonElement | null) => {
    node?.focus({ preventScroll: true });
  });
  if (!open) return null;
  const handleKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      event.target !== event.currentTarget ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!sending) close();
      return;
    }
    if (event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) press(event.nativeEvent);
      return;
    }
    if (event.key !== "Enter" || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (voiceSpace.stopWithEnter(event.nativeEvent)) return;
    const intent = composerSubmissionIntentForKey({
      event: event.nativeEvent,
      keybindings,
      context: { composerEmpty: false },
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isDraftThread: false,
      isRunning: running,
      sendShortcut,
      prompt: preview.text,
    });
    if (intent) submit();
  };
  if ((speech.blocksSubmission || sendingFrom === "meter") && !disabled) {
    const recording = speech.state.phase === "recording";
    return (
      <button
        ref={focusMeter}
        type="button"
        data-keybinding-capture=""
        data-chat-composer-dictation-pill="true"
        aria-label={
          recording
            ? gt`Stop voice input`
            : speech.preparing
              ? gt`Preparing voice input`
              : gt`Saving…`
        }
        aria-disabled={!recording}
        className={cn(placement.className, "rounded-full outline-none")}
        style={placement.style}
        onKeyDownCapture={handleKey}
        onClick={() => {
          if (recording) void speech.stop();
        }}
      >
        <ComposerDictationLevelPill ownerKey={ownerKey} live={recording} />
      </button>
    );
  }
  // Keep review at the same edge of the tile as the meter. The popover owns
  // focus and outside clicks without painting a backdrop over the grid.
  const compact = ready && !error && !disabled;
  return (
    <>
      <span
        ref={anchor}
        aria-hidden
        className={cn(placement.className, "pointer-events-none size-px")}
        style={placement.style}
      />
      <Popover
        open
        modal
        onOpenChange={(next) => {
          if (!next && !sending) close();
        }}
      >
        <PopoverPopup
          ref={focusPopup}
          anchor={anchor}
          side="top"
          sideOffset={0}
          padding="none"
          initialFocus={popup}
          finalFocus={false}
          aria-label={thread.title}
          variant="capsule"
          width={compact && preview.audio ? "auto" : "md"}
          onKeyDownCapture={handleKey}
        >
          <div className={compact ? "p-1.5" : "flex flex-col gap-2 p-2"}>
            {error || disabled ? (
              <p role="alert" className="px-2 pt-1 text-sm text-destructive">
                {error ?? gt`Voice input is not available`}
              </p>
            ) : null}
            <div className="flex min-w-0 items-center justify-end gap-1.5">
              {preview.text && (
                <p className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap wrap-anywhere py-1 pl-3 text-sm">
                  {preview.text}
                </p>
              )}
              {preview.audio && (
                <div
                  className="flex min-w-0 flex-1 items-center"
                  onMouseDownCapture={(event) => {
                    // Keep Enter on the popover after clicking Play. Tab still reaches the player.
                    if (event.target instanceof Element && event.target.closest("button"))
                      event.preventDefault();
                  }}
                >
                  <InlineAudioPreview
                    file={preview.audio.file}
                    name={preview.audio.name}
                    voiceDuration={voiceMessageDuration(preview.audio)}
                  />
                </div>
              )}
              <PopoverClose
                render={<Button size="icon-sm-pill" variant="ghost-muted" />}
                disabled={sending}
                aria-label={preview.audio ? gt`Discard recording` : gt`Cancel`}
              >
                <XIcon className="size-4" />
              </PopoverClose>
              <ComposerPrimaryActions
                compact={false}
                canOperateThread={permitted}
                pendingAction={null}
                canInterrupt={false}
                isRunning={running}
                followUpBehavior="queue"
                canSteer={false}
                isSendBusy={sending}
                sendDisabledReason={speech.preparing ? gt`Preparing voice input` : null}
                isEnvironmentUnavailable={disabled}
                isPreparingWorktree={false}
                hasSendableContent={ready || speech.blocksSubmission}
                preserveComposerFocusOnPointerDown
                onSubmitMessage={(event) => {
                  event.preventDefault();
                  submit();
                }}
                onPreviousPendingQuestion={() => {}}
                onInterrupt={() => {}}
              >
                {!ready && (
                  <ComposerVoiceControls
                    speechInput={speech}
                    disabled={disabled}
                    shortcutLabel={speech.state.phase === "recording" ? null : "Space"}
                  />
                )}
              </ComposerPrimaryActions>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
}
