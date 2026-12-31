import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  canSnooze,
  effectiveSnoozed,
  type ThreadSnoozeShell,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";
import { readEnvironment } from "../../state/environments";
import { registerAppCommands, type AppCommand } from "../../appCommands";
import { requestCustomSnooze } from "../../components/customSnoozeDialogStore";
import { flowSessionActionTarget } from "../../modalKeyboardDom";
import { showModalFeedback } from "../../modalKeyboardStore";

type SnoozeThread = ThreadSnoozeShell &
  Pick<EnvironmentThreadShell, "environmentId" | "id" | "title">;

export function resolveThreadSnoozeTarget(
  threads: ReadonlyMap<string, SnoozeThread>,
  routeThreadKey: string | null,
  loadThread?: (ref: ScopedThreadRef) => SnoozeThread | null,
) {
  const lookup = (key: string) => {
    const known = threads.get(key);
    if (known) return known;
    const ref = parseScopedThreadKey(key);
    return ref ? (loadThread?.(ref) ?? null) : null;
  };
  const routed = routeThreadKey ? lookup(routeThreadKey) : null;
  const session = flowSessionActionTarget(
    routed && routeThreadKey ? { key: routeThreadKey, title: routed.title } : null,
  );
  const thread = session ? lookup(session.key) : null;
  return thread ? { thread, ref: scopeThreadRef(thread.environmentId, thread.id) } : null;
}

/** The keyboard uses the sidebar's mutations, including capability checks and wake behavior. */
export function createThreadSnoozeCommand(options: {
  readTarget: () => ReturnType<typeof resolveThreadSnoozeTarget>;
  supportsSnooze: (environmentId: EnvironmentId) => boolean;
  snooze: (ref: ScopedThreadRef, choice: { readonly snoozedUntil: string }) => void;
  unsnooze: (ref: ScopedThreadRef) => void;
}) {
  return (command: AppCommand): boolean => {
    if (command !== "thread.snooze") return false;
    const target = options.readTarget();
    if (!target) {
      showModalFeedback("Focus a Flow session or open an existing thread first");
      return true;
    }
    const { thread, ref } = target;
    if (!options.supportsSnooze(ref.environmentId)) {
      showModalFeedback("This environment does not support snoozing");
      return true;
    }
    const now = { now: new Date().toISOString() };
    if (effectiveSnoozed(thread, now)) {
      options.unsnooze(ref);
      return true;
    }
    if (!canSnooze(thread, now)) {
      showModalFeedback("This thread cannot be snoozed in its current state");
      return true;
    }
    // Capture the selected thread before the dialog takes focus or the grid changes.
    void requestCustomSnooze(true).then((choice) => {
      if (choice) options.snooze(ref, choice);
    });
    return true;
  };
}

export function useSidebarSnoozeCommand(
  threads: ReadonlyMap<string, SnoozeThread>,
  routeKey: string | null,
  loadThread: (ref: ScopedThreadRef) => SnoozeThread | null,
  configs: ReadonlySet<EnvironmentId>,
  snooze: Parameters<typeof createThreadSnoozeCommand>[0]["snooze"],
  unsnooze: Parameters<typeof createThreadSnoozeCommand>[0]["unsnooze"],
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers quick snooze against the mounted sidebar's thread inventory and commands.
  useEffect(
    () =>
      registerAppCommands(
        createThreadSnoozeCommand({
          readTarget: () => resolveThreadSnoozeTarget(threads, routeKey, loadThread),
          supportsSnooze: (id) =>
            configs.has(id) &&
            readEnvironment(id)?.serverConfig?.environment.capabilities.threadSnooze === true,
          snooze,
          unsnooze,
        }),
      ),
    [threads, routeKey, loadThread, configs, snooze, unsnooze],
  );
}
