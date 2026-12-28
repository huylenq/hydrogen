import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { vi } from "vite-plus/test";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { ENVIRONMENT_ID } from "./fakeEnvironment";
import { render } from "./render";

// A hoisted browser fixture resolves relative importOriginal paths from the
// browser URL. Use Vite's resolved module URLs to keep the real module exports.
// AppRoot has no managed auth shell here, even if T3 Connect is configured.
vi.mock(import("~/cloud/publicConfig"), async () => {
  const { default: url } = await import("~/cloud/publicConfig.ts?url");
  const config = await vi.importActual<typeof import("~/cloud/publicConfig")>(url);
  return { ...config, hasCloudPublicConfig: () => false };
});

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async () => {
  const { default: url } =
    await import("../../../packages/client-runtime/src/connection/driver.ts?url");
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    vi.importActual<typeof import("../../../packages/client-runtime/src/connection/driver.ts")>(
      url,
    ),
    import("./fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Space recordings need a deterministic PCM file. Live calls still use the
// browser's WebRTC stack and the input stream supplied by the test.
vi.mock(import("~/speech/browserPcmCapture"), () => ({ createBrowserPcmCapture: vi.fn() }));

export async function loadVoiceApp(
  threadId: string,
  settings: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {},
) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${threadId}`] }),
  );
  await router.load();
  return router;
}

export async function renderVoiceApp(router: ReturnType<typeof getRouter>) {
  // AppRoot supplies the router, including Flow's overview and thread pop-outs.
  return { ...(await render(<AppRoot router={router} />, { router: false })), router };
}
