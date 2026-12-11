import { useEffect } from "react";
import { overlayModeForCommand } from "../../components/CommandPalette.logic";
import { registerAppCommands } from "../../appCommands";
import { dispatchCommandPalette } from "../../commandPaletteStore";
import { restoreModalReturnFocus } from "../../modalKeyboardDom";
import { getClientSettings } from "../../hooks/useSettings";
import { requestModalFocus, useModalKeyboardStore } from "../../modalKeyboardStore";

export function usePaletteCommands() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Registers app commands that open the mounted palette and thread switcher.
  useEffect(
    () =>
      registerAppCommands((command) => {
        if (command === "chat.new") {
          dispatchCommandPalette({ _tag: "OpenNewThreadIn" });
          return true;
        }
        const mode = overlayModeForCommand(command);
        if (mode === null) return false;
        dispatchCommandPalette({ _tag: "ToggleMode", mode });
        return true;
      }),
    [],
  );
}

export function restoreVimPaletteFocus() {
  if (!getClientSettings().modalKeyboardEnabled) return false;
  if (!restoreModalReturnFocus()) requestModalFocus(useModalKeyboardStore.getState().surface);
  return true;
}
