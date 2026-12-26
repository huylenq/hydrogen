import { create } from "zustand";

export const useLiveVoiceState = create<{
  owner: string | null;
  phase: "idle" | "connecting" | "live" | "stopping";
  toggle: (() => void) | null;
}>(() => ({ owner: null, phase: "idle", toggle: null }));
