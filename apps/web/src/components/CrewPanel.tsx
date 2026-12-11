import { T, msg, plural, part, useGT, useMessages } from "gt-react";
import { m } from "../i18n/messages";
import { GrokBotIcon } from "./GrokBotIcon";
import type {
  CrewBot,
  CrewEntry,
  CrewHandoff,
  CrewSnapshot,
  EnvironmentId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  canUseCrewReply,
  showCrewConversationTimestamp,
} from "@t3tools/client-runtime/crew-conversation";
import { useParams, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CornerDownLeftIcon,
  LinkIcon,
  RefreshCwIcon,
  SearchIcon,
  UnlinkIcon,
  UnplugIcon,
  XIcon,
} from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useComposerHandleContext } from "../composerHandleContext";
import {
  canStopCrewDelivery,
  classifyCrewSendFailure,
  crewDraftBudgetText,
  crewDraftKey,
  crewDraftPreview,
  crewDraftValidationError,
  crewHandoffStatus,
  crewTaskContextSources,
  crewTaskContextThread,
  crewDraftSendInput,
  formatCrewReplyDraft,
  type CrewDraftScope,
} from "@t3tools/client-runtime/crew-draft";
import { crewBotSelectionKey, useCrewStore } from "../crewStore";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { useThreadShell, useThreadVisibleTurnItems } from "../state/entities";
import { crewEnvironment } from "../state/crew";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../threadRoutes";
import { Button } from "./ui/button";
import { GrokBotAvatar } from "./GrokBotAvatar";
import { GrokBotMessage } from "./GrokBotMessage";
import { CrewContextEditor } from "./CrewContextEditor";
import { estimateCrewTokens } from "@t3tools/shared/crewContext";
import { Switch } from "./ui/switch";
import { Badge } from "./ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { InputGroup, InputGroupAddon } from "./ui/input-group";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "./ui/popover";
import { ScrollArea } from "./ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { cn } from "../lib/utils";

function commandError(result: {
  readonly cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"];
}): string {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : m(msg("The Grok Bot request failed."));
}

export function CrewPanel() {
  const gt = useGT();
  const open = useCrewStore((state) => state.open);
  const chatOpen = useCrewStore((state) => state.chatOpen);
  const params = useParams({ strict: false });
  const routeRef = resolveThreadRouteRef(params);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const askOrigin = useCrewStore((state) => state.askOrigin);
  const environmentId = askOrigin?.environmentId ?? routeRef?.environmentId ?? primaryEnvironmentId;
  const environment = useEnvironment(environmentId);
  if (!open) return null;
  const supported = environment?.serverConfig?.environment.capabilities.crew === true;
  const unavailableMessage = environment?.serverConfig
    ? gt`Update this environment’s T3 server to connect your bots.`
    : gt`Connect to a T3 environment to use Grok Bot.`;

  return (
    <aside
      aria-label={gt`Grok Bot`}
      data-crew-panel=""
      style={{ paddingTop: "calc(var(--workspace-controls-top) + var(--workspace-topbar-height))" }}
      className={cn(
        "relative flex min-h-0 shrink-0 bg-background",
        chatOpen &&
          "before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-border",
      )}
    >
      {environmentId && supported ? (
        <ConnectedCrewPanel
          key={environmentId}
          environmentId={environmentId}
          environmentLabel={environment?.label ?? gt`this environment`}
          routeRef={routeRef}
        />
      ) : (
        <>
          {chatOpen ? (
            <CrewChatShell>
              <CrewUnavailableChat
                title={gt`Grok Bot unavailable`}
                description={unavailableMessage}
              />
            </CrewChatShell>
          ) : null}
          <div className="flex w-(--crew-rail-width) flex-col items-center border-l border-border px-1.5 py-2">
            <Button size="icon-xl" variant="ghost-muted" disabled aria-label={gt`Search bots`}>
              <SearchIcon />
            </Button>
            <div className="flex-1" />
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    size="icon-xl"
                    variant="ghost-muted"
                    aria-label={gt`Grok Bot unavailable`}
                    title={gt`Grok Bot unavailable`}
                  />
                }
              >
                <GrokBotIcon />
                <CrewConnectionDot status="disconnected" />
              </PopoverTrigger>
              <PopoverPopup side="left" align="end" className="w-72">
                <PopoverTitle className="">
                  <T>Grok Bot unavailable</T>
                </PopoverTitle>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {unavailableMessage}
                </p>
              </PopoverPopup>
            </Popover>
          </div>
        </>
      )}
    </aside>
  );
}

function CrewChatShell({ children }: { children: ReactNode }) {
  const gt = useGT();
  return (
    <section
      aria-label={gt`Grok Bot chat`}
      data-crew-chat=""
      className="flex min-h-0 w-(--crew-chat-width) min-w-0 shrink-0 flex-col border-l border-border bg-background"
    >
      {children}
    </section>
  );
}

