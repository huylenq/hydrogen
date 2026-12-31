import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { type ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import "~/index.css";
import { act, render } from "../../../test/render";
import { BranchPicker, BranchPickerRefItem } from "../../components/BranchPicker";
import { BranchToolbarEnvModeSelector } from "../../components/BranchToolbarEnvModeSelector";
import { BranchToolbar } from "../../components/BranchToolbar";
import { ComboboxTrigger } from "../../components/ui/combobox";
import { ComposerHandleContext } from "../../composerHandleContext";
import type { ChatComposerHandle } from "../../components/chat/ChatComposer";
import { captureModalReturnFocus } from "../../modalKeyboardDom";
import { useModalKeyboardStore } from "../../modalKeyboardStore";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProject: () => ({
    environmentId: EnvironmentId.make("primary"),
    id: ProjectId.make("project"),
    title: "Repo",
    workspaceRoot: "/repo",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }),
  useThreadShellsForProjectRefs: () => [],
}));

vi.mock("../../hooks/useAddProjectTargets", () => ({ useAddProjectTargets: () => [] }));

function settings(enabled: boolean, mode: "normal" | "insert" = "normal") {
  const previous = getClientSettings();
  const modal = useModalKeyboardStore.getState();
  __setClientSettingsForTests({ ...previous, modalKeyboardEnabled: enabled });
  useModalKeyboardStore.setState({ ...useModalKeyboardStore.getInitialState(), mode }, true);
  return {
    [Symbol.dispose]() {
      __setClientSettingsForTests(previous);
      useModalKeyboardStore.setState(modal, true);
    },
  };
}

const refs = ["develop", "jupiter", "main", "work"].map((name) => ({
  name,
  current: name === "main",
  isDefault: name === "main",
  worktreePath: null,
}));

