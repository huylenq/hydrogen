import { msg, useGT, useMessages } from "gt-react";
import { serverEnvironment } from "../state/server";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { presentPendingBackgroundWork } from "@t3tools/client-runtime/state/thread-execution";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2PendingBackgroundTask,
} from "@t3tools/contracts/orchestrationV2";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ServerProvider } from "@t3tools/contracts/server";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { memo, useLayoutEffect, useRef } from "react";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../session-logic";
import { useTheme } from "../hooks/useTheme";
import { inspectFlowConversation, useFlowStore } from "../flowStore";
import { useEnvironments } from "../state/environments";
import { useProject, useThreadVisibleTurnItems } from "../state/entities";
import { environmentThreadDetails } from "../state/threads";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";
import { ToolActivityIconCtx } from "./chat/timelineRowContext";
import type { WorkEntryIconName } from "@t3tools/client-runtime/work-log/entry-icon";
import {
  getTriggerDisplayModelName,
  stripIconRedundantModelPrefix,
} from "./chat/providerIconUtils";
import { buildThreadRouteParams } from "../threadRoutes";
import { FLOW_STATUS_MESSAGES, type FlowAttentionEntry, type FlowBenchEntry } from "./Flow.logic";
import { FLOW_STATUS_CLASS } from "./FlowBar";
import { ProjectFavicon } from "./ProjectFavicon";
import {
  LiveStatusPreview,
  WorkEntryPreview,
  type LiveStatus,
} from "../customizations/huy/WorkEntryPreview";
import { FlowSessionCheckoutStrip } from "../customizations/huy/FlowSessionCheckoutStrip";
import { FlowSubagentFooter } from "../customizations/huy/FlowSubagentFooter";
import { deriveMessagesTimelineRows } from "./chat/MessagesTimeline.logic";
import ChatMarkdown from "./ChatMarkdown";
import { cn } from "../lib/utils";
import {
  IMPORTANT_SESSION_SURFACE_CLASS,
  IMPORTANT_SESSION_TITLE_CLASS,
  useSessionImportanceStore,
} from "../customizations/huy/sessionImportance";

const PREVIEW_MESSAGE_CHARS = 2000;
const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];

// Matches the chat's icons for background-work notifications (`workEntryIconName`).
const BACKGROUND_WORK_ICON = {
  subagent: "bot",
  command: "terminal",
  monitor: "eye",
  background_task: "zap",
} as const satisfies Record<OrchestrationV2PendingBackgroundTask["kind"], WorkEntryIconName>;

const THINKING_STATUS: LiveStatus = { label: msg("Thinking"), iconName: "brain", sweeping: true };

/**
 * Work a finished turn left running, titled as in the chat's composer banner; only work that will
 * wake the agent sweeps. Subagents the tile's footer lists are left out; one the footer can't show
 * (its detail entry is missing or not yet loaded) stays here.
 */
function backgroundWorkStatus(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  footerThreadIds: ReadonlySet<ThreadId>,
): LiveStatus | null {
  const work = presentPendingBackgroundWork(
    tasks.filter(
      (task) =>
        task.kind !== "subagent" ||
        task.childThreadId === undefined ||
        !footerThreadIds.has(task.childThreadId),
    ),
  );
  if (work === null) return null;
  return {
    label: work.title,
    iconName: BACKGROUND_WORK_ICON[work.items[0]!.kind],
    sweeping: work.waiting,
  };
}

