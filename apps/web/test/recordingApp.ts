import { vi } from "vite-plus/test";

// Bind deterministic PCM input only in the Space recording suite.
vi.mock(import("~/speech/browserPcmCapture"), () => ({ createBrowserPcmCapture: vi.fn() }));

// Load the app only after the browser has installed the input binding.
export const { loadHydrogenApp, renderHydrogenApp } = await import("./hydrogenApp");
