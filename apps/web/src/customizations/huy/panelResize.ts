import { create } from "zustand";
import { PANEL_KEY_COMMANDS, registerAppCommands, runAppCommand } from "../../appCommands";

// Guest pages prevent the key before the host can decline it. Only advertise shortcuts while
// an inline panel can actually resize.
const useResizablePanels = create(() => 0);

export function usePanelResizeAvailable() {
  return useResizablePanels((count) => count > 0);
}

export function registerPanelResize(handler: Parameters<typeof registerAppCommands>[0]) {
  const unregister = registerAppCommands(handler);
  useResizablePanels.setState((count) => count + 1);
  return () => {
    unregister();
    useResizablePanels.setState((count) => count - 1);
  };
}

export function runPanelResizeAction(action: string) {
  for (const command of PANEL_KEY_COMMANDS) {
    if (command === action) return runAppCommand(command);
  }
  return false;
}
