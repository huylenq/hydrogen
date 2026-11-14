import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useModalKeyboardStore } from "../../modalKeyboardStore";
import { captureModalReturnFocus } from "../../modalKeyboardDom";

const instanceId = ProviderInstanceId.make("codex");

function Picker({ keybindings = [] }: { keybindings?: ResolvedKeybindingsConfig }) {
  const [model, setModel] = useState("original");
  return (
    <>
      <button onFocus={(event) => captureModalReturnFocus(event.target)}>Conversation</button>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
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

it("keeps composition keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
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
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("uses the branch picker's Normal/search keys for models and restores Normal-mode focus", async () => {
  const previous = getClientSettings();
  const modal = useModalKeyboardStore.getState();
  __setClientSettingsForTests({ ...previous, modalKeyboardEnabled: true });
  useModalKeyboardStore.setState(
    { ...useModalKeyboardStore.getInitialState(), mode: "normal" },
    true,
  );
  using _settings = {
    [Symbol.dispose]() {
      __setClientSettingsForTests(previous);
      useModalKeyboardStore.setState(modal, true);
    },
  };
  await using screen = await render(<Picker />);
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
  await userEvent.keyboard("/Target{Escape}");
  await expect.element(search).toHaveAttribute("readonly");
  await expect.element(search).toHaveValue("Target");
  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await expect.element(screen.getByRole("button", { name: "Conversation" })).toHaveFocus();
  expect(useModalKeyboardStore.getState().mode).toBe("normal");
});

it("keeps composing keys from triggering model jump shortcuts", async () => {
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "enter", command: "modelPicker.jump.1", when: "modelPickerOpen" },
  ]);
  await using screen = await render(<Picker keybindings={keybindings} />);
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