function Branches({ onSelect }: { onSelect: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const items = refs.map((ref) => ref.name);
  return (
    <>
      <button onFocus={(event) => captureModalReturnFocus(event.target)}>Conversation</button>
      <textarea aria-label="Composer" onFocus={(event) => captureModalReturnFocus(event.target)} />
      <BranchPicker
        items={items}
        filteredItems={items.filter((name) => name.includes(query))}
        value="main"
        query={query}
        onQueryChange={setQuery}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        onSelectItem={(name) => {
          onSelect(name);
          setOpen(false);
        }}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadNext={() => {}}
        statusText={null}
        popupProps={{}}
        renderItem={(name, index) => (
          <BranchPickerRefItem
            branch={refs.find((ref) => ref.name === name)!}
            index={index}
            projectCwd="/repo"
            onClick={() => {
              onSelect(name);
              setOpen(false);
            }}
          />
        )}
      >
        <ComboboxTrigger data-composer-shortcut="composer.branch">Choose branch</ComboboxTrigger>
      </BranchPicker>
    </>
  );
}

it("browses refs, searches without eating j/k, and restores Normal-mode focus after one selection", async () => {
  using _settings = settings(true);
  const onSelect = vi.fn();
  await using screen = await render(<Branches onSelect={onSelect} />);
  await screen.getByRole("button", { name: "Conversation" }).click();
  await screen.getByRole("combobox").click();
  const search = page.getByPlaceholder(/Search refs/);
  await expect.element(search).toHaveAttribute("readonly");
  await userEvent.keyboard("k");
  await expect
    .element(page.getByRole("option", { name: "jupiter", exact: true }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("j");
  await expect
    .element(page.getByRole("option", { name: "main current", exact: true }))
    .toHaveAttribute("data-highlighted");
  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = new KeyboardEvent("keydown", {
      key: "j",
      ...nativeEvent,
      bubbles: true,
      cancelable: true,
    });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
  }
  await userEvent.keyboard("i{Control>}j{/Control}");
  await expect
    .element(page.getByRole("option", { name: "work", exact: true }))
    .toHaveAttribute("data-highlighted");
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Control>}k{/Control}{Escape}");
  await userEvent.keyboard("/j");
  await expect.element(search).toHaveValue("j");
  await expect.element(search).not.toHaveAttribute("readonly");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveAttribute("readonly");
  await expect.element(search).toHaveValue("j");
  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("jupiter");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Conversation" })).toHaveFocus();
  expect(useModalKeyboardStore.getState().mode).toBe("normal");

  await screen.getByRole("combobox").click();
  await userEvent.keyboard("iwork{Escape}{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it.each([
  { enabled: false, mode: "normal" as const, fromComposer: false },
  { enabled: true, mode: "insert" as const, fromComposer: false },
  { enabled: true, mode: "normal" as const, fromComposer: true },
])(
  "keeps immediate search with Vim $enabled, mode $mode, and composer origin $fromComposer",
  async ({ enabled, mode, fromComposer }) => {
    using _settings = settings(enabled, mode);
    const onSelect = vi.fn();
    await using screen = await render(<Branches onSelect={onSelect} />);
    if (fromComposer) await screen.getByRole("textbox", { name: "Composer" }).click();
    await screen.getByRole("combobox").click();
    const search = page.getByPlaceholder("Search refs...");
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard("j");
    await expect.element(search).toHaveValue("j");
    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("jupiter");
    if (fromComposer) {
      await expect.element(screen.getByRole("textbox", { name: "Composer" })).toHaveFocus();
      expect(useModalKeyboardStore.getState().mode).toBe("insert");
    }
  },
);

it.each(["select", "combined menu"] as const)(
  "navigates the workspace $0 without selecting until Enter and restores focus",
  async (surface) => {
    using _settings = settings(true);
    const onChange = vi.fn();
    const focusAtEnd = vi.fn();
    await using screen = await render(
      <ComposerHandleContext value={{ current: { focusAtEnd } as unknown as ChatComposerHandle }}>
        <button onFocus={(event) => captureModalReturnFocus(event.target)}>Conversation</button>
        {surface === "select" ? (
          <BranchToolbarEnvModeSelector
            envLocked={false}
            effectiveEnvMode="local"
            activeWorktreePath={null}
            onEnvModeChange={onChange}
          />
        ) : (
          <BranchToolbar
            layout="panel"
            panelSection="workspace"
            environmentId={EnvironmentId.make("primary")}
            projectId={ProjectId.make("project")}
            threadId={ThreadId.make("thread")}
            worktreePath={null}
            isServerThread={false}
            showGitControls
            envMode="local"
            onEnvModeChange={onChange}
            startFromOrigin={false}
            onStartFromOriginChange={() => {}}
            envLocked={false}
          />
        )}
      </ComposerHandleContext>,
    );
    await screen.getByRole("button", { name: "Conversation" }).click();
    await screen
      .getByRole(surface === "select" ? "combobox" : "button", {
        name: surface === "select" ? "Workspace" : /Run context/,
      })
      .click();
    const role = surface === "select" ? "option" : "menuitemradio";
    await expect.element(page.getByRole(role, { name: /Curren.*checkout/ })).toHaveFocus();
    await userEvent.keyboard("j");
    await expect.element(page.getByRole(role, { name: "New worktree" })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard("k");
    await expect.element(page.getByRole(role, { name: /Curren.*checkout/ })).toHaveFocus();
    await userEvent.keyboard("j{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("worktree");
    await expect.element(screen.getByRole("button", { name: "Conversation" })).toHaveFocus();
    expect(focusAtEnd).not.toHaveBeenCalled();
  },
);

const instanceId = ProviderInstanceId.make("codex");

function Models({
  keybindings = [],
  onEffort,
}: {
  keybindings?: ResolvedKeybindingsConfig;
  onEffort?: () => void;
}) {
  const [model, setModel] = useState("original");
  return (
    <>
      <button onFocus={(event) => captureModalReturnFocus(event.target)}>Conversation</button>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
        effortColumn={
          onEffort && (
            <button data-effort-level="High" aria-keyshortcuts="1" onClick={onEffort}>
              High
            </button>
          )
        }
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map([
            [
              instanceId,
              [
                { slug: "original", name: "Original model" },
                { slug: "target", name: "Target model" },
              ],
            ],
          ])
        }
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
      />
    </>
  );
}

it("uses the branch picker's Normal/search keys for models and restores Normal-mode focus", async () => {
  using _settings = settings(true);
  const onEffort = vi.fn();
  await using screen = await render(<Models onEffort={onEffort} />);
  await screen.getByRole("button", { name: "Conversation" }).click();
  await screen.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder(/Search models/);
  await expect.element(search).toHaveAttribute("readonly");
  await userEvent.keyboard("h");
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-model-picker-sidebar]")).not.toBeNull(),
  );
  await userEvent.keyboard("l");
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveAttribute("readonly");
  await userEvent.keyboard("j");
  await expect
    .element(page.getByRole("option", { name: /Target model/ }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("k");
  await expect
    .element(page.getByRole("option", { name: /Original model/ }))
    .toHaveAttribute("data-highlighted");
  await userEvent.keyboard("/2");
  await expect.element(search).toHaveValue("2");
  await userEvent.keyboard("{Backspace}Target{Escape}");
  await expect.element(search).toHaveAttribute("readonly");
  await expect.element(search).toHaveValue("Target");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: "High" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(onEffort).toHaveBeenCalledOnce();
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await expect.element(screen.getByRole("button", { name: "Conversation" })).toHaveFocus();
  expect(useModalKeyboardStore.getState().mode).toBe("normal");

  await screen.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("11");
  await expect.element(search).not.toBeInTheDocument();
  expect(onEffort).toHaveBeenCalledTimes(2);
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("original");
});

it("keeps composing keys from triggering model jump shortcuts", async () => {
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "enter", command: "modelPicker.jump.1", when: "modelPickerOpen" },
  ]);
  await using screen = await render(<Models keybindings={keybindings} />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      ...nativeEvent,
      bubbles: true,
      cancelable: true,
    });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    await expect.element(search).toBeVisible();
    await expect
      .element(screen.getByRole("status", { name: "Selected model" }))
      .toHaveTextContent("original");
  }
});
