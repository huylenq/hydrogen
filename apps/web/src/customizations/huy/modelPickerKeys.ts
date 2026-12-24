import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export function barePickerKey(event: KeyboardEvent) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

export function pickerNumber(index: number) {
  return index < 9 ? String(index + 1) : undefined;
}

export const speedKeys = { standard: "s", fast: "f", ultrafast: "u" } as const;
const reserved = new Set([..."hjkli", ...Object.values(speedKeys), "c", "p"]);

/** Prefer a letter in the option label without stealing navigation or a fixed shortcut. */
export function modelOptionKeys(labels: readonly string[]) {
  const available = new Set([..."abcdefghijklmnopqrstuvwxyz"].filter((key) => !reserved.has(key)));
  return labels.map((label) => {
    const key =
      [...label.toLowerCase()].find((letter) => available.has(letter)) ??
      available.values().next().value;
    if (key) available.delete(key);
    return key;
  });
}

/** Handle the docked controls before the combobox and the effort column's letter typeahead. */
export function handleModelPickerKey(event: ReactKeyboardEvent<HTMLElement>, close: () => void) {
  const target = event.target;
  if (!barePickerKey(event.nativeEvent) || !(target instanceof HTMLElement)) return;
  if (target.closest("input:not(:read-only), textarea, [contenteditable=true]")) return;
  const menu = target.closest<HTMLElement>("[data-model-picker-option-menu]");
  if (!menu && !event.currentTarget.contains(target)) return;
  const level = target.matches("[data-effort-level]");
  const digit = /^[1-9]$/.test(event.key);
  if (!menu && digit && !target.closest("[data-model-picker-effort]")) return;
  const control =
    level && event.key === "Enter"
      ? target
      : digit || /^[a-z]$/.test(event.key)
        ? (menu ?? event.currentTarget).querySelector<HTMLElement>(
            `[aria-keyshortcuts="${event.key}"]`,
          )
        : null;
  if (!control || control.matches(":disabled, [aria-disabled=true], [data-disabled]")) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  control.click();
  if (control.hasAttribute("data-effort-level")) close();
}
