import { useLayoutEffect, useState } from "react";
import { observeResize } from "../../lib/observeResize";

export function useNarrowWorkspace(workspace: HTMLDivElement | null) {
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
  return narrowWorkspace;
}
