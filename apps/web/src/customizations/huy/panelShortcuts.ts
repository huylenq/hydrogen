import { RIGHT_PANEL_JUMP_KEYBINDING_COMMANDS, type KeybindingCommand } from "@t3tools/contracts";
import { create } from "zustand";
import { PANEL_KEY_COMMANDS, registerAppCommands, runAppCommand } from "../../appCommands";

// Guest pages prevent the key before the host can decline it. Only advertise commands
// for existing tabs and panels that currently allow resizing.
const usePanelCommands = create<readonly (readonly KeybindingCommand[])[]>(() => []);

export function useForwardedPanelCommands() {
  const groups = usePanelCommands();
  return groups.flat();
}

function registerPanelCommands(
  commands: readonly KeybindingCommand[],
  handler: (command: KeybindingCommand, index: number) => boolean,
) {
  const unregister = registerAppCommands((command) => {
    const index = commands.findIndex((candidate) => candidate === command);
    const match = commands[index];
    return match !== undefined && handler(match, index);
  });
  usePanelCommands.setState((groups) => [...groups, commands], true);
  return () => {
    unregister();
    usePanelCommands.setState((groups) => groups.filter((group) => group !== commands), true);
  };
}

export function registerPanelResize(handler: Parameters<typeof registerAppCommands>[0]) {
  return registerPanelCommands([...PANEL_KEY_COMMANDS], (command) => handler(command));
}

export function registerPanelTabJumps(count: number, jump: (index: number) => boolean) {
  const commands = RIGHT_PANEL_JUMP_KEYBINDING_COMMANDS.slice(0, count);
  return registerPanelCommands(commands, (_, index) => jump(index));
}

export function runForwardedPanelAction(action: string) {
  for (const commands of usePanelCommands.getState()) {
    const command = commands.find((candidate) => candidate === action);
    if (command) return runAppCommand(command);
  }
  return false;
}
