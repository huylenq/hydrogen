import { getClientSettings } from "../../hooks/useSettings";
import { requestModalFocus } from "../../modalKeyboardStore";

/** Capture focus at submission; delayed acceptance must not steal it from another control. */
export function captureComposerAcceptance(captured?: () => void, owner?: Window) {
  if (captured) return captured;
  if (owner !== undefined && owner !== window) return keepCurrentFocus;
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
export function focusAfterComposerTraitEdit(focusComposer: () => void, owner?: Window) {
  return (owner === undefined || owner === window) && getClientSettings().modalKeyboardEnabled
    ? keepCurrentFocus
    : focusComposer;
}
