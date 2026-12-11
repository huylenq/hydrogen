import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import {
  ClientSettingsPatch,
  ClientSettingsSchema,
  ServerSettings,
  ServerSettingsPatch,
} from "./settings.ts";

const decodeServerSettings = Schema.decodeSync(ServerSettings);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeSync(ServerSettingsPatch);
const decodeClientSettings = Schema.decodeSync(ClientSettingsSchema);
const decodeClientSettingsPatch = Schema.decodeUnknownSync(ClientSettingsPatch);

describe("legacy server settings", () => {
  it("ignores the retired Crew preference and preserves disabled browser access", () => {
    const old = { enableAgentBrowserAccess: false, enableAgentCrewAccess: true };
    const settings = decodeServerSettings(old);
    expect(settings.enableAgentBrowserAccess).toBe(false);
    expect(encodeServerSettings(settings)).not.toHaveProperty("enableAgentCrewAccess");
    expect(decodeServerSettingsPatch(old)).toEqual({
      enableAgentBrowserAccess: false,
    });
  });
});

describe("ClientSettings modal keyboard", () => {
  it("is opt-in and accepts a client-local toggle", () => {
    expect(decodeClientSettings({}).modalKeyboardEnabled).toBe(false);
    expect(decodeClientSettingsPatch({ modalKeyboardEnabled: true }).modalKeyboardEnabled).toBe(
      true,
    );
    expect(() => decodeClientSettingsPatch({ modalKeyboardEnabled: "vim" })).toThrow();
  });
});
