import { create } from "zustand";

type VoiceControl = { key: string; threadId: string; toggle: (() => void) | null };

export const useLiveVoiceState = create<{
  owner: string | null;
  phase: "idle" | "connecting" | "live" | "stopping";
  end: (() => void) | null;
  main: VoiceControl | null;
  side: VoiceControl | null;
  focusedSide: string | null;
}>(() => ({ owner: null, phase: "idle", end: null, main: null, side: null, focusedSide: null }));

// The command palette takes focus. Remember which pane opened it, never falling
// back to the parent when a side chat isn't eligible. Hang up the actual owner.
export function liveVoiceAction(state: ReturnType<typeof useLiveVoiceState.getState>) {
  if (state.end) return state.end;
  if (state.focusedSide !== null)
    return state.side?.threadId === state.focusedSide ? state.side.toggle : null;
  return state.main?.toggle ?? null;
}

// Opening a Flow card or forking a side chat can remount both panes. Wait for
// the requested controller only. A second toggle cancels even during the fork.
export function openLiveVoice(
  slot: "main" | "side",
  open: (current: () => boolean) => Promise<string | null>,
  unavailable: () => void,
) {
  const { getState: read, setState: update, subscribe } = useLiveVoiceState;
  if (read().end) return;
  const parent = read().main?.key;
  let key: string | null = null;
  const current = () => read().end === cancel && (slot !== "side" || read().main?.key === parent);
  const cancel = () => {
    clearTimeout(timeout);
    window.removeEventListener("pagehide", cancel);
    document.removeEventListener("visibilitychange", cancel);
    unsubscribe();
    if (read().end === cancel) update({ end: null });
  };
  const fail = () => {
    if (current()) unavailable();
    cancel();
  };
  const check = () => {
    if (!current()) return cancel();
    const pane = read()[slot];
    if (!key || !pane) return;
    if (pane.key !== key) {
      if (slot === "main" && pane.key !== parent) cancel();
      return;
    }
    // A busy destination is a refusal. Never wait for an unrelated task to
    // finish and start listening later.
    if (!pane.toggle) return fail();
    cancel();
    pane.toggle();
  };
  const timeout = window.setTimeout(fail, 10000);
  // Let React finish committing the pane and its latest callbacks first.
  const unsubscribe = subscribe(() => queueMicrotask(check));
  window.addEventListener("pagehide", cancel);
  document.addEventListener("visibilitychange", cancel);
  update({ end: cancel });
  void open(current).then((target) => {
    key = target;
    if (!key) cancel();
    else check();
  }, fail);
}
