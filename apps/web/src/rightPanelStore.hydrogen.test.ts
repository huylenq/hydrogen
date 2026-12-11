import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, expect, it } from "vite-plus/test";
import { useClosedViewStore } from "./closedViewStore";
import {
  selectActiveRightPanel,
  selectActiveRightPanelSurface,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";

const refA = scopeThreadRef(EnvironmentId.make("env-1"), ThreadId.make("thread-A"));

beforeEach(() => {
  useClosedViewStore.setState(useClosedViewStore.getInitialState());
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
});

it("close hides the panel without clearing its selected surface", () => {
  useRightPanelStore.getState().open(refA, "device");
  useRightPanelStore.getState().close(refA);
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refA)).toBeNull();
  expect(selectSelectedRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
    id: "device",
    kind: "device",
  });
  expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
    isOpen: false,
    activeSurfaceId: "device",
    surfaces: [{ id: "device", kind: "device" }],
  });
});

it("reopens review and keeps it open on repeated focus without losing other surfaces", () => {
  useRightPanelStore.getState().open(refA, "files");
  useRightPanelStore.getState().open(refA, "diff");
  useRightPanelStore.getState().close(refA);
  useRightPanelStore.getState().open(refA, "diff");
  useRightPanelStore.getState().open(refA, "diff");
  const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
  expect(panel.isOpen).toBe(true);
  expect(panel.activeSurfaceId).toBe("diff");
  expect(panel.surfaces.map((surface) => surface.kind)).toEqual(["files", "diff"]);
});

it("toggles empty panel visibility without creating a surface", () => {
  useRightPanelStore.getState().toggleVisibility(refA);
  expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
    isOpen: true,
    activeSurfaceId: null,
    surfaces: [],
  });

  useRightPanelStore.getState().toggleVisibility(refA);
  expect(useRightPanelStore.getState().byThreadKey).toEqual({});
});

it("toggle hides the panel without discarding the active surface", () => {
  useRightPanelStore.getState().toggle(refA, "diff");
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refA)).toBe("diff");
  useRightPanelStore.getState().toggle(refA, "diff");
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refA)).toBeNull();
  expect(selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
    isOpen: false,
    activeSurfaceId: "diff",
    surfaces: [{ id: "diff", kind: "diff" }],
  });
});

it("toggle to a different kind switches active", () => {
  useRightPanelStore.getState().toggle(refA, "preview");
  useRightPanelStore.getState().toggle(refA, "device");
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refA)).toBe("device");
});

it("removeThread clears persisted state", () => {
  useRightPanelStore.getState().open(refA, "device");
  useRightPanelStore.getState().removeThread(refA);
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, refA)).toBeNull();
});

it("close on never-opened thread is a no-op", () => {
  useRightPanelStore.getState().close(refA);
  expect(useRightPanelStore.getState().byThreadKey).toEqual({});
});

it("tracks one surface per browser session", () => {
  useRightPanelStore.getState().openBrowser(refA, "tab-a");
  useRightPanelStore.getState().openBrowser(refA, "tab-b");

  const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refA);
  expect(state.surfaces.map((surface) => surface.id)).toEqual(["browser:tab-a", "browser:tab-b"]);
  expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
    id: "browser:tab-b",
    kind: "preview",
    resourceId: "tab-b",
  });
});
