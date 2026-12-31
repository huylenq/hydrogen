import { T, useGT, useMessages } from "gt-react";
import { registerAppCommands, type AppCommand } from "../appCommands";
import { getClientSettings } from "../hooks/useSettings";
import { requestModalFocus, useModalKeyboardStore } from "../modalKeyboardStore";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useEffect, useLayoutEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useParams, useRouter } from "@tanstack/react-router";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useFlowStore } from "../flowStore";
import { useFlowModel } from "../hooks/useFlowModel";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpCommandForIndex,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { useEnvironments } from "../state/environments";
import { useProjects } from "../state/entities";
import { primaryServerKeybindingsAtom } from "../state/server";
import { buildThreadRouteParams, resolveThreadRouteTarget } from "../threadRoutes";
import { useComposerDraftStore } from "../composerDraftStore";
import { returnToFlowOverview } from "../customizations/huy/flowSessionInspection";
import {
  FLOW_BENCH_CHIP_CLASS,
  useFlowBenchLayout,
} from "../customizations/huy/useFlowBenchLayout";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { cn } from "../lib/utils";
import {
  FLOW_BENCH_COLUMN_GAP,
  FLOW_STATUS_MESSAGES,
  flowNavigationTarget,
  flowThreadKey,
  isFlowSessionInspection,
  nextFlowThread,
  type FlowAttentionStatus,
} from "./Flow.logic";
import { useThreadJumpHintsVisible } from "./Sidebar.logic";
import { ProjectFavicon } from "./ProjectFavicon";
import { ArrowLeftIcon, FolderCodeIcon } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import {
  IMPORTANT_SESSION_ACTIVE_CLASS,
  IMPORTANT_SESSION_SURFACE_CLASS,
  IMPORTANT_SESSION_TITLE_CLASS,
  useSessionImportanceStore,
} from "../customizations/huy/sessionImportance";

export const FLOW_STATUS_CLASS: Record<FlowAttentionStatus, string> = {
  Approval: "text-amber-700 dark:text-amber-300",
  Input: "text-indigo-600 dark:text-indigo-300",
  Failed: "text-red-700 dark:text-red-300",
  "Plan ready": "text-violet-600 dark:text-violet-300",
  Review: "text-emerald-700 dark:text-emerald-300",
};

function projectKey(thread: EnvironmentThreadShell): string {
  return `${thread.environmentId}:${thread.projectId}`;
}

