/* oxlint-disable t3code/require-disposable-render -- These fixtures reset synthetic globals and any mounted root together in teardown to exercise keyboard and focus lifetimes. */
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { registerAppCommands, runAppCommand } from "../../appCommands";
import { useChatCommandDispatcher, useChatCommands } from "./useChatCommands";

vi.mock("../../lib/terminalFocus", () => ({ getTerminalFocusOwner: () => null }));

let renderer: ReactTestRenderer | undefined;
const releases: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      constructor(
        _type: string,
        readonly options: { repeat: boolean },
      ) {}
    },
  );
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  renderer = undefined;
  for (const release of releases.splice(0)) release();
  vi.unstubAllGlobals();
});

describe("chat action integration", () => {
  it("uses the current thread after navigation, without changing mounted command priority", async () => {
    const actions: string[] = [];
    const focusReview = vi.fn(() => true);
    function Chat({ thread }: { thread: string }) {
      useChatCommands((command, repeat) => {
        expect(repeat).toBe(false);
        if (command !== "thread.pin") return false;
        actions.push(thread);
        return true;
      }, focusReview);
      return null;
    }
    await act(() => {
      renderer = create(<Chat thread="first" />);
    });
    expect(runAppCommand("thread.pin")).toBe(true);
    const releaseOverlay = registerAppCommands((command) => {
      if (command !== "thread.pin") return false;
      actions.push("overlay");
      return true;
    });
    releases.push(releaseOverlay);
    await act(() => renderer?.update(<Chat thread="second" />));
    expect(runAppCommand("thread.pin")).toBe(true);
    releaseOverlay();
    expect(runAppCommand("thread.pin")).toBe(true);
    expect(actions).toEqual(["first", "overlay", "second"]);
    expect(focusReview).not.toHaveBeenCalled();
    await act(() => renderer?.unmount());
    renderer = undefined;
    expect(runAppCommand("thread.pin")).toBe(false);
  });

  it("dispatches the current chat commands and commit action", async () => {
    const executed: string[] = [];
    function Chat({ thread, active = true }: { thread: string; active?: boolean }) {
      useChatCommandDispatcher({
        commands: {
          "thread.pin": () => {
            executed.push(thread);
            return true;
          },
        },
        composerRef: { current: null },
        branchToolbarRef: { current: null },
        fallback: () => undefined,
        commit: () => {
          executed.push(`commit:${thread}`);
          return true;
        },
        focusReview: () => {
          executed.push("review:" + thread);
          return true;
        },
        active,
      });
      return null;
    }
    await act(() => {
      renderer = create(<Chat thread="first" />);
    });
    expect(runAppCommand("thread.pin")).toBe(true);
    await act(() => renderer?.update(<Chat thread="second" />));
    expect(runAppCommand("thread.pin")).toBe(true);
    await act(() => renderer?.update(<Chat thread="second" active={false} />));
    expect(runAppCommand("thread.pin")).toBe(false);
    expect(runAppCommand("review.focus")).toBe(false);
    expect(runAppCommand("git.commit")).toBe(false);
    await act(() => renderer?.update(<Chat thread="second" />));
    expect(runAppCommand("git.commit")).toBe(true);
    expect(executed).toEqual(["first", "second", "commit:second"]);
  });
});
