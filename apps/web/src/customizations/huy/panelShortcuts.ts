import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  RIGHT_PANEL_JUMP_KEYBINDING_COMMANDS,
  type KeybindingCommand,
} from "@t3tools/contracts/keybindings";
import { useFlowStore } from "../../flowStore";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { create } from "zustand";
import { PANEL_KEY_COMMANDS, registerAppCommands, runAppCommand } from "../../appCommands";

// Guest pages prevent the key before the host can decline it. Only advertise commands
// for existing tabs and panels that currently allow resizing.
const usePanelCommands = create<readonly (readonly KeybindingCommand[])[]>(() => []);

export function useForwardedPanelCommands() {
  const groups = usePanelCommands();
  return groups.flat();
}

// Only desktop guest pages forward Flow jumps through the menu bridge.
export function useDesktopPanelCommands() {
  const commands = useForwardedPanelCommands();
  const flowOpen = useFlowStore((state) => state.open);
  return flowOpen ? [...THREAD_JUMP_KEYBINDING_COMMANDS, ...commands] : commands;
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
  const jump = THREAD_JUMP_KEYBINDING_COMMANDS.find((command) => command === action);
  if (jump) return useFlowStore.getState().open && !isModelPickerOpen() && runAppCommand(jump);

  for (const commands of usePanelCommands.getState()) {
    const command = commands.find((candidate) => candidate === action);
    if (command) return runAppCommand(command);
  }
  return false;
}
