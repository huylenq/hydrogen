import { resolveBulkThreadActions } from "@t3tools/client-runtime/state/thread-selection";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";

it("bulk snooze includes a thread's own question and excludes approval and subagent requests", () => {
  const question = makeThreadShellFixture({
    id: ThreadId.make("question"),
    hasPendingUserInput: true,
  });
  const threads = [
    question,
    makeThreadShellFixture({ id: ThreadId.make("approval"), hasPendingApprovals: true }),
    makeThreadShellFixture({
      id: ThreadId.make("child-question"),
      pendingSubagentRequest: "user_input",
    }),
    makeThreadShellFixture({
      id: ThreadId.make("child-approval"),
      pendingSubagentRequest: "approval",
    }),
  ];
  const supported = new Set([question.environmentId]);
  const plan = resolveBulkThreadActions({
    threads,
    now: "2026-12-11T00:00:00Z",
    settlementEnvironmentIds: supported,
    snoozeEnvironmentIds: supported,
    pinningEnvironmentIds: supported,
    titleRegenerationEnvironmentIds: supported,
    canOperateEnvironment: (id) => supported.has(id),
    isTriageAllowed: (id) => supported.has(id),
  });
  expect(plan.snooze.map((thread) => thread.id)).toEqual([question.id]);
  expect(plan.unsnooze).toEqual([]);
});