/** Keeps a message's tail for the tile, cut at a line start and reopening a code fence the cut lands inside. */
function previewMarkdownTail(text: string): string {
  if (text.length <= PREVIEW_MESSAGE_CHARS) return text;
  const cut = text.indexOf("\n", text.length - PREVIEW_MESSAGE_CHARS);
  if (cut === -1) return text.slice(-PREVIEW_MESSAGE_CHARS);
  const fencesBefore = text.slice(0, cut).match(/^ {0,3}(```|~~~)/gm)?.length ?? 0;
  return `${fencesBefore % 2 === 1 ? "```\n" : ""}${text.slice(cut + 1)}`;
}

/** A full-width prompt pinned above the tile's scrolling replies. */
function PromptBubble({
  text,
  cwd,
  threadRef,
}: {
  text: string;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
}) {
  return (
    <div className="relative z-10 w-full shrink-0 rounded-md bg-message/60 px-3 py-1.5 text-left text-message-foreground shadow-lg shadow-black/40">
      {/* Two lines of the text-xs + leading-4 markdown below. */}
      <div className="max-h-8 overflow-hidden">
        <ChatMarkdown
          text={text.slice(0, PREVIEW_MESSAGE_CHARS)}
          cwd={cwd}
          threadRef={threadRef}
          lineBreaks
          parseRawHtml={false}
          className="text-xs leading-4"
        />
      </div>
    </div>
  );
}

export const FlowSessionPreview = memo(function FlowSessionPreview({
  entry,
  voiceTarget = false,
}: {
  entry: FlowAttentionEntry | FlowBenchEntry;
  voiceTarget?: boolean;
}) {
  const gt = useGT();
  const translate = useMessages();
  const { thread } = entry;
  const { resolvedTheme } = useTheme();
  const navigate = useNavigate();
  const ref = (() => scopeThreadRef(thread.environmentId, thread.id))();
  const important = useSessionImportanceStore((state) => state.keys.has(scopedThreadKey(ref)));
  // Each tile uses the existing environment-scoped, live detail subscription.
  const visibleTurnItems = useThreadVisibleTurnItems(ref);
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const { environments } = useEnvironments();
  const environment = environments.find((item) => item.environmentId === thread.environmentId);
  const disconnected = environment?.connection.phase !== "connected";
  const providers = useAtomValue(serverEnvironment.providersValueAtom(thread.environmentId));
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const providerEntry = (() =>
    providers
      ? deriveProviderInstanceEntries(providers).find((entry) => entry.instanceId === instanceId)
      : undefined)();
  const selectedModel = providerEntry?.models.find(
    (model) => model.slug === thread.modelSelection.model,
  );
  const rawModelLabel = selectedModel
    ? getTriggerDisplayModelName(selectedModel, providerEntry?.driverKind)
    : thread.modelSelection.model;
  const modelLabel = providerEntry
    ? stripIconRedundantModelPrefix(rawModelLabel, providerEntry.driverKind)
    : rawModelLabel;
  const status = entry.kind === "bench" ? entry.status : null;
  const working = status === "Working";
  const latestRun = thread.latestRun;
  const runningRunId = thread.runtime?.activeRunId ?? null;
  const loaded = visibleTurnItems.length > 0;
  const { prompt, messages, activities, liveToolId, thinking } = (() => {
    const entries = deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems,
      optimisticMessages: [],
    });
    // The chat's own row derivation decides which tool row is live, or that
    // the session is thinking.
    const rows =
      working && entries.length > 0
        ? deriveMessagesTimelineRows({
            timelineEntries: entries,
            latestRun,
            runningRunId,
            isWorking: true,
            turnDiffSummaries: [],
            supportsConversationRollback: false,
          })
        : [];
    const liveRow = rows.findLast((row) => row.kind === "work-live" && row.active);
    const allMessages = entries.flatMap((entry) =>
      entry.kind === "message" ? [entry.message] : [],
    );
    // Found before blank messages are dropped, so an attachment-only prompt still splits the turn.
    const promptIndex = allMessages.findLastIndex((message) => message.role === "user");
    const latestUserMessage = allMessages[promptIndex];
    return {
      liveToolId: liveRow?.kind === "work-live" ? liveRow.entry.id : null,
      thinking: rows.some((row) => row.kind === "thinking"),
      // The latest user message heads the tile; only its replies scroll below it.
      prompt: latestUserMessage?.text.trim() ? latestUserMessage : null,
      messages: allMessages
        .slice(promptIndex + 1)
        .filter((message) => message.text.trim())
        .slice(-3),
      activities: entries
        .flatMap((entry) => (entry.kind === "work" ? [entry.entry] : []))
        .slice(-3),
    };
  })();
  const allSubagents = useAtomValue(
    environmentThreadDetails.threadAtom(ref),
    (detail) => detail?.projection.subagents,
  );
  const subagents = (() =>
    (allSubagents ?? []).filter((agent) => isOrchestrationV2WorkActive(agent.status)))();
  const footerThreadIds = (() =>
    new Set(subagents.flatMap((agent) => (agent.childThreadId ? [agent.childThreadId] : []))))();
  const liveStatus = thinking
    ? THINKING_STATUS
    : status === "Monitoring"
      ? backgroundWorkStatus(thread.pendingBackgroundTasks, footerThreadIds)
      : null;
  const iconContext = (() => ({
    activeThreadEnvironmentId: thread.environmentId,
    resolvedTheme,
  }))();
  const scrollRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the live reply viewport after its content changes, while preserving manual scroll position.
  useLayoutEffect(() => {
    if (followLatest.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
    // A live status row can resize the reply viewport without new turn items.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New content or a live status row changes the viewport without changing its ref.
  }, [visibleTurnItems, liveStatus?.label]);

  const flowCardPeer = entry.kind === "attention" ? "" : undefined;
  const openSession = () => {
    useFlowStore.getState().inspectSession(scopedThreadKey(ref));
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };
  const openSubagent = (threadId: ThreadId) => {
    const childRef = scopeThreadRef(thread.environmentId, threadId);
    inspectFlowConversation(childRef);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(childRef),
    });
  };

  return (
    // Checkout metadata heads the tile; subagents stay below, both outside its click target.
    <div
      className="flex w-full min-w-0 max-w-lg flex-col gap-1"
      data-flow-session-key={scopedThreadKey(ref)}
      data-flow-session-name={thread.title}
    >
      <FlowSessionCheckoutStrip thread={thread} />
      <section
        role="button"
        tabIndex={0}
        data-flow-preview=""
        data-modal-item=""
        data-modal-key={scopedThreadKey(ref)}
        aria-label={
          important
            ? gt`Open ${{ title: thread.title }} · Important`
            : gt`Open ${{ title: thread.title }}`
        }
        onClick={(event) => {
          if (window.getSelection()?.isCollapsed === false) return;
          // Markdown links and code-block controls keep their own action.
          if ((event.target as Element).closest("a, button")) return;
          openSession();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          openSession();
        }}
        className={cn(
          "flex h-96 w-full min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-card/40 outline-hidden hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          voiceTarget && "[anchor-name:--flow-voice] ring-2 ring-inset ring-ring",
          important && IMPORTANT_SESSION_SURFACE_CLASS,
        )}
      >
        <header className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
          {/* Waiting sessions have a Flow bar card; their favicon and title morph into it
            (flowOverviewTransition). */}
          {project ? (
            <span data-flow-session-icon={flowCardPeer} className="flex shrink-0">
              <ProjectFavicon project={project} className="size-8" />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-baseline gap-2">
              <h2
                data-flow-session-title={flowCardPeer}
                className={cn(
                  "min-w-0 flex-1 truncate text-sm font-medium",
                  important && IMPORTANT_SESSION_TITLE_CLASS,
                )}
              >
                {thread.title}
              </h2>
              {entry.kind === "attention" ? (
                <span
                  className={cn("shrink-0 text-xs font-medium", FLOW_STATUS_CLASS[entry.status])}
                >
                  {translate(FLOW_STATUS_MESSAGES[entry.status])}
                </span>
              ) : null}
            </div>
            <p className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
              <span className="min-w-0 shrink truncate">
                {environments.length > 1 ? `${environment?.label ?? "Unknown environment"} · ` : ""}
                {project?.title ?? gt`Unknown project`}
              </span>
              <span className="ml-auto flex min-w-0 shrink-[2] items-center gap-1">
                {providerEntry ? (
                  <ProviderInstanceIcon
                    driverKind={providerEntry.driverKind}
                    displayName={providerEntry.displayName}
                    acpRegistryAgentId={providerEntry.acpRegistryAgentId}
                    acpRegistryIconUrl={providerEntry.acpRegistryIconUrl}
                    iconClassName="size-3 shrink-0"
                  />
                ) : null}
                <span className="min-w-0 truncate">
                  {modelLabel} ·{" "}
                  {String(
                    thread.modelSelection.options?.find((option) =>
                      ["reasoningEffort", "effort", "reasoning", "variant"].includes(option.id),
                    )?.value ?? "Default effort",
                  )}
                  {disconnected ? gt` · Disconnected` : ""}
                </span>
              </span>
            </p>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-3">
          {prompt ? (
            <PromptBubble
              key={prompt.id}
              text={prompt.text}
              cwd={thread.worktreePath ?? project?.workspaceRoot}
              threadRef={ref}
            />
          ) : null}
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              followLatest.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 32;
            }}
            // Fills the height between the pinned prompt and tool stack.
            // Replies vanish beneath its shadow; the padding is the gap at rest.
            className={cn(
              "min-h-0 flex-1 overflow-y-auto text-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
              prompt && "pt-1.5",
            )}
          >
            {messages.map((message) => (
              <div key={message.id} className="mb-3">
                <ChatMarkdown
                  text={previewMarkdownTail(message.text)}
                  cwd={thread.worktreePath ?? project?.workspaceRoot}
                  threadRef={ref}
                  isStreaming={Boolean(message.streaming)}
                  lineBreaks={shouldPreserveAssistantLineBreaks(message.text)}
                  parseRawHtml
                  className="text-xs"
                />
              </div>
            ))}
            {!prompt && messages.length === 0 && activities.length === 0 && !liveStatus ? (
              <p className="text-xs text-muted-foreground">
                {disconnected
                  ? gt`Waiting for connection…`
                  : loaded
                    ? gt`Waiting for agent activity…`
                    : gt`Loading session…`}
              </p>
            ) : null}
          </div>
          {activities.length > 0 || liveStatus ? (
            <ToolActivityIconCtx value={iconContext}>
              <ul className="mt-3 shrink-0 border-t border-border/50 pt-2">
                {activities.map((activity) => (
                  <li key={activity.id}>
                    <WorkEntryPreview
                      entry={activity}
                      workspaceRoot={thread.worktreePath ?? project?.workspaceRoot}
                      active={activity.id === liveToolId}
                    />
                  </li>
                ))}
                {liveStatus ? (
                  <li>
                    <LiveStatusPreview
                      {...liveStatus}
                      label={
                        liveStatus === THINKING_STATUS
                          ? translate(THINKING_STATUS.label)
                          : liveStatus.label
                      }
                    />
                  </li>
                ) : null}
              </ul>
            </ToolActivityIconCtx>
          ) : null}
        </div>
      </section>
      <FlowSubagentFooter
        subagents={subagents}
        parentRef={ref}
        providers={providers ?? EMPTY_PROVIDERS}
        onOpenThread={openSubagent}
        onOpenSession={openSession}
      />
    </div>
  );
});
