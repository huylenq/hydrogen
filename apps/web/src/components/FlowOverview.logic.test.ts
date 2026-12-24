import { describe, expect, it } from "vite-plus/test";

import { shouldControlFlowRoute } from "./Flow.logic";

describe("shouldControlFlowRoute", () => {
  it("leaves a new-session draft visible while Flow mode is open", () => {
    const draft = { open: true, bootstrapped: true, chatRoute: true, draftRoute: true };
    expect(shouldControlFlowRoute({ ...draft, overviewOpen: false })).toBe(false);
    expect(shouldControlFlowRoute({ ...draft, overviewOpen: true })).toBe(true);
  });

  it("continues controlling ordinary thread routes in Flow mode", () => {
    expect(
      shouldControlFlowRoute({
        open: true,
        bootstrapped: true,
        chatRoute: true,
        draftRoute: false,
        overviewOpen: false,
      }),
    ).toBe(true);
  });
});
