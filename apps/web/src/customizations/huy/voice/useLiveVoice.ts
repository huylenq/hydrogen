import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useLayoutEffect } from "react";
import { toastManager } from "~/components/ui/toast";
import { getClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useModalKeyboardStore } from "~/modalKeyboardStore";
import { openLiveVoice, useLiveVoiceState } from "~/speech/liveVoiceState";
import { hasActiveVoiceInputMatching } from "~/speech/voiceInputSession";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useVoiceCallControls } from "./VoiceCallControls";
import { useVoiceSession } from "./useVoiceSession";
import { useVoiceSideChat } from "./useVoiceSideChat";
import { voiceShortcut } from "./voiceShortcuts";
import { type VoiceSource, voiceTarget } from "./voiceTarget";

const { getState: read, setState: update } = useLiveVoiceState;

export function useLiveVoice(
  input: VoiceSource & {
    threadRef: ScopedThreadRef;
    runtimeMode: RuntimeMode;
    busy: boolean;
    visible: boolean;
    embedded: boolean;
    shortcut: string | null;
    focus: () => void;
    modelPickerOpen: () => boolean;
    onError: (message: string) => void;
  },
) {
  const { threadRef } = input;
  const { environmentId, threadId } = threadRef;
  const key = scopedThreadKey(threadRef);
  const gt = useGT();
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const target =
    input.visible && !!window.desktopBridge && environmentId === primary
      ? voiceTarget(input)
      : null;
  const sideCall = useVoiceSideChat(
    threadRef,
    target?.kind === "side" ? target.model : null,
    input.runtimeMode,
    input.onError,
  );
  const nativeId = target?.kind === "direct" ? target.nativeId : null;
  const freshSide = target?.kind === "direct" && target.freshSide;
  const { call, start, meter } = useVoiceSession(threadRef);
  const phase = useLiveVoiceState((s) => (s.owner === key ? s.phase : "idle"));
  const endActive = useLiveVoiceState((s) => s.end);
  const active = phase !== "idle";
  const offered = target !== null;

  const eligible =
    (input.visible && active) ||
    (offered && (!!sideCall || ((!!nativeId || freshSide) && !input.busy)));
  const needsFirst = !active && offered && !eligible && !input.busy;
  const slot = input.embedded ? "side" : "main";
  const toggle = useStableCallback(() => {
    if (call.current) {
      call.current.end();
      return;
    }
    if (read()[slot]?.key !== key || read().end) return;
    if (needsFirst) {
      toastManager.add({ type: "info", title: gt`Available after the first message.` });
      input.focus();
      return;
    }
    if (!eligible) return;
    if (hasActiveVoiceInputMatching(() => true)) {
      toastManager.add({ type: "info", title: gt`Stop recording` });
      return;
    }
    if (sideCall) {
      openLiveVoice("side", sideCall.open, () =>
        toastManager.add({ type: "info", title: gt`Voice input is not available` }),
      );
      return;
    }
    if (!nativeId && !freshSide) return;
    const restoreFocus = () => {
      if (
        !getClientSettings().modalKeyboardEnabled ||
        useModalKeyboardStore.getState().mode !== "normal"
      )
        input.focus();
    };
    start(nativeId, restoreFocus);
  });
  const control = eligible || needsFirst ? toggle : null;
  const registered = offered || (input.visible && active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the owning conversation must release its microphone and cancel the RPC stream.
  useLayoutEffect(() => {
    if (!registered) return;
    const pane = { key, threadId, toggle: control };
    update({ [slot]: pane });
    return () => {
      call.current?.dispose();
      if (read()[slot] === pane) update({ [slot]: null });
    };
  }, [key, slot, threadId, registered, control, call]);
  const controls = useVoiceCallControls({
    phase,
    enabled: !!control,
    disabled: !!endActive,
    needsFirst,
    sideCall: sideCall ? (sideCall.reuse ? "resume" : "start") : null,
    shortcut: input.shortcut,
    meter,
    toggle,
  });
  return {
    ...controls,
    active,
    onShortcut: ({ event }: { event: KeyboardEvent }) =>
      voiceShortcut(event, endActive ?? control, input.modelPickerOpen),
  };
}
