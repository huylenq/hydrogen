import { useThreadPopoutStore } from "~/threadPopoutStore";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { deriveFlow } from "../components/Flow.logic";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { readVisibleThreadShells, useVisibleThreadShells } from "../state/entities";
import { useNowMinute } from "./useNowMinute";
import { useSessionImportanceStore } from "../customizations/huy/sessionImportance";

export function useFlowModel() {
  const threads = useVisibleThreadShells();
  const popouts = useThreadPopoutStore((state) => state.popouts);
  const nowMinute = useNowMinute();
  const importantThreadKeys = useSessionImportanceStore((state) => state.keys);
  return (() =>
    deriveFlow(
      threads.filter(
        (thread) =>
          !popouts.some(
            (popout) =>
              popout.key === scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          ),
      ),
      { now: `${nowMinute}:00.000Z`, importantThreadKeys },
    ))();
}

// The sidebar owns numbered jumps even when hidden. Avoid subscribing every row to live Flow activity.
export function readFlowJumpTarget(index: number) {
  return deriveFlow(readVisibleThreadShells(), {
    now: `${minuteTick.getSnapshot()}:00.000Z`,
    importantThreadKeys: useSessionImportanceStore.getState().keys,
  }).attention[index]?.thread;
}