export function FlowBar() {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const router = useRouter();
  const routeTarget = resolveThreadRouteTarget(
    useParams({
      strict: false,
      select: (params) => params,
    }),
  );
  const draft = useComposerDraftStore((state) =>
    routeTarget?.kind === "draft" ? state.getDraftSession(routeTarget.draftId) : null,
  );
  const routeRef =
    routeTarget?.kind === "server"
      ? routeTarget.threadRef
      : draft
        ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId))
        : null;
  const activeThreadKey = routeRef === null ? null : scopedThreadKey(routeRef);
  const model = useFlowModel();
  const showJumpHints = useThreadJumpHintsVisible(keybindings, routeRef);
  const importantKeys = useSessionImportanceStore((state) => state.keys);
  const inspectedThreadKey = useFlowStore((state) => state.inspectedThreadKey);
  const nextThread = (() =>
    nextFlowThread(
      model,
      activeThreadKey,
      new Set(
        environments
          .filter((environment) => environment.connection.phase === "connected")
          .map((environment) => environment.environmentId),
      ),
    ))();
  const nextThreadKey = nextThread
    ? scopedThreadKey(scopeThreadRef(nextThread.environmentId, nextThread.id))
    : null;
  const projectByKey = (() =>
    new Map(projects.map((project) => [`${project.environmentId}:${project.id}`, project])))();
  const environmentLabelById = (() =>
    new Map(environments.map((environment) => [environment.environmentId, environment.label])))();
  const showEnvironment = environments.length > 1;

  const navigateToThread = (thread: EnvironmentThreadShell) => {
    useFlowStore.getState().inspectSession(flowThreadKey(thread));
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps Flow navigation handlers and the DOM keyboard cursor on the selected session as cards reorder.
  useEffect(() => {
    const executeNavigation = (command: AppCommand) => {
      const direction = threadTraversalDirectionFromCommand(command);
      if (direction === null) return false;
      const target = flowNavigationTarget(model, activeThreadKey, direction);
      if (!target) return false;
      navigateToThread(target);
      return true;
    };
    const unregisterCommands = registerAppCommands(executeNavigation);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen()) return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: {
          terminalFocus: isTerminalFocused(),
          modelPickerOpen: isModelPickerOpen(),
        },
      });
      if (command && executeNavigation(command)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unregisterCommands();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeThreadKey, keybindings, model, navigateToThread]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps Flow navigation handlers and the DOM keyboard cursor on the selected session as cards reorder.
  useLayoutEffect(() => {
    const state = useModalKeyboardStore.getState();
    if (
      getClientSettings().modalKeyboardEnabled &&
      state.mode === "normal" &&
      state.surface === "flow" &&
      document.activeElement === document.body
    ) {
      requestModalFocus("flow");
    }
  });

  const {
    setBenchElement,
    setMeasurementElement,
    requestedWidth: benchRequestedWidth,
    capacity: benchCapacity,
    columns: benchColumns,
  } = useFlowBenchLayout(model.bench.map((entry) => entry.thread.title));

  // Same as `w g`, but never closes the overview: the bar stays mounted while it transitions in.
  const openOverview = () => {
    const flow = useFlowStore.getState();
    if (!flow.overviewOpen) flow.toggleOverview();
    requestModalFocus("conversation");
  };

  const moveCardFocus = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const cards = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[data-flow-card]") ??
        [],
    );
    const currentIndex = cards.indexOf(event.currentTarget);
    const nextIndex = event.key === "ArrowLeft" ? currentIndex - 1 : currentIndex + 1;
    const next = cards[nextIndex];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
  };

  return (
    <section
      aria-label={gt`Flow bar`}
      className="flex h-full min-w-0 flex-1 items-stretch gap-3 py-2"
      data-flow=""
      data-modal-surface="flow"
      tabIndex={-1}
    >
      {isFlowSessionInspection(model, activeThreadKey, inspectedThreadKey) ? (
        <button
          type="button"
          className="pointer-events-auto [-webkit-app-region:no-drag] my-auto flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={returnToFlowOverview}
        >
          <ArrowLeftIcon className="size-4" aria-hidden />
          <T>Back to previews</T>
        </button>
      ) : null}
      <div
        className={cn(
          "relative min-w-0 overflow-hidden",
          model.attention.length > 0 ? "flex-1" : "hidden",
        )}
      >
        <div className="pointer-events-auto [-webkit-app-region:no-drag] relative flex h-full w-max max-w-full gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {model.attention.map((entry, index) => {
            const jumpLabel = showJumpHints
              ? shortcutLabelForCommand(keybindings, threadJumpCommandForIndex(index))
              : null;
            const threadKey = scopedThreadKey(
              scopeThreadRef(entry.thread.environmentId, entry.thread.id),
            );
            const isActive = threadKey === activeThreadKey;
            const important = importantKeys.has(threadKey);
            const project = projectByKey.get(projectKey(entry.thread));
            const projectTitle = project?.title ?? "Unknown project";
            const environmentLabel = environmentLabelById.get(entry.thread.environmentId);
            return (
              <button
                key={threadKey}
                type="button"
                data-flow-card=""
                data-modal-key={threadKey}
                data-flow-session-key={threadKey}
                data-flow-session-name={entry.thread.title}
                aria-label={
                  important ? gt`${{ title: entry.thread.title }} · Important` : undefined
                }
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative flex w-[300px] shrink-0 flex-col justify-center gap-1.5 rounded-md border border-border/70 bg-background/50 px-3 py-2 text-left backdrop-blur-xl backdrop-saturate-150 outline-hidden hover:bg-background/65 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isActive && "border-primary/50 bg-accent/75 hover:bg-accent/85",
                  important && IMPORTANT_SESSION_SURFACE_CLASS,
                  important && isActive && IMPORTANT_SESSION_ACTIVE_CLASS,
                )}
                onClick={() => navigateToThread(entry.thread)}
                onKeyDown={moveCardFocus}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {project ? (
                      <span data-flow-session-icon="" className="flex shrink-0">
                        <ProjectFavicon project={project} className="size-3.5" />
                      </span>
                    ) : null}
                    <span
                      data-flow-session-title=""
                      className={cn(
                        "truncate text-xs font-medium text-foreground",
                        important && IMPORTANT_SESSION_TITLE_CLASS,
                      )}
                    >
                      {entry.thread.title}
                    </span>
                  </span>
                  <span className="shrink-0 text-3xs tabular-nums text-muted-foreground">
                    {jumpLabel ?? formatRelativeTimeLabel(entry.timestamp, messages)}
                  </span>
                </div>
                <div className="flex min-w-0 items-center gap-2 text-2xs leading-3">
                  <span className={cn("shrink-0 font-medium", FLOW_STATUS_CLASS[entry.status])}>
                    {messages(FLOW_STATUS_MESSAGES[entry.status])}
                  </span>
                  {threadKey === nextThreadKey ? (
                    <span className="shrink-0 text-muted-foreground">
                      <T>Next</T>
                    </span>
                  ) : null}
                  <span aria-hidden className="text-muted-foreground/40">
                    ·
                  </span>
                  <span className="truncate text-muted-foreground">
                    {showEnvironment && environmentLabel
                      ? `${environmentLabel} · ${projectTitle}`
                      : projectTitle}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {model.bench.length > 0 ? (
        <aside
          ref={setBenchElement}
          aria-label={gt`Working sessions`}
          className={cn(
            "relative ml-auto min-w-0 overflow-hidden",
            model.attention.length > 0 ? "max-w-[50%]" : "max-w-full",
          )}
          style={{ width: benchRequestedWidth }}
        >
          <div
            ref={setMeasurementElement}
            aria-hidden="true"
            inert
            className="pointer-events-none invisible absolute flex w-max flex-col"
          >
            {model.bench.map((entry) => (
              <span
                key={flowThreadKey(entry.thread)}
                className={cn(FLOW_BENCH_CHIP_CLASS, "w-max max-w-[300px]")}
              >
                <span className="size-3.5 shrink-0" />
                <span className="truncate">{entry.thread.title}</span>
              </span>
            ))}
            <span className={cn(FLOW_BENCH_CHIP_CLASS, "w-max max-w-[300px]")}>
              +{model.bench.length} more
            </span>
          </div>
          <div
            className="pointer-events-auto [-webkit-app-region:no-drag] grid h-full grid-flow-col grid-rows-3 content-center justify-end gap-y-0.5"
            style={{
              gridTemplateColumns: benchColumns.map((width) => `minmax(0, ${width}px)`).join(" "),
              columnGap: FLOW_BENCH_COLUMN_GAP,
            }}
          >
            {model.bench.slice(0, benchCapacity.shown).map((entry) => {
              const threadKey = scopedThreadKey(
                scopeThreadRef(entry.thread.environmentId, entry.thread.id),
              );
              const isActive = threadKey === activeThreadKey;
              const important = importantKeys.has(threadKey);
              const project = projectByKey.get(projectKey(entry.thread));
              const projectTitle = project?.title ?? "Unknown project";
              const environmentLabel = environmentLabelById.get(entry.thread.environmentId);
              const context =
                showEnvironment && environmentLabel
                  ? `${environmentLabel} · ${projectTitle}`
                  : projectTitle;
              return (
                <Tooltip key={threadKey}>
                  <TooltipTrigger
                    render={<button />}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    aria-label={`${entry.thread.title}${important ? " · Important" : ""} · ${context}`}
                    data-flow-card=""
                    data-modal-key={threadKey}
                    data-flow-session-key={threadKey}
                    data-flow-session-name={entry.thread.title}
                    className={cn(
                      FLOW_BENCH_CHIP_CLASS,
                      "w-fit max-w-full text-muted-foreground outline-hidden hover:bg-background/65 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isActive &&
                        "border-primary/50 bg-accent/75 text-foreground hover:bg-accent/85",
                      important && IMPORTANT_SESSION_SURFACE_CLASS,
                      important && isActive && IMPORTANT_SESSION_ACTIVE_CLASS,
                      important && IMPORTANT_SESSION_TITLE_CLASS,
                    )}
                    onClick={() => navigateToThread(entry.thread)}
                  >
                    {project ? (
                      <ProjectFavicon project={project} className="size-3.5 shrink-0" />
                    ) : (
                      <FolderCodeIcon className="size-3.5 shrink-0" aria-hidden />
                    )}
                    <span className="truncate">{entry.thread.title}</span>
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">
                    {entry.thread.title} · {context}
                  </TooltipPopup>
                </Tooltip>
              );
            })}
            {benchCapacity.hidden > 0 ? (
              <button
                type="button"
                data-flow-card=""
                data-modal-key="flow-bench-more"
                className={cn(
                  FLOW_BENCH_CHIP_CLASS,
                  "w-fit max-w-full truncate text-muted-foreground outline-hidden hover:bg-background/65 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
                onClick={openOverview}
              >
                +{benchCapacity.hidden} more
              </button>
            ) : null}
          </div>
        </aside>
      ) : null}
    </section>
  );
}
