import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId, LiveVoiceTarget } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { AudioLinesIcon, PhoneOffIcon } from "lucide-react";
import { useContext, useLayoutEffect, useRef } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { randomUUID } from "../../lib/utils";
import { useLiveVoiceState } from "../../speech/liveVoiceState";
import { hasActiveVoiceInputMatching } from "../../speech/voiceInputSession";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";

type Call = { end: () => void; dispose: () => void };
const { getState: read, setState: update } = useLiveVoiceState;

export function useLiveVoice(input: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  key: string;
  busy: boolean;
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
  const eligible =
    !!window.desktopBridge &&
    environmentId === primary &&
    !!nativeId &&
    (!input.busy || phase !== "idle");
  const toggle = useStableCallback(() => {
    if (call.current) {
      call.current.end();
      return;
    }
    if (!eligible || !nativeId || read().owner) return;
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
    const closeMedia = () => {
      mic?.getTracks().forEach((track) => track.stop());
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
      update({ owner: null, phase: "idle" });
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
      mic?.getTracks().forEach((track) => track.stop());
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
    update({ phase: "connecting", owner: key });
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
      // Keep capture independent of playback so the user can interrupt a reply.
      rtc.addTrack(track, stream);
      const channel = rtc.createDataChannel("oai-events");
      channel.onclose = lost;
      channel.onerror = lost;
      channel.onopen = () => {
        if (disposed || stopping) return;
        clearTimeout(timeout);
        update({ phase: "live" });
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
    if (!eligible && !call.current) return;
    update({ toggle });
    return () => {
      if (read().owner === key) call.current?.dispose();
      if (read().toggle === toggle) update({ toggle: null });
    };
  }, [key, eligible, toggle]);
  const active = phase !== "idle";
  const title =
    phase === "connecting"
      ? gt`Connecting…`
      : phase === "stopping"
        ? gt`Ending voice…`
        : active
          ? gt`End Live Voice`
          : gt`Live Voice`;
  return {
    active,
    toggle: eligible || active ? toggle : null,
    button:
      eligible || active ? (
        <div className="pointer-events-auto [-webkit-app-region:no-drag] flex shrink-0 items-center">
          <Button
            variant={active ? "outline" : "ghost"}
            size={active ? "xs" : "icon-sm"}
            aria-label={title}
            aria-pressed={active}
            disabled={phase === "stopping"}
            title={
              active
                ? title
                : gt`Live Voice with ChatGPT uses your microphone and recent conversation.`
            }
            onClick={toggle}
          >
            {active ? <PhoneOffIcon /> : <AudioLinesIcon />}
            {active ? title : null}
          </Button>
        </div>
      ) : null,
  };
}
