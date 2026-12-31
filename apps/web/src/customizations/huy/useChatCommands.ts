import { useOwnerWindow } from "~/lib/ownerWindow";
import { composerShortcutCommands } from "../../components/chat/composerShortcuts";
import {
  useChatShortcuts,
  type ChatShortcutCommands,
  type ChatShortcutHandler,
} from "../../components/chat/useChatShortcuts";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { PANEL_KEY_COMMANDS, registerAppCommands, runAppCommand } from "../../appCommands";

type ChatCommand = KeybindingCommand | "composer.toggleWorkspace";

/** Bind the current chat actions without changing command priority on each render. */
export function useChatCommands(
  execute: (command: ChatCommand, repeat: boolean) => boolean,
  focusReview: () => boolean,
) {
  const current = useRef({ execute, focusReview });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps long-lived registered keyboard handlers on the committed chat actions.
  useLayoutEffect(() => {
    current.current = { execute, focusReview };
  });
  const executeCurrent = useStableCallback((command: ChatCommand, repeat: boolean) =>
    current.current.execute(command, repeat),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps long-lived registered keyboard handlers on the committed chat actions.
  useEffect(
    () =>
      registerAppCommands((command) => {
        if (command === "review.focus") return current.current.focusReview();
        if (
          command === "question.focus" ||
          command === "rightPanel.enter" ||
          command === "thread.rename" ||
          command === "thread.snooze"
        )
          return false;
        return executeCurrent(command, false);
      }),
    [executeCurrent],
  );
  return executeCurrent;
}

// The dispatcher is created in this scope, rather than in ChatView's render, so its
// long-lived command binding does not retain the render's thread projection.
export function useChatCommandDispatcher(input: {
  commands: ChatShortcutCommands;
  composerRef: Parameters<typeof composerShortcutCommands>[0];
  branchToolbarRef: Parameters<typeof composerShortcutCommands>[1];
  fallback: (command: KeybindingCommand) => ChatShortcutHandler | undefined;
  commit: () => boolean;
  focusReview: () => boolean;
  active: boolean;
}) {
  useChatCommands(
    (command, repeat) => {
      if (!input.active) return false;
      if (command === "composer.toggleWorkspace")
        return input.branchToolbarRef.current?.toggleWorkspace() ?? false;
      if (command === "git.commit" && input.commit()) return true;
      const handler =
        input.commands[command] ??
        composerShortcutCommands(input.composerRef, input.branchToolbarRef)[command] ??
        input.fallback(command);
      if (!handler) return false;
      return (
        handler({
          event: new KeyboardEvent("keydown", { repeat }),
          terminalFocusOwner: getTerminalFocusOwner(),
        }) !== false
      );
    },
    () => input.active && input.focusReview(),
  );
}

export function useHydrogenChatShortcuts(
  input: Parameters<typeof useChatShortcuts>[0] & {
    commit: () => boolean;
    focusReview: () => boolean;
  },
) {
  const mainWindow = useOwnerWindow() === window;
  useChatCommandDispatcher({ ...input, active: mainWindow && input.enabled && !input.embedded });
  return useChatShortcuts({
    ...input,
    fallback: (command) =>
      mainWindow && PANEL_KEY_COMMANDS.has(command)
        ? () => runAppCommand(command)
        : input.fallback(command),
  });
}