function CloseCrewChatButton() {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Close bot chat`}
            onClick={() => useCrewStore.getState().collapseChat()}
          />
        }
      >
        <XIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup>
        <T>Close bot chat</T>
      </TooltipPopup>
    </Tooltip>
  );
}

function CrewUnavailableChat({ title, description }: { title: string; description: string }) {
  return (
    <>
      <div className="flex min-h-14 items-center justify-between gap-2 border-b border-border/60 px-3">
        <h3 className="truncate text-sm font-medium">{title}</h3>
        <CloseCrewChatButton />
      </div>
      <Empty className="">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <GrokBotIcon className="size-6" />
          </EmptyMedia>
          <EmptyDescription className="">{description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </>
  );
}

function CrewConnectionDot({
  status,
  inline = false,
}: {
  status: CrewSnapshot["connection"]["status"];
  inline?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full ring-2 ring-background",
        !inline && "absolute right-1 bottom-1",
        status === "connected"
          ? "bg-success"
          : status === "error"
            ? "bg-destructive"
            : status === "connecting"
              ? "bg-warning"
              : "bg-muted-foreground/60",
      )}
    />
  );
}

function ConnectedCrewPanel({
  environmentId,
  environmentLabel,
  routeRef,
}: {
  environmentId: EnvironmentId;
  environmentLabel: string;
  routeRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const snapshotQuery = useEnvironmentQuery(
    crewEnvironment.snapshot({ environmentId, input: undefined }),
  );
  const connect = useAtomCommand(crewEnvironment.connect, { reportFailure: false });
  const disconnect = useAtomCommand(crewEnvironment.disconnect, { reportFailure: false });
  const chatOpen = useCrewStore((state) => state.chatOpen);
  const snapshot = snapshotQuery.data;
  const activeAccountScope = snapshot?.connection.accountScope ?? "";
  const selectionKey = crewBotSelectionKey(environmentId, activeAccountScope);
  const selectedBotId = useCrewStore((state) => state.selectedBotByAccount[selectionKey]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accountScope, setAccountScope] = useState("");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const connected = snapshot?.connection.status === "connected";
  const bot = snapshot?.bots.find((item) => item.id === selectedBotId) ?? null;
  const accountScopes = snapshot?.connection.availableAccountScopes ?? [];
  const connectionError = error ?? snapshotQuery.error ?? snapshot?.connection.error;
  const connectionStatus = snapshot?.connection.status ?? "disconnected";
  const statusLabel =
    snapshotQuery.isPending && !snapshot
      ? gt`Loading…`
      : connectionStatus === "connected"
        ? gt`Connected`
        : connectionStatus === "connecting"
          ? gt`Connecting…`
          : connectionError
            ? gt`Connection error`
            : gt`Disconnected`;
  const filteredBots =
    snapshot?.bots.filter((item) =>
      item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    ) ?? [];
  const attentionBotIds = new Set(
    snapshot?.handoffs
      .filter(
        (handoff) =>
          handoff.accountScope === activeAccountScope &&
          (handoff.acceptance === "uncertain" ||
            handoff.delegation?.delivery.status === "uncertain" ||
            handoff.delegation?.delivery.status === "failed" ||
            (handoff.delegation?.correlation === "needs_attention" &&
              handoff.delegation.delivery.status !== "stopped" &&
              handoff.delegation.delivery.status !== "delivered")),
      )
      .map((handoff) => handoff.botId),
  );

  async function changeConnection() {
    setBusy(true);
    setError(null);
    const result = connected
      ? await disconnect({ environmentId, input: undefined })
      : await connect({
          environmentId,
          input: accountScope.trim() ? { accountScope: accountScope.trim() } : {},
        });
    if (result._tag === "Failure") setError(commandError(result));
    snapshotQuery.refresh();
    setBusy(false);
  }

  function selectBot(item: CrewBot, toggle: boolean) {
    if (toggle && chatOpen && selectedBotId === item.id) {
      useCrewStore.getState().collapseChat();
    } else {
      useCrewStore.getState().selectBot(environmentId, activeAccountScope, item.id);
    }
    setSearchOpen(false);
  }

  return (
    <>
      {chatOpen ? (
        <CrewChatShell>
          {connected && snapshot && bot && !bot.unavailableReason ? (
            <CrewConversationView
              key={JSON.stringify([activeAccountScope, bot.id, bot.sessionId])}
              environmentId={environmentId}
              routeRef={routeRef}
              bot={bot}
              snapshot={snapshot}
              refreshSnapshot={snapshotQuery.refresh}
            />
          ) : (
            <CrewUnavailableChat
              title={bot?.name ?? (connected ? gt`Choose a bot` : gt`Grok Bot disconnected`)}
              description={
                bot?.unavailableReason
                  ? gt`${{ reason: bot.unavailableReason }} Continue in the Grok Bot app.`
                  : connected
                    ? gt`Select a bot from the rail to open its conversation.`
                    : gt`Use the connection button at the bottom of the rail to reconnect your bots.`
              }
            />
          )}
        </CrewChatShell>
      ) : null}
      <nav
        aria-label={gt`Grok Bot bots`}
        data-crew-rail=""
        className="relative flex w-(--crew-rail-width) min-h-0 shrink-0 flex-col items-center border-l border-border bg-background py-2"
      >
        <Popover open={searchOpen} onOpenChange={setSearchOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <Button
                      size="icon-xl"
                      variant="ghost-muted"
                      aria-label={gt`Search bots`}
                      disabled={!connected}
                    />
                  }
                />
              }
            >
              <SearchIcon />
            </TooltipTrigger>
            <TooltipPopup side="left">
              <T>Search bots</T>
            </TooltipPopup>
          </Tooltip>
          <PopoverPopup side="left" align="start" sideOffset={8} className="w-80" padding="none">
            <div className="space-y-2 border-b border-border/60 p-3">
              <PopoverTitle className="">
                <T>Bots and groups</T>{" "}
                <span className="ml-1 text-muted-foreground/60">{snapshot?.bots.length}</span>
              </PopoverTitle>
              <Input
                size="compact"
                type="search"
                aria-label={gt`Search bots and groups`}
                placeholder={gt`Search bots…`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <ScrollArea className="max-h-[min(24rem,60vh)]">
              <div className="space-y-0.5 p-1.5">
                {filteredBots.map((item) => (
                  <Button
                    key={item.id}
                    variant="ghost"
                    className="h-auto w-full justify-start text-left sm:h-auto"
                    onClick={() => selectBot(item, false)}
                  >
                    <GrokBotAvatar
                      bot={item}
                      roster={snapshot?.bots}
                      environmentId={environmentId}
                      accountScope={activeAccountScope}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{item.name}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {item.isGroup
                          ? gt`${plural({ count: item.memberIds.length }, { one: part`${{ count: item.memberIds.length }} member`, other: part`${{ count: item.memberIds.length }} members` })}`
                          : gt`Bot`}
                      </span>
                    </span>
                    {item.unavailableReason ? (
                      <Badge variant="secondary" size="sm">
                        <T>App only</T>
                      </Badge>
                    ) : null}
                    <ChevronRightIcon className="size-3.5 text-muted-foreground/60" />
                  </Button>
                ))}
                {filteredBots.length === 0 ? (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                    {search.trim()
                      ? gt`No bots match “${{ search }}”.`
                      : gt`Create a bot in Grok Bot, then refresh.`}
                  </p>
                ) : null}
              </div>
            </ScrollArea>
          </PopoverPopup>
        </Popover>
        <ScrollArea className="mt-2 min-h-0 w-full flex-1">
          <div className="flex flex-col items-center gap-1.5 py-1">
            {connected
              ? snapshot?.bots.map((item) => {
                  const selected = chatOpen && selectedBotId === item.id;
                  const needsAttention = attentionBotIds.has(item.id);
                  return (
                    <Tooltip key={item.id}>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-xl"
                            className={cn("relative size-11 sm:size-11", selected && "")}
                            aria-label={`${item.name}${item.isGroup ? ", group" : ""}${needsAttention ? ", delivery needs attention" : ""}`}
                            aria-pressed={selected}
                            onClick={() => selectBot(item, true)}
                          />
                        }
                      >
                        <GrokBotAvatar
                          bot={item}
                          roster={snapshot?.bots}
                          environmentId={environmentId}
                          accountScope={activeAccountScope}
                          size={34}
                        />
                        {needsAttention ? (
                          <span
                            aria-hidden="true"
                            className="absolute right-0.5 bottom-0.5 size-2 rounded-full bg-warning ring-2 ring-background"
                          />
                        ) : null}
                      </TooltipTrigger>
                      <TooltipPopup side="left" sideOffset={8}>
                        {item.name}
                        {item.isGroup ? gt` · Group` : ""}
                        {item.unavailableReason ? gt` · App only` : ""}
                        {needsAttention ? gt` · Delivery needs attention` : ""}
                      </TooltipPopup>
                    </Tooltip>
                  );
                })
              : null}
            {connected && snapshot?.bots.length === 0 ? (
              <span className="px-1 pt-3 text-center text-3xs leading-relaxed text-muted-foreground">
                <T>No bots yet</T>
              </span>
            ) : null}
          </div>
        </ScrollArea>
        <div className="mt-2 flex shrink-0 flex-col items-center border-t border-border/60 pt-2">
          <Popover>
            <Tooltip>
              <TooltipTrigger
                render={
                  <PopoverTrigger
                    render={
                      <Button
                        size="icon-xl"
                        variant="ghost-muted"
                        className="h-auto flex-col sm:h-auto"
                        aria-label={gt`Grok Bot connection: ${{ statusLabel }}`}
                      />
                    }
                  />
                }
              >
                <span className="relative flex size-7 items-center justify-center">
                  <GrokBotIcon />
                  <CrewConnectionDot status={connectionError ? "error" : connectionStatus} />
                </span>
                {!connected ? (
                  <span className="text-3xs font-normal">
                    <T>Connect</T>
                  </span>
                ) : null}
              </TooltipTrigger>
              <TooltipPopup side="left">
                {statusLabel} · {environmentLabel}
              </TooltipPopup>
            </Tooltip>
            <PopoverPopup side="left" align="end" sideOffset={8} className="w-80">
              <div className="space-y-4">
                <div>
                  <PopoverTitle className="">
                    <T>Grok Bot</T>
                  </PopoverTitle>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{environmentLabel}</p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <CrewConnectionDot status={connectionError ? "error" : connectionStatus} inline />
                  <span className="flex-1">{statusLabel}</span>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Refresh Grok Bot`}
                    title={gt`Refresh bots and connection`}
                    onClick={snapshotQuery.refresh}
                    disabled={busy}
                  >
                    <RefreshCwIcon />
                  </Button>
                </div>
                {connected ? (
                  <div className="space-y-1 text-xs">
                    <p className="text-muted-foreground">
                      <T>Connected account</T>
                    </p>
                    <p className="select-text break-all">{activeAccountScope}</p>
                  </div>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {gt`Connect the Grok Bot account saved on ${{ environmentLabel }} to see your bots.`}
                    </p>
                    {accountScopes.length > 0 ? (
                      <Select
                        value={accountScope}
                        onValueChange={(value) => setAccountScope(value ?? "")}
                        disabled={busy}
                      >
                        <SelectTrigger
                          size="sm"
                          className="w-full"
                          aria-label={gt`Grok Bot account`}
                        >
                          <SelectValue>{accountScope || gt`Saved account`}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="">
                            <T>Saved account</T>
                          </SelectItem>
                          {accountScopes.map((scope) => (
                            <SelectItem key={scope} value={scope}>
                              {scope}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <Collapsible>
                        <CollapsibleTrigger
                          render={
                            <Button
                              size="sm"
                              variant="ghost-muted"
                              className="group w-full justify-start"
                            />
                          }
                        >
                          <T>Choose another account</T>
                          <ChevronDownIcon className="ml-auto size-3 transition-transform group-data-panel-open:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsiblePanel>
                          <div className="space-y-1.5 pt-2">
                            <Input
                              size="sm"
                              aria-label={gt`Grok Bot account`}
                              value={accountScope}
                              maxLength={256}
                              disabled={busy}
                              onChange={(event) => setAccountScope(event.target.value)}
                              placeholder={gt`Account ID (optional)`}
                            />
                            <p className="text-xs text-muted-foreground">
                              <T>Leave blank to use your saved account.</T>
                            </p>
                          </div>
                        </CollapsiblePanel>
                      </Collapsible>
                    )}
                  </>
                )}
                {connectionError ? (
                  <p role="alert" className="text-xs text-destructive">
                    {connectionError}
                  </p>
                ) : null}
                <Button
                  className="w-full"
                  variant={connected ? "outline" : "default"}
                  size="sm"
                  disabled={
                    busy ||
                    snapshotQuery.isPending ||
                    !snapshot ||
                    connectionStatus === "connecting"
                  }
                  onClick={() => void changeConnection()}
                >
                  {connected ? <UnplugIcon /> : <GrokBotIcon />}
                  {busy
                    ? connected
                      ? gt`Disconnecting…`
                      : gt`Connecting…`
                    : connected
                      ? gt`Disconnect`
                      : gt`Connect Grok Bot`}
                </Button>
              </div>
            </PopoverPopup>
          </Popover>
        </div>
      </nav>
    </>
  );
}

function CrewConversationView({
  environmentId,
  routeRef,
  bot,
  snapshot,
  refreshSnapshot,
}: {
  environmentId: EnvironmentId;
  routeRef: ScopedThreadRef | null;
  bot: CrewBot;
  snapshot: CrewSnapshot;
  refreshSnapshot: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const connected = snapshot.connection.status === "connected";
  const input = {
    botId: bot.id,
    ...(snapshot.connection.accountScope ? { accountScope: snapshot.connection.accountScope } : {}),
    ...(bot.sessionId ? { sessionId: bot.sessionId } : {}),
  };
  const conversationQuery = useEnvironmentQuery(
    crewEnvironment.conversation({ environmentId, input }),
  );
  const loadConversation = useAtomQueryRunner(crewEnvironment.conversation, {
    reportFailure: false,
    refresh: true,
  });
  const send = useAtomCommand(crewEnvironment.send, { reportFailure: false, reportDefect: false });
  const stopDelivery = useAtomCommand(crewEnvironment.stopDelivery, { reportFailure: false });
  const composerRef = useComposerHandleContext();
  const navigate = useNavigate();
  const [olderEntries, setOlderEntries] = useState<ReadonlyArray<CrewEntry>>([]);
  const [olderCursor, setOlderCursor] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const conversationScrollRef = useRef<HTMLDivElement>(null);
  const followRepliesRef = useRef(true);
  const prependScrollRef = useRef<{ height: number; top: number } | null>(null);
  const conversation = conversationQuery.data;
  const scope: CrewDraftScope | null = conversation
    ? {
        environmentId,
        accountScope: conversation.accountScope,
        botId: conversation.botId,
        sessionId: conversation.sessionId,
      }
    : null;
  const scopeKey = scope ? crewDraftKey(scope) : null;
  const draft = useCrewStore((state) => (scopeKey ? state.drafts[scopeKey] : undefined));
  const askOrigin = useCrewStore((state) => state.askOrigin);
  const currentThread = useThreadShell(routeRef);
  const currentOrigin =
    currentThread && routeRef?.environmentId === environmentId
      ? { environmentId, threadId: routeRef.threadId, title: currentThread.title }
      : null;
  const origin = draft
    ? draft.origin
    : askOrigin?.environmentId === environmentId
      ? askOrigin
      : null;
  const handoffs = snapshot.handoffs.filter(
    (handoff) =>
      handoff.botId === bot.id &&
      (!scope ||
        (handoff.sessionId === scope.sessionId && handoff.accountScope === scope.accountScope)),
  );
  const sourceRef = (() =>
    origin ? { environmentId: origin.environmentId, threadId: origin.threadId } : null)();
  const sourceTurnItems = useThreadVisibleTurnItems(sourceRef);
  const contextSources = (() =>
    crewTaskContextSources(sourceRef ? crewTaskContextThread(sourceTurnItems) : null, messages))();
  const draftError = draft?.text.trim() ? crewDraftValidationError(draft, messages) : null;
  const receipt = handoffs.find((handoff) => handoff.nonce === draft?.nonce);
  const canStartNew = receipt?.acceptance === "accepted" || receipt?.acceptance === "rejected";
  const entries = [
    ...new Map(
      [...olderEntries, ...(conversation?.entries ?? [])].map((entry) => [entry.id, entry]),
    ).values(),
  ];
  const nextCursor = olderCursor === undefined ? conversation?.nextBeforeSeq : olderCursor;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the Crew conversation scroll viewport at its current reading edge as entries arrive.
  useLayoutEffect(() => {
    if (!conversation?.entries && olderEntries.length === 0) return;
    const viewport = conversationScrollRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    if (!viewport) return;
    // Keep older-history reads in place; follow new replies only while already at the end.
    const prepend = prependScrollRef.current;
    if (prepend) {
      viewport.scrollTop = prepend.top + viewport.scrollHeight - prepend.height;
      prependScrollRef.current = null;
    } else if (followRepliesRef.current) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [conversation?.entries, olderEntries]);

  async function loadOlder() {
    if (nextCursor === null || nextCursor === undefined || loadingOlder) return;
    setLoadingOlder(true);
    const result = await loadConversation({
      environmentId,
      input: {
        ...input,
        ...(scope ? { sessionId: scope.sessionId, accountScope: scope.accountScope } : {}),
        beforeSeq: nextCursor,
      },
    });
    if (result._tag === "Success") {
      const viewport = conversationScrollRef.current?.querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"]',
      );
      if (viewport) {
        prependScrollRef.current = { height: viewport.scrollHeight, top: viewport.scrollTop };
      }
      setOlderEntries((previous) => [...result.value.entries, ...previous]);
      setOlderCursor(result.value.nextBeforeSeq);
    } else setNotice(commandError(result));
    setLoadingOlder(false);
  }

  async function sendMessage() {
    if (!scope || !draft || !connected || busy) return;
    const currentDraft = useCrewStore.getState().drafts[crewDraftKey(scope)];
    if (!currentDraft) return;
    const request = crewDraftSendInput(scope, currentDraft);
    if (!request) return;
    // Persist before crossing the wire. Reopening the panel never repeats a send.
    useCrewStore.getState().markAttempted(scope);
    setBusy(true);
    setNotice(null);
    const result = await send({ environmentId, input: request });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      const failure = classifyCrewSendFailure(error, messages);
      useCrewStore.getState().recoverRejectedDraft(scope, request.nonce, error);
      setNotice(
        failure.disposition === "rejected"
          ? gt`${{ message: failure.message }} Your draft is available to edit.`
          : gt`${{ message: failure.message }} Delivery could not be confirmed. Refresh the conversation and check its receipt before composing another message.`,
      );
    }
    refreshSnapshot();
    conversationQuery.refresh();
    setBusy(false);
  }

  function unlinkTask() {
    if (!scope || busy || (draft?.attempted && !canStartNew)) return;
    const store = useCrewStore.getState();
    if (draft?.attempted) store.clearDraft(scope);
    store.unlinkDraft(scope);
    setNotice(
      draft?.attempted
        ? gt`New messages are unlinked. Sent messages keep their originating task.`
        : gt`Question kept. Attached task context removed and automatic delivery disabled.`,
    );
  }

  async function stopAutomaticDelivery(handoff: CrewHandoff) {
    const result = await stopDelivery({
      environmentId,
      input: { accountScope: handoff.accountScope, handoffId: handoff.id },
    });
    setNotice(
      result._tag === "Failure"
        ? commandError(result)
        : gt`Future delivery stopped. This does not cancel the bot or coding work already started.`,
    );
    refreshSnapshot();
  }

  function applyReply(entry: CrewEntry, handoff?: CrewHandoff) {
    if (!scope || !routeRef || routeRef.environmentId !== environmentId) return;
    if (handoff?.originThreadId && handoff.originThreadId !== routeRef.threadId) return;
    const inserted = composerRef?.current?.insertTextAtEnd(
      formatCrewReplyDraft(scope, bot.name, entry, handoff?.id),
      { ensureLeadingBoundary: true },
    );
    setNotice(
      inserted
        ? gt`Reply added to the coding task draft. Review it before sending.`
        : gt`Open the coding task composer to use this reply.`,
    );
  }

  function replyActions(entry: CrewEntry, handoff?: CrewHandoff) {
    if (!canUseCrewReply(entry)) return null;
    const originElsewhere =
      handoff?.originThreadId &&
      (routeRef?.threadId !== handoff.originThreadId || routeRef.environmentId !== environmentId);
    return originElsewhere ? (
      <Button
        size="sm"
        variant="ghost"
        onClick={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams({ environmentId, threadId: handoff.originThreadId! }),
          })
        }
      >
        <T>Open originating task</T>
      </Button>
    ) : routeRef?.environmentId === environmentId ? (
      <Button size="xs" variant="ghost-muted" onClick={() => applyReply(entry, handoff)}>
        <CornerDownLeftIcon className="size-3" /> <T>Use this reply</T>
      </Button>
    ) : null;
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-2 py-2">
        <GrokBotAvatar
          bot={bot}
          roster={snapshot.bots}
          environmentId={environmentId}
          accountScope={snapshot.connection.accountScope}
          size={36}
          animated
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{bot.name}</h3>
          <Tooltip>
            <TooltipTrigger render={<p className="truncate text-xs text-muted-foreground" />}>
              {bot.isGroup
                ? gt`Group · ${plural({ count: bot.memberIds.length }, { one: part`${{ count: bot.memberIds.length }} member`, other: part`${{ count: bot.memberIds.length }} members` })}`
                : gt`Bot conversation`}
            </TooltipTrigger>
            <TooltipPopup>
              {gt`Session: ${{ session: (scope?.sessionId ?? bot.sessionId ?? gt`Loading`) || gt`Default` }}`}
            </TooltipPopup>
          </Tooltip>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Refresh conversation`}
          title={gt`Refresh conversation`}
          onClick={() => {
            conversationQuery.refresh();
            refreshSnapshot();
          }}
        >
          <RefreshCwIcon className="size-3.5" />
        </Button>
        <CloseCrewChatButton />
      </div>
      <ScrollArea
        ref={conversationScrollRef}
        className="min-h-0 flex-1"
        onScrollCapture={(event) => {
          const viewport = event.target;
          if (
            !(viewport instanceof HTMLElement) ||
            viewport.dataset.slot !== "scroll-area-viewport"
          )
            return;
          followRepliesRef.current =
            viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 24;
        }}
      >
        <div className="space-y-3 px-3 py-4">
          {handoffs.some((handoff) => handoff.originThreadId) ? (
            <Collapsible>
              <CollapsibleTrigger
                render={
                  <Button size="sm" variant="ghost-muted" className="group w-full justify-start" />
                }
              >
                <LinkIcon className="size-3.5" />
                <T>Task delegations</T>
                <Badge variant="secondary" size="sm">
                  {handoffs.filter((handoff) => handoff.originThreadId).length}
                </Badge>
                <ChevronDownIcon className="ml-auto size-3 transition-transform group-data-panel-open:rotate-180" />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="space-y-3 pt-2">
                  {handoffs
                    .filter((handoff) => handoff.originThreadId)
                    .slice(-10)
                    .toReversed()
                    .map((handoff) => (
                      <div
                        key={handoff.id}
                        className="space-y-1 border-t border-border pt-2 text-xs"
                      >
                        <p className="font-medium">
                          {gt`${{ status: crewHandoffStatus(handoff, messages) }} · ${plural({ count: handoff.replies.length }, { one: part`${{ count: handoff.replies.length }} reply`, other: part`${{ count: handoff.replies.length }} replies` })}`}
                        </p>
                        {handoff.delegation?.delivery.error ? (
                          <p className="text-destructive">{handoff.delegation.delivery.error}</p>
                        ) : null}
                        {canStopCrewDelivery(handoff) ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => void stopAutomaticDelivery(handoff)}
                          >
                            <T>Stop automatic delivery</T>
                          </Button>
                        ) : null}
                        <Collapsible>
                          <CollapsibleTrigger
                            render={<Button type="button" size="xs" variant="ghost-muted" />}
                          >
                            <T>View sent context</T>
                          </CollapsibleTrigger>
                          <CollapsiblePanel>
                            <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-2">
                              {handoff.wireText ?? handoff.text}
                            </p>
                          </CollapsiblePanel>
                        </Collapsible>
                        <p className="line-clamp-2 text-muted-foreground">{handoff.text}</p>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void navigate({
                              to: "/$environmentId/$threadId",
                              params: { environmentId, threadId: handoff.originThreadId! },
                            })
                          }
                        >
                          <T>Open originating task</T>
                        </Button>
                        {handoff.replies.map((reply) => (
                          <GrokBotMessage
                            key={reply.id}
                            entry={reply}
                            bot={bot}
                            bots={snapshot.bots}
                            environmentId={environmentId}
                            accountScope={snapshot.connection.accountScope}
                            actions={replyActions(reply, handoff)}
                          />
                        ))}
                      </div>
                    ))}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          ) : null}
          {nextCursor !== null && nextCursor !== undefined ? (
            <Button
              className="w-full"
              size="sm"
              variant="ghost"
              disabled={loadingOlder}
              onClick={() => void loadOlder()}
            >
              {loadingOlder ? gt`Loading…` : gt`Load older messages`}
            </Button>
          ) : null}
          {conversationQuery.error ? (
            <p role="alert" className="text-xs text-destructive">
              {conversationQuery.error}
            </p>
          ) : null}
          {entries.map((entry, index) => {
            const handoff = handoffs.find((item) =>
              item.replies.some((reply) => reply.id === entry.id),
            );
            return (
              <Fragment key={entry.id}>
                {showCrewConversationTimestamp(entry, entries[index - 1]) ? (
                  <time
                    dateTime={entry.createdAt!}
                    className="block py-2 text-center text-2xs text-muted-foreground"
                  >
                    {new Date(entry.createdAt!).toLocaleString([], {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                ) : null}
                <GrokBotMessage
                  entry={entry}
                  bot={bot}
                  bots={snapshot.bots}
                  environmentId={environmentId}
                  accountScope={snapshot.connection.accountScope}
                  actions={replyActions(entry, handoff)}
                />
              </Fragment>
            );
          })}
          {conversationQuery.isPending && entries.length === 0 ? (
            <p role="status" className="py-8 text-center text-xs text-muted-foreground">
              <T>Loading conversation…</T>
            </p>
          ) : null}
          {!conversationQuery.isPending && !conversationQuery.error && entries.length === 0 ? (
            <Empty className="">
              <EmptyHeader>
                <EmptyTitle className="">
                  <T>Start a conversation</T>
                </EmptyTitle>
                <EmptyDescription className="">
                  {gt`Send ${{ name: bot.name }} a question or share context from your task.`}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
        </div>
      </ScrollArea>
      <form
        className="max-h-[50%] shrink-0 space-y-2 overflow-y-auto border-t border-border/60 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void sendMessage();
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {origin ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground" />
                  }
                >
                  <LinkIcon className="size-3 shrink-0" />
                  <span className="truncate">
                    {draft?.attempted ? gt`Originating task: ` : gt`Linked to: `}
                    {origin.title}
                  </span>
                </TooltipTrigger>
                <TooltipPopup>
                  {draft?.attempted ? gt`Originating task` : gt`Linked to task`}: {origin.title}
                </TooltipPopup>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Unlink from task`}
                      disabled={!scope || busy || (draft?.attempted && !canStartNew)}
                      onClick={unlinkTask}
                    />
                  }
                >
                  <UnlinkIcon />
                </TooltipTrigger>
                <TooltipPopup>
                  {draft?.attempted
                    ? canStartNew
                      ? gt`Unlink from task and start a new message`
                      : gt`Check delivery before starting an unlinked message`
                    : gt`Unlink from task`}
                </TooltipPopup>
              </Tooltip>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>Direct message</T>
            </p>
          )}
        </div>
        {scope &&
        !draft?.attempted &&
        currentOrigin &&
        origin?.threadId !== currentOrigin.threadId ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            className="max-w-full"
            onClick={() => {
              useCrewStore.getState().linkDraft(scope, currentOrigin);
              setNotice(
                draft?.context
                  ? gt`Linked task changed. Question kept; attached context removed and automatic delivery disabled.`
                  : null,
              );
            }}
          >
            <LinkIcon />
            <span className="truncate">{gt`Link to ${{ title: currentOrigin.title }}`}</span>
          </Button>
        ) : null}
        {origin && scope && !draft?.attempted ? (
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-2 text-xs">
              <span>
                <T>Return reply to coding agent</T>
              </span>
              <Switch
                size="sm"
                checked={draft?.automaticDelivery ?? false}
                disabled={busy}
                onCheckedChange={(automaticDelivery) =>
                  useCrewStore.getState().updateDraftOptions(scope, { automaticDelivery })
                }
              />
            </label>
            {draft?.automaticDelivery ? (
              <p className="text-2xs leading-relaxed text-muted-foreground">
                <T>
                  The reply can continue this task when the agent is available. You can stop
                  automatic delivery after sending.
                </T>
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                disabled={busy}
                onClick={() =>
                  useCrewStore
                    .getState()
                    .updateDraftOptions(scope, { context: draft?.context ? null : {} })
                }
              >
                {draft?.context ? gt`Remove task context` : gt`Attach task context`}
              </Button>
              {draft?.context ? (
                <span className="text-2xs text-muted-foreground">
                  {draft.context.evidence?.length ?? 0} excerpts
                </span>
              ) : null}
            </div>
            {draft?.context ? (
              <CrewContextEditor
                context={draft.context}
                sources={contextSources}
                disabled={busy}
                onChange={(context) =>
                  useCrewStore.getState().updateDraftOptions(scope, { context })
                }
              />
            ) : null}
          </div>
        ) : null}
        <InputGroup className="**:data-[slot=textarea]:max-h-44">
          <Textarea
            unstyled
            aria-label={
              origin ? gt`Question and selected task context for bot` : gt`Message to bot`
            }
            placeholder={
              origin
                ? gt`Ask ${{ name: bot.name }} and add context…`
                : gt`Message ${{ name: bot.name }}…`
            }
            value={draft?.text ?? ""}
            maxLength={32000}
            disabled={!scope || draft?.attempted}
            onChange={(event) => {
              if (scope) useCrewStore.getState().editDraft(scope, event.target.value);
            }}
          />
          <InputGroupAddon align="block-end" className="">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {gt`To ${{ name: bot.name }}`}
            </span>
            {scope && !draft?.attempted && draft?.text ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  useCrewStore.getState().clearDraft(scope);
                  setNotice(null);
                }}
              >
                <T>Clear</T>
              </Button>
            ) : null}
            {scope && draft?.attempted && canStartNew ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  useCrewStore.getState().clearDraft(scope);
                  setNotice(null);
                }}
              >
                <T>New message</T>
              </Button>
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="submit"
                      size="icon-sm"
                      className=""
                      aria-label={gt`Send to ${{ name: bot.name }}`}
                      disabled={
                        !connected ||
                        !scope ||
                        !draft?.text.trim() ||
                        draft.attempted ||
                        !!draftError ||
                        busy
                      }
                    />
                  }
                >
                  <ArrowUpIcon />
                </TooltipTrigger>
                <TooltipPopup>{gt`Send to ${{ name: bot.name }}`}</TooltipPopup>
              </Tooltip>
            )}
          </InputGroupAddon>
        </InputGroup>
        {draft && !draft.attempted && (draft.text || draft.context) ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
              <span>
                {gt`~${{ count: estimateCrewTokens(crewDraftBudgetText(draft)).toLocaleString() }} tokens · 1,000–2,000 suggested`}
              </span>
              <Select
                value={String(draft.contextTokenBudget ?? 2000)}
                onValueChange={(value) => {
                  if (scope && value)
                    useCrewStore
                      .getState()
                      .updateDraftOptions(scope, { contextTokenBudget: Number(value) });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Message token budget`} className="w-auto">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {[1000, 2000, 4000].map((budget) => (
                    <SelectItem key={budget} value={String(budget)}>
                      {budget.toLocaleString()} limit
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {draftError ? (
              <p role="alert" className="text-xs text-destructive">
                {draftError}
              </p>
            ) : null}
            <Collapsible>
              <CollapsibleTrigger
                render={<Button type="button" size="xs" variant="ghost-muted" className="group" />}
              >
                <T>Preview outgoing message</T>
                <ChevronDownIcon className="size-3 group-data-panel-open:rotate-180" />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-xs">
                  {crewDraftPreview(draft)}
                </p>
                {draft.automaticDelivery ? (
                  <p className="pt-1 text-2xs text-muted-foreground">
                    <T>
                      A reply reference and routing instruction are added when sent. The estimate
                      includes them; the full sent message is available in delivery details.
                    </T>
                  </p>
                ) : null}
              </CollapsiblePanel>
            </Collapsible>
          </div>
        ) : null}
        {draft?.attempted ? (
          <div className="space-y-1">
            <p role="status" className="text-xs text-muted-foreground">
              {busy
                ? gt`Sending…`
                : receipt
                  ? crewHandoffStatus(receipt, messages)
                  : gt`Delivery unconfirmed. This message will not be resent.`}
            </p>
            {receipt && canStopCrewDelivery(receipt) ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void stopAutomaticDelivery(receipt)}
              >
                <T>Stop automatic delivery</T>
              </Button>
            ) : null}
            {receipt?.delegation?.delivery.error ? (
              <p className="text-xs text-destructive">{receipt.delegation.delivery.error}</p>
            ) : null}
            <Collapsible>
              <CollapsibleTrigger
                render={<Button size="xs" variant="ghost-muted" className="group -ml-1" />}
              >
                <T>Delivery details</T>
                <ChevronDownIcon className="size-3 transition-transform group-data-panel-open:rotate-180" />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <p className="select-all break-all py-1 text-xs text-muted-foreground">
                  {gt`Receipt ID: ${{ receipt: draft.nonce }}`}
                </p>
                <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-xs">
                  {receipt?.wireText ?? crewDraftPreview(draft)}
                </p>
              </CollapsiblePanel>
            </Collapsible>
          </div>
        ) : (
          <p className="px-1 text-2xs text-muted-foreground">
            <T>
              Only your question and attached context are shared. File contents and full task
              history are not included automatically.
            </T>
          </p>
        )}
        {notice ? (
          <p role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        ) : null}
      </form>
    </>
  );
}
