import { getClientSettings } from "../../hooks/useSettings";
import { requestModalFocus } from "../../modalKeyboardStore";

/** Capture focus at submission; delayed acceptance must not steal it from another control. */
export function captureComposerAcceptance(captured?: () => void) {
  if (captured) return captured;
  const editor = document.activeElement;
  return () => {
    if (
      getClientSettings().modalKeyboardEnabled &&
      editor instanceof HTMLElement &&
      editor.isConnected &&
      document.activeElement === editor
    ) {
      editor.blur();
      requestModalFocus("conversation");
    }
  };
}

const keepCurrentFocus = () => {};

/** Editing prompt traits from a Vim picker keeps its navigation focus. */
export function focusAfterComposerTraitEdit(focusComposer: () => void) {
  return getClientSettings().modalKeyboardEnabled ? keepCurrentFocus : focusComposer;
}
