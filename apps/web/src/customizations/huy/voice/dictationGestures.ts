import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { useEffect, useRef, type RefObject } from "react";
import { useOwnerWindow } from "../../../lib/ownerWindow";
import type { SpeechActions, SubmitRecording } from "../../../speech/useDictationShortcut";
import { backgroundVoiceInput } from "../../../speech/voiceInputSession";

const HOLD_THRESHOLD_MS = 300;

function shouldFinishDictationOnRelease(mode: "auto" | "hold" | "toggle", elapsedMs: number) {
  return mode === "hold" || (mode === "auto" && elapsedMs >= HOLD_THRESHOLD_MS);
}

type HoldPress = {
  view: Window;
  generation: number;
  code: string;
  modifiers: string[];
  startedAt: number;
  mode: "auto" | "hold" | "toggle";
  starting: Promise<void>;
  recording: ReturnType<SpeechActions["bindRecording"]>;
  submit: SubmitRecording | undefined;
};

// The held chord outlives the editor that started it: switching threads can unmount that editor.
let held: HoldPress | null = null;
let holdGeneration = 0;

export function isDictationBusy(speech: SpeechActions) {
  return voiceInputBlocksSubmission(speech.state);
}

export function recordingToCancel(speech: SpeechActions) {
  // A route change can unmount the composer while its recording stays in the global pill.
  return held !== null || isDictationBusy(speech) ? speech : backgroundVoiceInput();
}

function finishPress(press: HoldPress, submit?: SubmitRecording) {
  void press.starting.then(() => {
    if (holdGeneration === press.generation) return press.recording.stop(submit);
  });
}

function releaseHold(event: KeyboardEvent | null) {
  const press = held;
  if (!press) return;
  // Keys can overlap in either order. If Shift comes up first its flag is already
  // false, so remember the key itself. A short tap keeps this decision for tap two.
  if (event?.key === "Shift" || event?.shiftKey) press.submit = undefined;
  // macOS can omit the letter keyup while Command is held; releasing a chord modifier ends it too.
  if (event && (event.code || event.key) !== press.code && !press.modifiers.includes(event.key))
    return;
  endHold();
  if (shouldFinishDictationOnRelease(press.mode, performance.now() - press.startedAt)) {
    // A blur stages the draft. Only a physical release can send.
    finishPress(press, event ? press.submit : undefined);
  }
}
export const releaseHoldOnBlur = () => releaseHold(null);

function endHold() {
  held?.view.removeEventListener("keyup", releaseHold, true);
  held?.view.removeEventListener("blur", releaseHoldOnBlur);
  held = null;
}

// Outside the hook on purpose: the React Compiler inlines a local copy of `held` in the
// hook's handlers, so the copy would read null once endHold() ran.
export function cancelHold() {
  const press = held;
  endHold();
  holdGeneration += 1;
  press?.recording.cancel();
}

function beginHold(press: HoldPress) {
  held = press;
  press.view.addEventListener("keyup", releaseHold, true);
  press.view.addEventListener("blur", releaseHoldOnBlur);
}

// While recording, plain Enter completes the Space gesture, even during startup.
// A modified send can still choose alternate delivery, but cannot bypass review.
function stopWithEnter(press: HoldPress | null, event: KeyboardEvent) {
  if (
    !press ||
    press.generation !== holdGeneration ||
    (press.submit && (event.metaKey || event.ctrlKey)) ||
    event.key !== "Enter" ||
    event.altKey ||
    event.shiftKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat) return true;
  if (held === press) endHold();
  finishPress(press, press.submit);
  return true;
}

/** Vim Space owns both taps, even when tap two arrives before the microphone is ready. */
export function useVoiceSpaceShortcut(speech: SpeechActions, disabled: boolean) {
  const view = useOwnerWindow();
  const tap = useRef<HoldPress | null>(null);
  const active = isDictationBusy(speech);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a later microphone-button recording must not inherit a completed Space gesture
  useEffect(() => {
    if (!active) tap.current = null;
  }, [active]);
  return {
    press: (event: KeyboardEvent, submit: SubmitRecording) =>
      pressDictationShortcut(view, event, speech, disabled, "auto", { tap, submit }),
    stopWithEnter: (event: KeyboardEvent) => active && stopWithEnter(tap.current, event),
  };
}

export function pressDictationShortcut(
  view: Window,
  event: KeyboardEvent,
  speech: SpeechActions,
  disabled: boolean,
  mode: HoldPress["mode"],
  space?: { tap: RefObject<HoldPress | null>; submit: SubmitRecording },
) {
  const canStart = speech.state.phase === "idle" || speech.state.phase === "error";
  if (canStart && (!speech.available || disabled)) return false;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return true;
  const previous = space?.tap.current;
  const first = !canStart && previous?.generation === holdGeneration ? previous : null;
  const recording = speech.state.phase === "recording";
  if (!canStart && !recording && !(first && speech.state.phase === "preparing")) return true;
  // macOS may omit the previous non-modifier keyup while Command is held.
  endHold();
  holdGeneration += 1;
  if (!space && recording) {
    void speech.stop();
    return true;
  }
  // Tap two inherits the original recording and its send decision. Either tap can
  // remove the submit callback to request review, but neither can restore it.
  const binding = first ?? {
    starting: canStart ? speech.start() : Promise.resolve(),
    recording: speech.bindRecording(),
    submit: space?.submit,
  };
  const press: HoldPress = {
    view,
    generation: holdGeneration,
    code: event.code || event.key,
    modifiers: space
      ? []
      : ["Alt", "Control", "Meta", "Shift"].filter((key) => event.getModifierState(key)),
    startedAt: performance.now(),
    // Wait for Space up on the second tap too, so a late Shift can still request review.
    mode: canStart ? mode : "hold",
    starting: binding.starting,
    recording: binding.recording,
    submit: event.shiftKey ? undefined : binding.submit,
  };
  if (space) space.tap.current = press;
  beginHold(press);
  return true;
}
