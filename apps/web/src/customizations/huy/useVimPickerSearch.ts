import { useState, type KeyboardEvent } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import { modalPickerStartsInInsert } from "../../modalKeyboardDom";

export function vimPickerKey(event: KeyboardEvent<HTMLElement>, enabled: boolean, editing = false) {
  if (
    !enabled ||
    event.nativeEvent.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    (editing && !event.ctrlKey)
  )
    return event.key;
  if (event.key === "j") return "ArrowDown";
  if (event.key === "k") return "ArrowUp";
  return event.key;
}

/** Adapt the React event before Base UI handles it, keeping its virtual cursor and scrolling. */
export function adaptVimPickerKey(
  event: KeyboardEvent<HTMLElement>,
  enabled: boolean,
  editing = false,
) {
  const key = vimPickerKey(event, enabled, editing);
  if (key !== event.key) {
    event.key = key;
    event.ctrlKey = false;
  }
}

export function useVimPickerSearch(open = true) {
  const enabled = useClientSettings((settings) => settings.modalKeyboardEnabled);
  const [wasOpen, setWasOpen] = useState(open);
  const [editing, setEditing] = useState(modalPickerStartsInInsert);
  if (wasOpen !== open) {
    setWasOpen(open);
    setEditing(modalPickerStartsInInsert());
  }
  return {
    enabled,
    readOnly: enabled && !editing,
    onPointerDown: () => setEditing(true),
    onBlur: () => setEditing(false),
    onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      if (!enabled || event.nativeEvent.isComposing || event.keyCode === 229) return false;
      if (!event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if ((editing && event.key === "Escape") || (!editing && ["/", "i"].includes(event.key))) {
          (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) setEditing(!editing);
          return true;
        }
      }
      adaptVimPickerKey(event, true, editing);
      return false;
    },
  };
}
