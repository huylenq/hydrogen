import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { setWindowButtonVisibility } from "./window.ts";

vi.mock("electron", () => ({ webContents: {}, BrowserWindow: {} }));

describe("setWindowButtonVisibility", () => {
  it.effect("hides and restores the macOS window buttons", () => {
    const setVisible = vi.fn();
    const window = {
      isDestroyed: () => false,
      setWindowButtonVisibility: setVisible,
    } as unknown as Electron.BrowserWindow;
    return Effect.gen(function* () {
      yield* setWindowButtonVisibility.handler(false);
      yield* setWindowButtonVisibility.handler(true);
      assert.deepEqual(setVisible.mock.calls, [[false], [true]]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "darwin"),
          Layer.mock(ElectronWindow.ElectronWindow)({
            currentMainOrFirst: Effect.succeedSome(window),
          }),
        ),
      ),
    );
  });

  it.effect("does nothing on other platforms", () =>
    setWindowButtonVisibility.handler(false).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "win32"),
          Layer.mock(ElectronWindow.ElectronWindow)({
            currentMainOrFirst: Effect.die("Must not access a window outside macOS"),
          }),
        ),
      ),
    ),
  );

  it.effect("tolerates a closed window", () =>
    setWindowButtonVisibility.handler(false).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "darwin"),
          Layer.mock(ElectronWindow.ElectronWindow)({
            currentMainOrFirst: Effect.succeedNone,
          }),
        ),
      ),
    ),
  );
});
