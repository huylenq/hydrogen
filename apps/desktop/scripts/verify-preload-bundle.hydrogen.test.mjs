import { assert, it } from "vite-plus/test";

import { verifyPreloadBundle } from "./verify-preload-bundle.mjs";

const validPreload = `
  const electron = require("electron");
  const PICK_FOLDER_CHANNEL = "desktop:pick-folder";
  electron.contextBridge.exposeInMainWorld("__clerk_internal_electron_passkeys", {});
  electron.contextBridge.exposeInMainWorld("desktopBridge", {
    getClientPlatform: () => process.platform,
    getLocalEnvironmentBootstraps: () => [],
    getPathForFile: () => "",
    pickFolder: (options) => electron.ipcRenderer.invoke(PICK_FOLDER_CHANNEL, options),
  });
`;

it("executes DOM-ready work with the preload's renderer globals", () => {
  assert.doesNotThrow(() =>
    verifyPreloadBundle(`
      ${validPreload}
      window.addEventListener("DOMContentLoaded", () => {
        const zoom = electron.webFrame.getZoomFactor();
        if (zoom <= 0) throw new Error("Invalid zoom factor");
        document.documentElement.style.setProperty("--inset", 90 / zoom + "px");
      }, { once: true });
    `),
  );
  assert.throws(
    () =>
      verifyPreloadBundle(`${validPreload}
      window.addEventListener("DOMContentLoaded", () => { throw new Error("ready failed"); });
    `),
    /ready failed/,
  );
});
