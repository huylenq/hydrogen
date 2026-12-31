import { fakeTimers } from "../../../test/render";
/* oxlint-disable t3code/require-disposable-render -- These fixtures reset synthetic globals and any mounted root together in teardown to exercise keyboard and focus lifetimes. */
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { requestCustomSnooze } from "../../components/customSnoozeDialogStore";
import { useModalKeyboardStore } from "../../modalKeyboardStore";
import { createThreadSnoozeCommand, resolveThreadSnoozeTarget } from "./threadSnoozeCommand";

vi.mock("../../components/customSnoozeDialogStore", () => ({
  requestCustomSnooze: vi.fn(async () => null),
}));

const ref = scopeThreadRef(EnvironmentId.make("remote"), ThreadId.make("selected"));
const key = scopedThreadKey(ref);
const thread = {
  id: ref.threadId,
  environmentId: ref.environmentId,
  title: "Selected session",
  hasPendingApprovals: false,
  hasPendingUserInput: false,
};

beforeEach(() => {
  timers = fakeTimers();
  vi.setSystemTime(new Date("2026-10-14T03:00:00.000Z"));
  vi.clearAllMocks();
  useModalKeyboardStore.setState(useModalKeyboardStore.getInitialState(), true);
});
afterEach(() => {
  timers?.[Symbol.dispose]();
  timers = undefined;
  document.body.innerHTML = "";
});

it("keeps route-based snoozing outside Flow, but never falls back to a hidden route from a grid root or more control", () => {
  const threads = new Map([[key, thread]]);
  expect(resolveThreadSnoozeTarget(threads, key)?.ref).toEqual(ref);
  document.body.innerHTML =
    '<main data-modal-grid="working-sessions" tabindex="-1"></main><section data-modal-surface="flow"><button>+3 more</button></section>';
  document.querySelector<HTMLElement>("main")!.focus();
  expect(resolveThreadSnoozeTarget(threads, key)).toBeNull();
  document.querySelector<HTMLButtonElement>("button")!.focus();
  expect(resolveThreadSnoozeTarget(threads, key)).toBeNull();
});

it("wakes a Flow snoozed chip absent from the collapsed sidebar without opening a duration dialog", () => {
  const snoozed = {
    ...thread,
    snoozedAt: new Date("2026-10-14T02:59:00.000Z").toISOString(),
    snoozedUntil: new Date("2026-10-14T03:01:00.000Z").toISOString(),
  };
  document.body.innerHTML = `<button data-flow-session-key="${key}">Selected session</button>`;
  document.querySelector("button")!.focus();
  const wake = vi.fn();
  const snooze = vi.fn();
  const run = createThreadSnoozeCommand({
    readTarget: () => resolveThreadSnoozeTarget(new Map(), null, () => snoozed),
    supportsSnooze: () => true,
    snooze,
    unsnooze: wake,
  });
  expect(run("thread.snooze")).toBe(true);
  expect(wake).toHaveBeenCalledExactlyOnceWith(ref);
  expect(requestCustomSnooze).not.toHaveBeenCalled();
  expect(snooze).not.toHaveBeenCalled();
});

it("snoozes the selected thread when its own question is waiting for the user", async () => {
  const choice = { snoozedUntil: "2026-10-14T03:30:00.000Z" };
  vi.mocked(requestCustomSnooze).mockResolvedValueOnce(choice);
  const snooze = vi.fn();
  const wake = vi.fn();
  const run = createThreadSnoozeCommand({
    readTarget: () => ({ thread: { ...thread, hasPendingUserInput: true }, ref }),
    supportsSnooze: () => true,
    snooze,
    unsnooze: wake,
  });
  expect(run("thread.snooze")).toBe(true);
  expect(requestCustomSnooze).toHaveBeenCalledExactlyOnceWith(true);
  await vi.mocked(requestCustomSnooze).mock.results[0]!.value;
  expect(snooze).toHaveBeenCalledExactlyOnceWith(ref, choice);
  expect(wake).not.toHaveBeenCalled();
  expect(useModalKeyboardStore.getState().feedback).toBeNull();
});

it.each([
  { reason: "approval", state: { hasPendingApprovals: true } },
  {
    reason: "approval alongside a user question",
    state: { hasPendingApprovals: true, hasPendingUserInput: true },
  },
  { reason: "subagent approval", state: { pendingSubagentRequest: "approval" } },
  { reason: "subagent question", state: { pendingSubagentRequest: "user_input" } },
  { reason: "queued", state: { latestUserMessageAt: "2026-10-14T03:00:00.000Z" } },
  { reason: "unsupported", state: {} },
] as const)("keeps the $reason snooze restriction for focused sessions", ({ reason, state }) => {
  const snooze = vi.fn();
  const wake = vi.fn();
  const run = createThreadSnoozeCommand({
    readTarget: () => ({ thread: { ...thread, ...state }, ref }),
    supportsSnooze: () => reason !== "unsupported",
    snooze,
    unsnooze: wake,
  });
  expect(run("thread.snooze")).toBe(true);
  expect(requestCustomSnooze).not.toHaveBeenCalled();
  expect(snooze).not.toHaveBeenCalled();
  expect(wake).not.toHaveBeenCalled();
  expect(useModalKeyboardStore.getState().feedback).toBe(
    reason === "unsupported"
      ? "This environment does not support snoozing"
      : "This thread cannot be snoozed in its current state",
  );
});

it("cancelling the snooze dialog leaves the session unchanged", async () => {
  const snooze = vi.fn();
  const run = createThreadSnoozeCommand({
    readTarget: () => ({ thread, ref }),
    supportsSnooze: () => true,
    snooze,
    unsnooze: vi.fn(),
  });
  run("thread.snooze");
  await vi.mocked(requestCustomSnooze).mock.results[0]!.value;
  expect(requestCustomSnooze).toHaveBeenCalledExactlyOnceWith(true);
  expect(snooze).not.toHaveBeenCalled();
});

let timers: ReturnType<typeof fakeTimers> | undefined;
