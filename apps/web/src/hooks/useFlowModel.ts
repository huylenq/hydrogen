import { deriveFlow } from "../components/Flow.logic";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { readThreadShells, useThreadShells } from "../state/entities";
import { useNowMinute } from "./useNowMinute";
import { useSessionImportanceStore } from "../customizations/huy/sessionImportance";

export function useFlowModel() {
  const threads = useThreadShells();
  const nowMinute = useNowMinute();
  const importantThreadKeys = useSessionImportanceStore((state) => state.keys);
  return (() => deriveFlow(threads, { now: `${nowMinute}:00.000Z`, importantThreadKeys }))();
}

// The sidebar owns numbered jumps even when hidden. Avoid subscribing every row to live Flow activity.
export function readFlowJumpTarget(index: number) {
  return deriveFlow(readThreadShells(), {
    now: `${minuteTick.getSnapshot()}:00.000Z`,
    importantThreadKeys: useSessionImportanceStore.getState().keys,
  }).attention[index]?.thread;
}
