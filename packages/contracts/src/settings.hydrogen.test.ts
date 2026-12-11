import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import {
  ClientSettingsPatch,
  ClientSettingsSchema,
  ServerSettings,
  ServerSettingsPatch,
} from "./settings.ts";

describe("legacy server settings", () => {
  it("ignores the retired Crew preference and preserves disabled browser access", () => {
    const old = { enableAgentBrowserAccess: false, enableAgentCrewAccess: true };
    const settings = Schema.decodeSync(ServerSettings)(old);
    expect(settings.enableAgentBrowserAccess).toBe(false);
    expect(Schema.encodeSync(ServerSettings)(settings)).not.toHaveProperty("enableAgentCrewAccess");
    expect(Schema.decodeSync(ServerSettingsPatch)(old)).toEqual({
      enableAgentBrowserAccess: false,
    });
  });
});

describe("ClientSettings modal keyboard", () => {
  it("is opt-in and accepts a client-local toggle", () => {
    expect(Schema.decodeSync(ClientSettingsSchema)({}).modalKeyboardEnabled).toBe(false);
    expect(
      Schema.decodeSync(ClientSettingsPatch)({ modalKeyboardEnabled: true }).modalKeyboardEnabled,
    ).toBe(true);
    expect(() =>
      Schema.decodeUnknownSync(ClientSettingsPatch)({ modalKeyboardEnabled: "vim" }),
    ).toThrow();
  });
});
