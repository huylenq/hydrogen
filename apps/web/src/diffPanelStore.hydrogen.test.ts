import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { useDiffPanelStore } from "./diffPanelStore";

it("keeps a custom base across an explicit turn selection", () => {
  const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  const store = useDiffPanelStore.getState();
  store.selectBranchBaseRef(ref, "origin/release");
  store.selectTurn(ref, RunId.make("turn-1"));
  store.selectGitScope(ref, "branch");
  expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toEqual({
    kind: "branch",
    baseRef: "origin/release",
  });
});
