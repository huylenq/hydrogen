import { minuteTick } from "@t3tools/client-runtime/clock";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  selectProjectGroupingSettings,
  type ProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { deriveFlow, flowThreadKey } from "../components/Flow.logic";
import { useSessionImportanceStore } from "../customizations/huy/sessionImportance";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../sidebarProjectGrouping";
import {
  readProjects,
  readVisibleThreadShells,
  useProjects,
  useVisibleThreadShells,
} from "../state/entities";
import { useThreadPopoutStore, type ThreadPopout } from "../threadPopoutStore";
import { useUiStateStore } from "../uiStateStore";
import { useNowMinute } from "./useNowMinute";
import { getClientSettings, useClientSettings } from "./useSettings";

function flowThreadFilter(
  projects: readonly EnvironmentProject[],
  settings: ProjectGroupingSettings,
  keys: readonly string[],
  excludedIds: readonly EnvironmentId[],
  popouts: readonly ThreadPopout[],
) {
  const excludedEnvironmentIds = new Set(excludedIds);
  const groups =
    keys.length === 0
      ? []
      : buildSidebarProjectSnapshots({
          projects,
          settings,
          excludedEnvironmentIds,
          groupScratchProjects: true,
          primaryEnvironmentId: null,
          resolveEnvironmentLabel: () => null,
        });
  const { scopedProjectKeys } = resolveSidebarProjectScope({ groups, keys, settings });
  return (thread: EnvironmentThreadShell) =>
    !excludedEnvironmentIds.has(thread.environmentId) &&
    (scopedProjectKeys === null ||
      scopedProjectKeys.has(`${thread.environmentId}:${thread.projectId}`)) &&
    !popouts.some((popout) => popout.key === flowThreadKey(thread));
}

export function useFlowModel() {
  const threads = useVisibleThreadShells();
  const include = flowThreadFilter(
    useProjects(),
    useClientSettings(selectProjectGroupingSettings),
    useUiStateStore((state) => state.sidebarProjectScopeKeys),
    useUiStateStore((state) => state.sidebarExcludedEnvironmentIds),
    useThreadPopoutStore((state) => state.popouts),
  );
  const nowMinute = useNowMinute();
  const importantThreadKeys = useSessionImportanceStore((state) => state.keys);
  return deriveFlow(threads.filter(include), { now: `${nowMinute}:00.000Z`, importantThreadKeys });
}

// A send can finish after the user changes the project filter or flags a session.
export function readFlowModel(now = new Date().toISOString()) {
  const { sidebarProjectScopeKeys, sidebarExcludedEnvironmentIds } = useUiStateStore.getState();
  const include = flowThreadFilter(
    readProjects(),
    selectProjectGroupingSettings(getClientSettings()),
    sidebarProjectScopeKeys,
    sidebarExcludedEnvironmentIds,
    useThreadPopoutStore.getState().popouts,
  );
  return deriveFlow(readVisibleThreadShells().filter(include), {
    now,
    importantThreadKeys: useSessionImportanceStore.getState().keys,
  });
}

// The sidebar owns numbered jumps even when hidden. Avoid subscribing every row to live Flow activity.
export function readFlowJumpTarget(index: number) {
  return readFlowModel(`${minuteTick.getSnapshot()}:00.000Z`).attention[index]?.thread;
}
