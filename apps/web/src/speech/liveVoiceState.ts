import { create } from "zustand";

type VoiceControl = { key: string; threadId: string; toggle: () => void };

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
  if (state.owner) return state.end;
  if (state.focusedSide !== null)
    return state.side?.threadId === state.focusedSide ? state.side.toggle : null;
  return state.main?.toggle ?? null;
}
