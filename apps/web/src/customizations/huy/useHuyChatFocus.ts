import { useOwnerWindow } from "~/lib/ownerWindow";
import { useEffect, useLayoutEffect } from "react";
import { shouldRefocusComposerOnWindowFocus } from "../../components/ChatView.logic";
import { useLocation } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useOptionalSidebar } from "../../components/ui/sidebar";
import { getClientSettings } from "../../hooks/useSettings";
import { useFlowStore } from "../../flowStore";
import { requestModalFocus, useModalKeyboardStore } from "../../modalKeyboardStore";
import { focusModalSurface } from "../../modalKeyboardDom";
import { useRightPanelStore } from "../../rightPanelStore";

type ChatFocusHost = {
  active?: boolean;
  activeThreadRef: ScopedThreadRef | null;
  rightPanelOpen: boolean;
  rightPanelPresent: boolean;
  shouldUseRightPanelSheet: boolean;
  rightPanelMaximized: boolean;
  revealConversation: () => void;
};

/** Reveal the requested surface before focusing it, including sheets and mobile drawers. */
export function useHuyChatFocus({
  active = true,
  activeThreadRef,
  rightPanelOpen,
  rightPanelPresent,
  shouldUseRightPanelSheet,
  rightPanelMaximized,
  revealConversation,
}: ChatFocusHost) {
  const modalFocusRequest = useModalKeyboardStore((state) => state.focusRequest);
  const sidebar = useOptionalSidebar();
  const flowOpen = useFlowStore((state) => state.open);
  // The thread view reveals panels before fulfilling focus, after their DOM commits.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fulfills pending focus intent only after the requested panel and its focus anchor mount.
  useLayoutEffect(() => {
    if (!active || !sidebar || !modalFocusRequest || !getClientSettings().modalKeyboardEnabled)
      return;
    if (modalFocusRequest !== "sidebar" && sidebar.isMobile && sidebar.openMobile) {
      sidebar.setOpenMobile(false);
      return;
    }
    if (modalFocusRequest === "rightPanel") {
      if (!activeThreadRef) {
        useModalKeyboardStore.setState({ focusRequest: null });
        return;
      }
      if (!rightPanelOpen) {
        useRightPanelStore.getState().show(activeThreadRef);
        return;
      }
      if (!rightPanelPresent) return;
    } else {
      if (shouldUseRightPanelSheet && rightPanelPresent) {
        if (rightPanelOpen && activeThreadRef) useRightPanelStore.getState().close(activeThreadRef);
        return;
      }
      if (
        (modalFocusRequest === "conversation" || modalFocusRequest === "question") &&
        rightPanelMaximized
      ) {
        revealConversation();
        return;
      }
      if (modalFocusRequest === "sidebar") {
        if (sidebar.isMobile && !sidebar.openMobile) {
          sidebar.setOpenMobile(true);
          return;
        }
        if (!sidebar.isMobile && !sidebar.open) {
          sidebar.setOpen(true);
          return;
        }
      }
      if (modalFocusRequest === "flow" && !flowOpen) {
        useFlowStore.getState().setOpen(true);
        return;
      }
    }
    if (
      focusModalSurface(modalFocusRequest, useModalKeyboardStore.getState().focusRightPanelTabs)
    ) {
      useModalKeyboardStore.setState({ focusRequest: null });
    }
  });
}

export function useComposerEntryFocusEnabled(threadId: ThreadId | undefined, embedded: boolean) {
  const mainWindow = useOwnerWindow() === window;
  const arrivedByFlowJump = useLocation({
    select: (location) => location.state.flowAutoJump === true,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Routes focus to the conversation when the mounted thread changes.
  useEffect(() => {
    if (!mainWindow || embedded || !threadId) return;
    if (getClientSettings().modalKeyboardEnabled) requestModalFocus("conversation");
    else if (arrivedByFlowJump) focusModalSurface("conversation");
  }, [threadId, arrivedByFlowJump, embedded, mainWindow]);
  return (
    !embedded && (!mainWindow || (!arrivedByFlowJump && !getClientSettings().modalKeyboardEnabled))
  );
}

export function canRestoreComposerWindowFocus(
  ...args: Parameters<typeof shouldRefocusComposerOnWindowFocus>
) {
  return !getClientSettings().modalKeyboardEnabled && shouldRefocusComposerOnWindowFocus(...args);
}
