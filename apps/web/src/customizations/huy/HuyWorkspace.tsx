import "./workspace.css";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { ModalKeyboard } from "../../components/ModalKeyboard";
import { useSidebar } from "../../components/ui/sidebar";
import { useFlowStore } from "../../flowStore";
import { useFlowJumpCancellation } from "../../hooks/useFlowAutoJump";
import { registerAppCommands, runAppCommand } from "../../appCommands";
import { resolveShortcutCommand } from "../../keybindings";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { toggleFlowMode, toggleFlowOverview } from "./toggleFlowMode";

export function useHuyWorkspace({
  flowAvailable,
  isMacosDesktop,
  isWindowFullscreen,
}: {
  flowAvailable: boolean;
  isMacosDesktop: boolean;
  isWindowFullscreen: boolean;
}) {
  useFlowJumpCancellation();
  const flowOpen = useFlowStore((state) => state.open);
  const hideWindowButtons =
    isMacosDesktop &&
    flowAvailable &&
    flowOpen &&
    typeof window.desktopBridge?.setWindowButtonVisibility === "function";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps desktop window controls and workspace keyboard registrations synchronized with the mounted layout.
  useEffect(() => {
    if (!isMacosDesktop) return;
    const setVisible = window.desktopBridge?.setWindowButtonVisibility;
    if (typeof setVisible !== "function") return;
    const update = (visible: boolean) => {
      void setVisible(visible).catch((error) => {
        console.error("Could not update window button visibility.", error);
      });
    };
    update(!hideWindowButtons);
    return () => update(true);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Native fullscreen transitions reset traffic light visibility.
  }, [isMacosDesktop, hideWindowButtons, isWindowFullscreen]);

  return { flowOpen, hideWindowButtons };
}

/** Custom workspace chrome has one mount independent of upstream sidebar markup. */
export function HuyWorkspace({ children, hasThread }: { children: ReactNode; hasThread: boolean }) {
  return (
    <>
      {!hasThread ? <ModalKeyboard hasThread={false} /> : null}
      <div data-workspace-content="" className="flex min-h-0 min-w-0 flex-1">
        {children}
      </div>
    </>
  );
}

export function useHuyWorkspaceCommands(
  keybindings: ResolvedKeybindingsConfig,
  flowAvailable: boolean,
) {
  const sidebar = useSidebar();
  const sidebarRef = useRef(sidebar);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps desktop window controls and workspace keyboard registrations synchronized with the mounted layout.
  useLayoutEffect(() => {
    sidebarRef.current = sidebar;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps desktop window controls and workspace keyboard registrations synchronized with the mounted layout.
  useEffect(
    () =>
      registerAppCommands((command) => {
        if (command === "flow.toggle" && flowAvailable) {
          toggleFlowMode(sidebarRef.current);
          return true;
        }
        if (command === "flow.overview.toggle" && flowAvailable) {
          toggleFlowOverview(sidebarRef.current);
          return true;
        }
        return false;
      }),
    [flowAvailable],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps desktop window controls and workspace keyboard registrations synchronized with the mounted layout.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]"))
      )
        return;
      const command = resolveShortcutCommand(event, keybindings, {
        context: { terminalFocus: isTerminalFocused() },
      });
      if (
        (command === "flow.toggle" || command === "flow.overview.toggle") &&
        runAppCommand(command)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [keybindings]);
}
