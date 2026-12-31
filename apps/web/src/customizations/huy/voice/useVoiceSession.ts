import { RegistryContext } from "@effect/atom-react";
import type { LiveVoiceTarget } from "@t3tools/contracts/rpc";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { useContext, useRef, useState } from "react";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import { makeLiveVoiceMeter } from "~/speech/liveVoiceMeter";
import { useLiveVoiceState } from "~/speech/liveVoiceState";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

type Call = { end: () => void; dispose: () => void };
const update = useLiveVoiceState.setState;

// The mounted conversation owns capture, WebRTC and the RPC subscription together.
export function useVoiceSession(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const stop = useAtomCommand(serverEnvironment.stopLiveVoice, { reportFailure: false });
  const call = useRef<Call | null>(null);
  const [meter] = useState(makeLiveVoiceMeter);
  const start = useStableCallback((nativeId: string | null, restoreFocus: () => void) => {
    const { environmentId, threadId } = threadRef;
    const key = scopedThreadKey(threadRef);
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
        restoreFocus();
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
            restoreFocus();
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
  return { call, start, meter };
}
