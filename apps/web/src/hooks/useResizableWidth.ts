import * as Schema from "effect/Schema";
import { type PointerEvent as ReactPointerEvent, useLayoutEffect, useRef } from "react";

import { useLocalStorage, writeLocalStorageValue } from "./useLocalStorage";
import { useResizeDrag } from "./useResizeDrag";
import { useStableCallback } from "./useStableCallback";

// Null while no width is saved, so an unsaved width survives a responsive default changing.
const StoredWidthSchema = Schema.NullOr(
  Schema.Union([
    Schema.Finite,
    Schema.Struct({ ratio: Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThan(1)) }),
  ]),
);

/** The host must size itself from this custom property. */
export const RESIZABLE_WIDTH_PROPERTY = "--resizable-width";

export interface UseResizableWidthOptions {
  readonly storageKey: string;
  /** Row width for proportional sizing. Null waits for measurement, omitted keeps pixel widths. */
  readonly relativeTo?: number | null | undefined;
  readonly defaultWidth: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly edge: "left" | "right";
}

export interface ResizableWidthHandlers {
  readonly ref: (node: HTMLElement | null) => (() => void) | undefined;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** Uses the current default until a width is chosen; persists on drag end, not every frame. */
export function useResizableWidth(options: UseResizableWidthOptions): {
  readonly width: number;
  readonly setWidth: (width: number) => void;
  readonly handlers: ResizableWidthHandlers;
  /** Grows (or, with a negative delta, shrinks) the panel within its bounds and persists it. */
  readonly resizeBy: (delta: number) => void;
} {
  const { storageKey, defaultWidth, minWidth, maxWidth, edge, relativeTo } = options;

  const clamp = (value: number): number => {
    if (!Number.isFinite(value)) return defaultWidth;
    return Math.max(minWidth, Math.min(maxWidth, value));
  };

  // Panels that share a key follow each other's drags, in this tab and in others.
  const [storedWidth] = useLocalStorage(storageKey, null, StoredWidthSchema);
  const preferredWidth =
    typeof storedWidth === "number"
      ? storedWidth
      : storedWidth && relativeTo
        ? Math.round(storedWidth.ratio * relativeTo)
        : defaultWidth;
  const clampedWidth = clamp(preferredWidth);
  const latestOptions = useRef({ clamp, storageKey, width: clampedWidth });
  const resizeBy = (delta: number) => {
    const current = latestOptions.current;
    const width = current.clamp(current.width + delta);
    latestOptions.current = { ...current, width };
    commitWidth(current.storageKey, width);
  };
  const restoreWidth = useStableCallback((host: HTMLElement | null) => {
    host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${clampedWidth}px`);
  });
  const currentStorageKey = useStableCallback(() => storageKey);

  // A drag may outlive a window resize. Use the row width at release.
  const commitWidth = useStableCallback((nextStorageKey: string, nextWidth: number) => {
    if (relativeTo === null) return;
    const value = relativeTo ? { ratio: nextWidth / relativeTo } : nextWidth;
    // A width storage rejects still applies for this session.
    writeLocalStorageValue(nextStorageKey, value, null, StoredWidthSchema, {
      keepRejected: true,
    });
  });

  // Old preferences have no row measurement. Preserve the visible split on first inline use.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Migrate only pixel values, never persist a temporary clamp of a saved ratio.
  useLayoutEffect(() => {
    if (relativeTo && typeof storedWidth === "number") commitWidth(storageKey, clampedWidth);
  }, [relativeTo, storedWidth, commitWidth, storageKey, clampedWidth]);

  const drag = useResizeDrag<HTMLElement>((event) => {
    const host = event.currentTarget.parentElement;
    // Disable drag transitions through transition-property; the host renders transition-duration.
    host?.style.setProperty("transition-property", "none");
    // Capture the originating thread; switching storage keys cancels this drag.
    const startStorageKey = storageKey;
    const startWidth = clampedWidth;
    return {
      width: startWidth,
      edge,
      bounds: { min: minWidth, max: maxWidth },
      resize(nextWidth) {
        host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${nextWidth}px`);
        return nextWidth;
      },
      finish(finalWidth, moved) {
        if (moved) commitWidth(startStorageKey, finalWidth);
        if (!moved || currentStorageKey() !== startStorageKey) restoreWidth(host);
      },
      cleanup(committed) {
        host?.style.removeProperty("transition-property");
        if (!committed) {
          host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${latestOptions.current.width}px`);
        }
      },
    };
  });

  // Bounds can change mid-drag (sidebar opens, window narrows), and the render
  // that carries them rewrites the committed width, so re-apply the live pointer position.
  const { cancel, refresh } = drag;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Commits held-key options and abandons the old thread's drag using the new width before paint.
  useLayoutEffect(() => {
    const changedThread = latestOptions.current.storageKey !== storageKey;
    latestOptions.current = { clamp, storageKey, width: clampedWidth };
    if (changedThread) cancel();
    else refresh({ min: minWidth, max: maxWidth });
  }, [cancel, clamp, clampedWidth, storageKey, refresh, minWidth, maxWidth]);

  return {
    width: clampedWidth,
    resizeBy,
    setWidth: (value) => commitWidth(storageKey, clamp(value)),
    handlers: {
      ref: drag.ref,
      onPointerDown: drag.onPointerDown,
      onPointerMove: drag.onPointerMove,
      onPointerUp: drag.onPointerUp,
      onPointerCancel: drag.onPointerCancel,
      onLostPointerCapture: drag.onLostPointerCapture,
    },
  };
}
