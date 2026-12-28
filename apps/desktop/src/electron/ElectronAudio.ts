// oxlint-disable effecttsgo/global-timers -- The shared native restart deadline must outlive individual IPC callers.
import * as NodeProcess from "node:process";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { app, type Details, type Event } from "electron";

// WebRTC can receive and play a reply while the system output is silent.
// Ask once after capture has selected the call device. Never change its volume.
export const isOutputSilent = Effect.fn("ElectronAudio.isOutputSilent")(function* () {
  if ((yield* HostProcess.Platform) !== "darwin") return null;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* spawner
    .string(
      ChildProcess.make(
        "/usr/bin/osascript",
        ["-e", "tell (get volume settings) to return (output muted or output volume is 0)"],
        { stdin: "ignore", stderr: "ignore", forceKillAfter: "1 second" },
      ),
    )
    .pipe(
      Effect.timeout("2 seconds"),
      Effect.map((output) => {
        const value = output.trim();
        return value === "true" ? true : value === "false" ? false : null;
      }),
      Effect.orElseSucceed(() => null),
    );
});

class AudioServiceRestartError extends Schema.TaggedError<AudioServiceRestartError>()(
  "AudioServiceRestartError",
  { cause: Schema.Defect() },
) {}

let pendingRestart: Promise<boolean> | undefined;

export const restart = Effect.fn("ElectronAudio.restart")(function* () {
  if ((yield* HostProcess.Platform) !== "linux") return false;
  return yield* Effect.tryPromise({
    try: () => {
      if (pendingRestart) return pendingRestart;
      const audio = app
        .getAppMetrics()
        .find(
          (metric) =>
            metric.type === "Utility" && metric.serviceName === "audio.mojom.AudioService",
        );
      if (!audio) return Promise.resolve(false);
      // A failed PulseAudio context survives new getUserMedia calls; Chromium reconnects when its utility exits.
      pendingRestart = new Promise<boolean>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          app.removeListener("child-process-gone", onGone);
        };
        const onGone = (_event: Event, details: Details) => {
          if (details.type === "Utility" && details.serviceName === audio.serviceName) {
            cleanup();
            resolve(true);
          }
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve(false);
        }, 5_000);
        app.on("child-process-gone", onGone);
        try {
          NodeProcess.kill(audio.pid, "SIGTERM");
        } catch (cause) {
          cleanup();
          reject(cause);
        }
      }).finally(() => {
        pendingRestart = undefined;
      });
      return pendingRestart;
    },
    catch: (cause) => new AudioServiceRestartError({ cause }),
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not restart the audio service", cause).pipe(Effect.as(false)),
    ),
  );
});
