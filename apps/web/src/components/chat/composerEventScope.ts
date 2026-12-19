import { useOwnerWindow, isElementOfAnyWindow } from "~/lib/ownerWindow";
import { useComposerHandleContext } from "../../composerHandleContext";
import { getClientSettings } from "../../hooks/useSettings";
import { modalPickerFinalFocus } from "../../modalKeyboardDom";
import { adaptVimPickerKey } from "../../customizations/huy/useVimPickerSearch";
import type { KeyboardEvent } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";

const COMPOSER_FLOATING_LAYER_SELECTOR = [
  '[data-composer-drawer-layer="true"]',
  '[data-chat-composer-floating-layer="true"]',
].join(",");

export const composerFloatingLayerProps = {
  "data-chat-composer-floating-layer": "true",
} as const;

export function useComposerMenuProps() {
  const composerRef = useComposerHandleContext();
  const owner = useOwnerWindow();
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });

  return {
    ...composerFloatingLayerProps,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      const vim = owner === window && getClientSettings().modalKeyboardEnabled;
      const editing =
        isElementOfAnyWindow(event.target) &&
        event.target.closest('input, textarea, [contenteditable="true"]') !== null;
      adaptVimPickerKey(event, vim, editing);
      if (vim && !editing && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (event.key === "h") event.key = "ArrowLeft";
        if (event.key === "l") event.key = "ArrowRight";
      }
    },
    // On touch, leave the menu's native focus return in place to avoid opening the on-screen keyboard.
    finalFocus: () => {
      const vimFocus = modalPickerFinalFocus(
        owner === window && getClientSettings().modalKeyboardEnabled,
      );
      if (vimFocus !== null) return vimFocus;
      if (isCoarsePointer || !composerRef) return true;
      const activeElement = owner.document.activeElement;
      if (activeElement !== owner.document.body && !isInsideComposerFloatingLayer(activeElement)) {
        return false;
      }
      composerRef.current?.focusAtEnd();
      return false;
    },
  };
}

export function isInsideComposerFloatingLayer(target: EventTarget | null): boolean {
  return isElementOfAnyWindow(target) && target.closest(COMPOSER_FLOATING_LAYER_SELECTOR) !== null;
}

export function isInsideCollapsedComposerControls(target: EventTarget | null): boolean {
  return (
    isElementOfAnyWindow(target) &&
    target.closest('[data-chat-composer-collapsed-controls="true"]') !== null
  );
}

export function isInsideRestingComposerControlScope(target: EventTarget | null): boolean {
  return (
    isElementOfAnyWindow(target) &&
    (target.closest('[data-chat-composer-resting-controls="true"]') !== null ||
      target.closest('[data-chat-composer-resting-images="true"]') !== null ||
      target.closest("[data-composer-context-control]") !== null ||
      isInsideComposerFloatingLayer(target))
  );
}

/**
 * composer.mode marks the trigger it opens; the menu's onOpenChangeComplete then moves focus
 * to the checked permission in that menu's own popup, after the menu placed its own focus.
 */
export function markOpenToPermissions(trigger: HTMLElement): void {
  trigger.dataset.openToPermissions = "true";
}

export function focusRequestedPermission(open: boolean, trigger: HTMLElement | null): void {
  if (!trigger?.dataset.openToPermissions) return;
  delete trigger.dataset.openToPermissions;
  if (open) focusCheckedPermission(trigger);
}

/** Focuses the checked permission in the menu this trigger opened. */
export function focusCheckedPermission(trigger: HTMLElement | null): void {
  const popupId = trigger?.getAttribute("aria-controls");
  const popup = trigger && popupId ? trigger.ownerDocument.getElementById(popupId) : null;
  popup
    ?.querySelector<HTMLElement>("[data-composer-permissions] [aria-checked='true']")
    ?.focus({ preventScroll: true });
}

/**
 * composer.effort marks the model picker trigger it opens; the picker then moves focus to the
 * selected effort level once its popup is open.
 */
export function markOpenToEffort(trigger: HTMLElement): void {
  trigger.dataset.openToEffort = "true";
}

/** Reads and clears an open-to mark: effort from composer.effort, permissions from composer.mode. */
export function takeOpenTarget(trigger: HTMLElement | null): "effort" | "permissions" | null {
  if (trigger?.dataset.openToEffort) {
    delete trigger.dataset.openToEffort;
    return "effort";
  }
  if (trigger?.dataset.openToPermissions) {
    delete trigger.dataset.openToPermissions;
    return "permissions";
  }
  return null;
}
