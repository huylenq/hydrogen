import { isEditableFocused } from "~/lib/editableFocus";
import { flowSessionActionTarget } from "~/modalKeyboardDom";
import { requestModalFocus, type useModalKeyboardStore } from "~/modalKeyboardStore";
import { openLiveVoice, useLiveVoiceState } from "~/speech/liveVoiceState";

export function voiceShortcut(
  event: KeyboardEvent,
  toggle: (() => void) | null,
  modelPickerOpen: () => boolean,
) {
  const target = event.target;
  if (!(target instanceof Element) || !toggle || event.isComposing || event.keyCode === 229)
    return false;
  const { ownerDocument } = target;
  // The start button unmounts during connection. A key on the document may
  // end that call, but must never start one in an ambiguous pane.
  const hangUpWithoutFocus =
    target === ownerDocument.body &&
    useLiveVoiceState.getState().end &&
    !ownerDocument.querySelector('[role="dialog"],[role="menu"]');
  if (
    (!hangUpWithoutFocus && !target.closest("[data-chat-column],[data-side-chat-pane]")) ||
    target.closest("[data-keybinding-capture],input,textarea,select,[role=menu]") ||
    target.closest("[role=dialog]")?.closest("[data-chat-column],[data-side-chat-pane]") ||
    (isEditableFocused(target) && !target.closest('[data-testid="composer-editor"]')) ||
    modelPickerOpen()
  )
    return false;
  if (!event.repeat) toggle();
}

export function isSideVoiceKey(event: KeyboardEvent) {
  return (
    event.key === "v" &&
    event.target instanceof Element &&
    event.target.closest("[data-side-chat-pane]") !== null &&
    !event.target.closest("diffs-container, iframe, webview")
  );
}

export function canToggleModalVoice(
  event: KeyboardEvent,
  current: ReturnType<typeof useModalKeyboardStore.getState>,
  sideVoice: boolean,
) {
  return (
    current.mode === "normal" &&
    !current.help &&
    !event.shiftKey &&
    (sideVoice ||
      current.surface === "conversation" ||
      current.surface === "flow" ||
      !!useLiveVoiceState.getState().end)
  );
}

export function toggleModalVoice(openThreadKey: string | null, unavailable: () => void) {
  const voice = useLiveVoiceState.getState();
  if (voice.end) return voice.end();

  const focused = document.activeElement;
  const session = flowSessionActionTarget(null);
  if (
    session &&
    focused instanceof HTMLElement &&
    focused.matches("[data-flow-preview],[data-flow-card]")
  ) {
    openLiveVoice(
      "main",
      async () => {
        focused.click();
        requestModalFocus("conversation");
        return session.key;
      },
      unavailable,
    );
    return;
  }
  const side = focused?.closest("[data-side-chat-pane]")?.getAttribute("data-side-chat-pane");
  const pane = side ? voice.side : voice.main;
  if (
    !pane?.toggle ||
    (side
      ? pane.threadId !== side
      : !openThreadKey ||
        pane.key !== openThreadKey ||
        flowSessionActionTarget({ key: pane.key, title: "" })?.key !== pane.key)
  )
    return unavailable();
  pane.toggle();
}
