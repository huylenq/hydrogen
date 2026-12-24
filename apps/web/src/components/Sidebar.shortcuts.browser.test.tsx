import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useSessionImportanceStore } from "~/customizations/huy/sessionImportance";
import { useFlowStore } from "~/flowStore";
import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId } from "@t3tools/contracts";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { useComposerDraftStore } from "~/composerDraftStore";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+shift+]", command: "thread.next", when: "!previewFocus && !previewOpen" },
    { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
    { key: "ctrl+e", command: "thread.next", when: "!terminalFocus" },
    { key: "ctrl+q", command: "thread.previous", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});

it("keeps custom thread shortcuts working after the composer takes focus", async () => {
  using cleanup = new DisposableStack();
  const initialFlow = useFlowStore.getState();
  const initialImportance = useSessionImportanceStore.getState();
  cleanup.defer(() => useFlowStore.setState(initialFlow, true));
  cleanup.defer(() => useSessionImportanceStore.setState(initialImportance, true));
  const first = threadWithHistory("thread-a", 1);
  const second = threadWithHistory("thread-b", 1);
  const third = threadWithHistory("thread-c", 1);
  const threads = [first, second, third];
  using _environment = installFakeEnvironment(threads);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path(first.id)] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const composer = page.getByTestId("composer-editor");
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(second.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(third.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}q{/Control}");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(second.id)));

  const input = document.createElement("input");
  document.body.append(input);
  using _input = { [Symbol.dispose]: () => input.remove() };
  for (const attribute of ["data-keybinding-capture", "data-terminal-owner"]) {
    input.setAttribute(attribute, attribute === "data-terminal-owner" ? "drawer" : "");
    input.focus();
    await userEvent.keyboard("{Control>}e{/Control}");
    expect(router.history.location.pathname).toBe(path(second.id));
    input.removeAttribute(attribute);
  }

  // A focused widget that claims a thread jump (the SSH host suggestions) keeps it.
  input.addEventListener("keydown", (event) => event.stopPropagation());
  input.focus();
  await userEvent.keyboard("{Meta>}1{/Meta}");
  expect(router.history.location.pathname).toBe(path(second.id));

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
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    modalKeyboardEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${open.id}`] }),
  );
  await router.load();
  // AppRoot brings its own router.
  await using _app = await render(<AppRoot router={router} />, { router: false });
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
