import { useLayoutEffect, useState } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { observeResize } from "../../lib/observeResize";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../../rightPanelLayout";

export function useRightPanelSheet(workspace: HTMLDivElement | null) {
  const compactViewport = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const [narrowWorkspace, setNarrowWorkspace] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measures the mounted workspace when its layout changes.
  useLayoutEffect(() => {
    if (!workspace) return;
    const measure = () => {
      const { width } = workspace.getBoundingClientRect();
      // PreviewPanelShell needs 360px for each of its two columns.
      if (width > 0) setNarrowWorkspace(Math.round(width) < 720);
    };
    measure();
    const stopObserving = observeResize(workspace, measure);
    window.addEventListener("resize", measure);
    return () => {
      stopObserving();
      window.removeEventListener("resize", measure);
    };
  }, [workspace]);
  return compactViewport || narrowWorkspace;
}
