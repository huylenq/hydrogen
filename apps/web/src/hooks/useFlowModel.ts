import { useThreadPopoutStore } from "~/threadPopoutStore";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { deriveFlow } from "../components/Flow.logic";
import { useThreadShells } from "../state/entities";
import { useNowMinute } from "./useNowMinute";
import { useSessionImportanceStore } from "../customizations/huy/sessionImportance";

export function useFlowModel() {
  const threads = useThreadShells();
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
