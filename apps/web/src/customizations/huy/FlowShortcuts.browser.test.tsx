import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useFlowStore } from "~/flowStore";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { useSessionImportanceStore } from "./sessionImportance";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { act } from "../../../test/render";

const { loadHydrogenApp, renderHydrogenApp } = await vi.hoisted(
  () => import("../../../test/hydrogenApp"),
);

it("prioritizes the Flow queue over sidebar order and restores sidebar jumps after closing Flow", async () => {
  using cleanup = new DisposableStack();
  const initialFlow = useFlowStore.getState();
  const initialImportance = useSessionImportanceStore.getState();
  cleanup.defer(() => useFlowStore.setState(initialFlow, true));
  cleanup.defer(() => useSessionImportanceStore.setState(initialImportance, true));
  const first = threadWithHistory("thread-a", 1);
  const second = threadWithHistory("thread-b", 1);
  const third = threadWithHistory("thread-c", 1);
  const threads = [first, second, third];
  using _environment = installFakeEnvironment(threads, {
    keybindings: compileResolvedKeybindingsConfig([
      { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
    ]),
  });
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  const router = await loadHydrogenApp(first.id);
  await using _app = await renderHydrogenApp(router);
  const composer = page.getByTestId("composer-editor");

  // Flow and the sidebar disagree about the first thread even with the composer focused.
  const important = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, third.id));
  await act(() => {
    useSessionImportanceStore.setState({ keys: new Set([important]) });
    useFlowStore.getState().setOpen(true);
  });
  await vi.waitFor(() =>
    expect(document.querySelector("[data-flow-card]")?.getAttribute("data-flow-session-key")).toBe(
      important,
    ),
  );
  await userEvent.click(composer);
  await userEvent.keyboard("{Meta>}1{/Meta}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(third.id)));

  await act(() => {
    useSessionImportanceStore.setState({
      keys: new Set([scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, second.id))]),
    });
    useFlowStore.getState().toggleOverview();
  });
  await expect.element(page.getByRole("main", { name: "Working session previews" })).toBeVisible();
  await userEvent.keyboard("{Meta>}1{/Meta}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(second.id)));
  expect(useFlowStore.getState().overviewOpen).toBe(false);
  await act(() => useFlowStore.getState().setOpen(false));
  await userEvent.click(composer);
  await userEvent.keyboard("{Meta>}1{/Meta}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(first.id)));
});

it("starts a Vim draft in the focused Flow project even when the grid covers another project", async () => {
  await page.viewport(1400, 900);
  const open = threadWithHistory("open", 1);
  const other = { id: ProjectId.make("other"), title: "other" };
  const preview = { ...threadWithHistory("preview", 1), projectId: other.id };
  using _environment = installFakeEnvironment([open, preview], { extraProjects: [other] });
  const initialFlow = useFlowStore.getState();
  const drafts = useComposerDraftStore.getState();
  using cleanup = new DisposableStack();
  cleanup.defer(() => useFlowStore.setState(initialFlow, true));
  cleanup.defer(() => useComposerDraftStore.setState(drafts, true));
  const router = await loadHydrogenApp(open.id, { modalKeyboardEnabled: true });
  await using _app = await renderHydrogenApp(router);
  const composer = page.getByTestId("composer-editor");
  await expect.element(composer).toBeVisible();
  const draftProject = () => {
    const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
    return target?.kind === "draft" ? drafts.getDraftSession(target.draftId)?.projectId : null;
  };
  await userEvent.keyboard("{Escape}{Shift>}A{/Shift}");
  await vi.waitFor(() => expect(draftProject()).toBe(PROJECT_ID));
  await expect.element(composer).toBeVisible();
  await act(() => useFlowStore.getState().toggleOverview());
  const tile = page.getByRole("button", { name: "Open " + preview.title, exact: true });
  await expect.element(tile).toBeVisible();
  await act(() => (tile.element() as HTMLElement).focus());
  await userEvent.keyboard("{Shift>}A{/Shift}");
  await vi.waitFor(() => expect(draftProject()).toBe(other.id));
  await expect.element(composer).toBeVisible();
  await expect.element(page.getByTestId("command-palette")).not.toBeInTheDocument();
});
