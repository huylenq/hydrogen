import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId, LiveVoiceTarget } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { PhoneIcon, PhoneOffIcon } from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn, randomUUID } from "../../lib/utils";
import { useLiveVoiceState } from "../../speech/liveVoiceState";
import { hasActiveVoiceInputMatching } from "../../speech/voiceInputSession";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { makeLiveVoiceMeter } from "../../speech/liveVoiceMeter";
import { VoiceLevelLine } from "../../components/chat/VoiceLevelLine";
import {
  VOICE_LEVEL_PILL_SURFACE,
  VOICE_LEVEL_PILL_METER,
} from "../../components/chat/VoiceInputPill";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";

type Call = { end: () => void; dispose: () => void };
const { getState: read, setState: update } = useLiveVoiceState;

export function useLiveVoice(input: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  key: string;
  busy: boolean;
  visible: boolean;
  available: boolean;
  embedded: boolean;
  shortcut: string | null | undefined;
  nativeId: string | null;
  focus: () => void;
}) {
  const { environmentId, threadId, key, nativeId } = input;
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const stop = useAtomCommand(serverEnvironment.stopLiveVoice, { reportFailure: false });
  const call = useRef<Call | null>(null);
  const phase = useLiveVoiceState((s) => (s.owner === key ? s.phase : "idle"));
  const endActive = useLiveVoiceState((s) => s.end);
  const [meter] = useState(makeLiveVoiceMeter);
  const active = phase !== "idle";
  const offered =
    input.visible && !!window.desktopBridge && environmentId === primary && input.available;
  const eligible = (input.visible && active) || (offered && !!nativeId && !input.busy);
  const needsFirst = !active && offered && !nativeId && !input.busy;
  const slot = input.embedded ? "side" : "main";
  const toggle = useStableCallback(() => {
    if (call.current) {
      call.current.end();
      return;
    }
    if (read()[slot]?.key !== key || read().owner) return;
    if (needsFirst) {
      toastManager.add({ type: "info", title: gt`Available after the first message.` });
      input.focus();
      return;
    }
    if (!eligible || !nativeId) return;
    if (hasActiveVoiceInputMatching(() => true)) {
      toastManager.add({ type: "info", title: gt`Stop recording` });
      return;
    }
    const target: LiveVoiceTarget = { threadId, nativeId, callId: randomUUID() };
    let peer: RTCPeerConnection | undefined;
    let mic: MediaStream | undefined;
    let unsubscribe: (() => void) | undefined;
    let stopping = false,
      disposed = false,
      answered = false;
    const audio = new Audio();
    let disconnectMeter: (() => void) | undefined;
    const closeMic = () => {
      disconnectMeter?.();
      disconnectMeter = undefined;
      mic?.getTracks().forEach((track) => track.stop());
    };
    const closeMedia = () => {
      closeMic();
      peer?.close();
      audio.pause();
      audio.srcObject = null;
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      window.removeEventListener("pagehide", dispose);
      closeMedia();
      unsubscribe?.();
      call.current = null;
      update({ owner: null, end: null, phase: "idle" });
    };
    const fail = (title: string) => {
      if (disposed) return;
      dispose();
      toastManager.add({ type: "error", title });
    };
    const lost = () => {
      if (!stopping) fail(gt`Live Voice disconnected. Check the connection and try again.`);
    };
    const end = () => {
      if (stopping || disposed) return;
      stopping = true;
      update({ phase: "stopping" });
      clearTimeout(timeout);
      // Stop sending and playing immediately, keep signaling until Codex flushes the tail.
      closeMic();
      audio.pause();
      if (!unsubscribe || !answered) {
        dispose();
        input.focus();
        return;
      }
      const failed = () =>
        fail(gt`Codex did not confirm voice shutdown. Check the thread before continuing.`);
      timeout = window.setTimeout(failed, 12000);
      void stop({ environmentId, input: target }).then((result) => {
        if (result._tag === "Failure") failed();
      }, failed);
    };
    let timeout = window.setTimeout(lost, 35000);
    call.current = { end, dispose };
    update({ phase: "connecting", owner: key, end });
    window.addEventListener("pagehide", dispose);
    const connect = async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (disposed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mic = stream;
      const rtc = new RTCPeerConnection();
      peer = rtc;
      const track = stream.getAudioTracks()[0];
      if (!track) return lost();
      track.onended = lost;
      disconnectMeter = meter.connect(stream, lost);
      // Keep capture independent of playback so the user can interrupt a reply.
      rtc.addTrack(track, stream);
      const channel = rtc.createDataChannel("oai-events");
      channel.onclose = lost;
      channel.onerror = lost;
      channel.onopen = () => {
        if (disposed || stopping) return;
        clearTimeout(timeout);
        update({ phase: "live" });
        void window.desktopBridge?.isAudioOutputSilent?.().then(
          (silent) => {
            if (silent && !disposed && !stopping) {
              toastManager.add({
                type: "warning",
                title: gt`Turn up or unmute your Mac’s sound to hear the reply.`,
              });
            }
          },
          () => undefined,
        );
      };
      rtc.onconnectionstatechange = () => {
        if (rtc.connectionState === "failed" || rtc.connectionState === "disconnected") lost();
      };
      rtc.ontrack = (event) => {
        if (disposed || stopping) return;
        audio.srcObject = new MediaStream([event.track]);
        void audio.play().catch(() => {
          if (!stopping) fail(gt`Live Voice could not play audio.`);
        });
      };
      await rtc.setLocalDescription(await rtc.createOffer());
      if (disposed) return;
      const offer = rtc.localDescription?.sdp;
      if (!offer) return lost();
      const atom = serverEnvironment.liveVoice({ environmentId, input: { ...target, offer } });
      unsubscribe = registry.subscribe(
        atom,
        (result) => {
          if (disposed) return;
          if (result._tag === "Failure")
            return fail(formatEnvironmentQueryError(result.cause, messages));
          if (result._tag !== "Success") return;
          if (result.value.type === "ended") {
            dispose();
            input.focus();
            return;
          }
          if (answered || stopping) return;
          answered = true;
          void rtc.setRemoteDescription({ type: "answer", sdp: result.value.sdp }).catch(lost);
        },
        { immediate: true },
      );
      if (disposed) unsubscribe();
    };
    void connect().catch(() =>
      fail(gt`Live Voice could not start. Check microphone access and try again.`),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Leaving the owning conversation must release its microphone and cancel the RPC stream.
  useLayoutEffect(() => {
    if (!eligible && !needsFirst) return;
    update({ [slot]: { key, threadId, toggle } });
    return () => {
      call.current?.dispose();
      if (read()[slot]?.toggle === toggle) update({ [slot]: null });
    };
  }, [key, slot, threadId, eligible, needsFirst, toggle]);
  const endLabel = gt`End Live Voice`;
  const title =
    phase === "connecting"
      ? gt`Connecting…`
      : phase === "stopping"
        ? gt`Ending voice…`
        : active
          ? endLabel
          : gt`Live Voice`;
  const hint = needsFirst
    ? gt`Available after the first message.`
    : active
      ? title
      : gt`Live Voice with ChatGPT uses your microphone and recent conversation.`;
  const tooltip = [hint, input.shortcut].filter(Boolean).join("  ");
  return {
    active,
    canHangUp: !!endActive,
    toggle: endActive ?? (eligible || needsFirst ? toggle : null),
    startButton:
      !active && (eligible || needsFirst) ? (
        <SharedTooltipTrigger
          label={tooltip}
          render={
            <Button
              data-slot="live-voice-start"
              variant="ghost"
              size="icon-sm"
              aria-label={title}
              disabled={!!endActive}
              onPointerDown={(event) => event.preventDefault()}
              onClick={toggle}
            />
          }
        >
          <PhoneIcon />
        </SharedTooltipTrigger>
      ) : null,
    pill:
      active && eligible ? (
        <div
          data-live-voice={phase}
          className={cn(
            VOICE_LEVEL_PILL_SURFACE,
            "pointer-events-auto flex h-8 w-50 max-w-full items-center gap-1 rounded-full pr-1 pl-2",
          )}
        >
          <span role="status" className="sr-only">
            {phase === "live" ? gt`Listening` : title}
          </span>
          {phase === "live" ? (
            <VoiceLevelLine
              history={meter.history}
              subscribe={meter.subscribe}
              fadeEdges="symmetric"
              className={cn(VOICE_LEVEL_PILL_METER, "flex-1")}
            />
          ) : (
            <div className="flex flex-1 justify-center">
              <Spinner aria-hidden size="sm" tone="muted" />
            </div>
          )}
          <Button
            data-slot="live-voice-end"
            variant="destructive"
            size="icon-xs-pill"
            className="min-h-6 min-w-6"
            aria-label={endLabel}
            aria-pressed
            disabled={phase === "stopping"}
            title={tooltip}
            onClick={toggle}
          >
            <PhoneOffIcon />
          </Button>
        </div>
      ) : null,
  };
}
