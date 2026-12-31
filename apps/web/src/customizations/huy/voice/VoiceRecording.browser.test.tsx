import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { toggleSessionImportance } from "~/customizations/huy/sessionImportance";
import { useFlowStore } from "~/flowStore";
import { createBrowserPcmCapture } from "~/speech/browserPcmCapture";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
} from "../../../../test/fakeEnvironment";
import { act } from "../../../../test/render";
import "~/index.css";

// Install the in-process connection before any app module loads the real driver.
const { loadHydrogenApp, renderHydrogenApp } = await vi.hoisted(
  () => import("../../../../test/recordingApp"),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

const voiceGestures = {
  tap: { start: " ", stop: " ", review: false },
  enter: { start: " ", stop: "{Enter}", review: false },
  hold: { start: "[Space>]", stop: "[/Space]", review: false },
  review: { start: "{Shift>} {/Shift}", stop: " ", review: true },
  reviewEnter: { start: "{Shift>} {/Shift}", stop: "{Enter}", review: true },
  shiftOnStop: { start: " ", stop: "{Shift>} {/Shift}", review: true },
  // A physical chord can report Space before Shift, even with Shift released first.
  lateShift: { start: "[Space>]{Shift>}{/Shift}", stop: "[/Space]", review: true },
};

it.each([
  ["grid", "steer", "tap", "queue"],
  ["grid", "steer", "hold", "queue"],
  ["grid", "steer", "enter", "queue"],
  ["grid", "steer", "review", "queue"],
  ["grid", "steer", "reviewEnter", "queue"],
  ["grid", "steer", "shiftOnStop", "queue"],
  ["grid", "steer", "lateShift", "queue"],
  ["thread", "steer", "review", "steer"],
  ["thread", "steer", "reviewEnter", "steer"],
  ["thread", "steer", "tap", "steer"],
  ["thread", "steer", "enter", "steer"],
  ["thread", "queue", "hold", "queue"],
] as const)(
  "in the %s with %s default, Space (%s) sends once using %s",
  async (surface, followUpBehavior, gesture, action) => {
    await page.viewport(1440, 960);
    const keys = voiceGestures[gesture];
    const grid = surface === "grid";
    const other = threadWithHistory("open", 1);
    const history = threadWithHistory(`voice-${surface}-${followUpBehavior}-${gesture}`, 1);
    const recipient = {
      ...history,
      runs: history.runs.map((run) => ({ ...run, status: "running" as const, completedAt: null })),
    };
    const open = grid ? other : recipient;
    const ref = scopeThreadRef(ENVIRONMENT_ID, recipient.id);
    const provider = {
      ...CODEX_PROVIDER,
      models: CODEX_PROVIDER.models.map((model) => ({ ...model, supportsAudioInput: true })),
    };
    using _environment = installFakeEnvironment([other, recipient], {
      providers: [provider],
      acceptCommands: true,
    });
    using _uploads = acceptAttachmentUploads();
    const capture = vi.mocked(createBrowserPcmCapture);
    const rawAudioKey = "t3code:voice-raw-audio:v1";
    localStorage.setItem(rawAudioKey, "true");
    using _reset = {
      [Symbol.dispose]() {
        useFlowStore.getState().setOpen(false);
        localStorage.removeItem(rawAudioKey);
        capture.mockReset();
      },
    };
    const uri = URL.createObjectURL(new Blob([new Float32Array(16_000)]));
    using _recording = { [Symbol.dispose]: () => URL.revokeObjectURL(uri) };
    capture.mockImplementation(() => ({
      recorder: { uri, prepareToRecordAsync: async () => {}, record() {}, stop: async () => {} },
      transcriber: {
        prepare: async () => {
          throw new Error("Raw audio must skip transcription");
        },
      },
      cancelRecording() {},
      deleteRecording: () => URL.revokeObjectURL(uri),
    }));
    const router = await loadHydrogenApp(open.id, {
      modalKeyboardEnabled: true,
      followUpBehavior,
      // Plain Enter ends a direct recording even if the editor normally needs a modifier.
      sendShortcut: gesture === "enter" ? "mod-enter" : "enter",
    });
    await using app = await renderHydrogenApp(router);
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    if (grid) {
      useComposerDraftStore.getState().setPrompt(ref, "Keep this for later");
      await act(() => useFlowStore.getState().toggleOverview());
      const tile = page.getByRole("button", { name: "Open " + recipient.title, exact: true });
      await expect.element(tile).toBeVisible();
      await act(() => (tile.element() as HTMLElement).focus());
      await expect.element(tile).toHaveFocus();
    } else {
      await userEvent.keyboard("{Escape}");
    }
    const sent = () =>
      dispatchedCommands().filter((command) => command.type === "message.dispatch");
    using clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const tile = grid ? document.activeElement : null;
    const before = tile?.getBoundingClientRect();
    await userEvent.keyboard(keys.start);
    const stop = page.getByRole("button", { name: /Stop voice input/ });
    await expect.element(stop).toBeVisible();
    if (tile && before) {
      expect(tile.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
      expect(stop.element().querySelector("canvas")).not.toBeNull();
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    }
    expect(sent()).toHaveLength(0);
    // The grid can rebuild its rows while the recording is open.
    if (grid)
      await act(() => {
        toggleSessionImportance(scopedThreadKey(ref));
      });
    using _restoreOrder = {
      [Symbol.dispose]: () => {
        if (grid) toggleSessionImportance(scopedThreadKey(ref));
      },
    };
    if (gesture === "hold") {
      // A key held down before recording started must not steal Space's release.
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          repeat: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    clock.mockReturnValue(400);
    await userEvent.keyboard(keys.stop);
    clock.mockRestore();
    if (keys.review) {
      const discard = page.getByRole("button", { name: "Discard recording" });
      await expect.element(discard).toBeVisible();
      if (grid) {
        const review = discard.element().closest('[data-slot="popover-popup"]');
        expect(review).not.toBeNull();
        expect(document.querySelector('[data-slot="dialog-backdrop"]')).toBeNull();
        expect(getComputedStyle(review!).backdropFilter).toBe("none");
      }
      expect(sent()).toHaveLength(0);
      await userEvent.keyboard("{Enter}");
    }
    if (grid) {
      await expect
        .element(
          page.getByRole("button", {
            name: "Open " + recipient.title + " · Important",
            exact: true,
          }),
        )
        .toHaveFocus();
      expect(readComposerDraftPrompt(ref)).toBe("Keep this for later");
    }
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    const messages = sent();
    expect(messages[0]).toMatchObject({
      threadId: recipient.id,
      dispatchMode: { type: action === "queue" ? "queue_after_active" : "start_immediately" },
      text: grid
        ? ATTACHMENT_ONLY_BOOTSTRAP_PROMPT
        : expect.stringMatching(/^\[Voice\]\(t3-context:\/\/v1\/file\//),
      attachments: [{ mimeType: "audio/wav" }],
    });
    if (action === "queue") expect(messages[0]).not.toHaveProperty("deliveryIntent");
    else expect(messages[0]).toHaveProperty("deliveryIntent", "steer");
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${open.id}`);
  },
);

it("keeps modal keyboard and Flow controls in the main window when a thread is detached", async () => {
  const thread = threadWithHistory("vim-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await renderHydrogenApp(
    await loadHydrogenApp(thread.id, { modalKeyboardEnabled: true }),
  );
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  expect(document.documentElement.hasAttribute("data-modal-keyboard")).toBe(true);
  expect(await openThreadPopout(threadRef, () => import("~/components/threadPopoutChat"))).toBe(
    true,
  );
  const popout = threadPopoutWindow(threadRef)!;
  using _close = { [Symbol.dispose]: () => popout.close() };
  try {
    await vi.waitFor(() =>
      expect(popout.document.body.textContent).toContain(`Answer 0 for ${thread.id}.`),
    );
    await act(async () => useFlowStore.getState().setOpen(true));
    expect(popout.document.documentElement.hasAttribute("data-modal-keyboard")).toBe(false);
    expect(popout.document.querySelector("[data-flow]")).toBeNull();
    expect(popout.document.querySelector('[data-testid="composer-editor"]')).not.toBeNull();
    expect(document.documentElement.hasAttribute("data-modal-keyboard")).toBe(true);
  } finally {
    useFlowStore.getState().setOpen(false);
  }
});
