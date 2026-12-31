import {
  parseScopedProjectKey,
  parseScopedThreadKey,
  scopedProjectKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import {
  buildSidebarProjectPickerEntries,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { readThreadShell } from "../../state/entities";
import type { Project } from "../../types";

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "createdAt">;

export function resolveNewThreadProject(input: {
  viewed: ScopedProjectRef | null;
  defaultProjectRef: ScopedProjectRef | null;
  visibleThreads: readonly Thread[];
  projectByKey: ReadonlyMap<string, Project>;
  groups: readonly SidebarProjectSnapshot[];
}): ScopedProjectRef | null {
  const focused = document.activeElement;
  const session = focused?.closest<HTMLElement>("[data-flow-session-key], [data-thread-item]");
  const threadKey = session?.dataset.flowSessionKey ?? session?.dataset.threadItem;
  const draftId = focused?.closest<HTMLElement>('[data-testid="sidebar-draft-row"]')?.dataset
    .modalKey;
  const cluster = focused?.closest<HTMLElement>("[data-flow-project-key]")?.dataset.flowProjectKey;
  const folder = focused?.closest<HTMLElement>("[data-modal-project-folder]")?.dataset
    .modalProjectFolder;
  const eligible = (ref: ScopedProjectRef | null) => {
    if (!ref) return null;
    const project = input.projectByKey.get(scopedProjectKey(ref));
    return project && isPickableProjectMember(project)
      ? scopeProjectRef(ref.environmentId, ref.projectId)
      : null;
  };
  if (threadKey) {
    const ref = parseScopedThreadKey(threadKey);
    return eligible(ref && readThreadShell(ref));
  }
  if (draftId)
    return eligible(useComposerDraftStore.getState().getDraftSession(DraftId.make(draftId)));
  if (cluster) return eligible(parseScopedProjectKey(cluster));

  // An overview can cover a thread or draft that still owns the URL.
  const viewed = document.querySelector('[data-modal-grid="working-sessions"]')
    ? null
    : input.viewed;
  if (!folder) {
    if (viewed) return eligible(viewed);
    let latest: Thread | null = null;
    for (const thread of input.visibleThreads) {
      if ((!latest || thread.createdAt > latest.createdAt) && eligible(thread)) latest = thread;
    }
    if (latest) return scopeProjectRef(latest.environmentId, latest.projectId);
  }
  const [entry] = buildSidebarProjectPickerEntries({
    groups: folder ? input.groups.filter((group) => group.projectKey === folder) : input.groups,
    preferredProjectRef: viewed ?? input.defaultProjectRef,
  });
  return entry ? scopeProjectRef(entry.targetProject.environmentId, entry.targetProject.id) : null;
}
