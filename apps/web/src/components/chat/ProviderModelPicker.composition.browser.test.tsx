import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { OwnerWindowContext } from "../../lib/ownerWindow";
import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { PortalContainerContext } from "../ui/portal-container";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useModalKeyboardStore } from "../../modalKeyboardStore";
import { captureModalReturnFocus } from "../../modalKeyboardDom";

const instanceId = ProviderInstanceId.make("codex");

function Picker({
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
  const onEffort = vi.fn();
  await using screen = await render(<Picker onEffort={onEffort} />);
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

it("locks background scroll on the owning pop-out window instead of the main window", async () => {
  const popout = window.open("about:blank", "", "popup,width=640,height=480");
  if (popout === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popout.close() };

  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popout}>
        <PortalContainerContext value={popout.document.body}>
          <Picker />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popout.document.body,
    ),
  );

  const trigger = popout.document.querySelector<HTMLButtonElement>(
    'button[aria-label="Choose model"]',
  );
  if (trigger === null) throw new Error("expected model picker trigger in pop-out");
  await act(() => trigger.click());
  const pickerContent = await vi.waitFor(() => {
    const node = popout.document.querySelector<HTMLElement>("[data-model-picker-content]");
    expect(node).not.toBeNull();
    return node!;
  });

  const PopoutWheelEvent = (popout as typeof window).WheelEvent;
  const wheel = (target: EventTarget, Wheel: typeof WheelEvent = PopoutWheelEvent) => {
    const event = new Wheel("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(wheel(popout.document.body)).toBe(true);
  expect(popout.document.body.style.overflow).toBe("hidden");
  expect(wheel(pickerContent)).toBe(false);
  expect(wheel(document.body, WheelEvent)).toBe(false);
  expect(document.body.style.overflow).not.toBe("hidden");

  await act(() => trigger.click());
  await vi.waitFor(() =>
    expect(popout.document.querySelector("[data-model-picker-content]")).toBeNull(),
  );
  expect(wheel(popout.document.body)).toBe(false);
  expect(popout.document.body.style.overflow).toBe("");
});
