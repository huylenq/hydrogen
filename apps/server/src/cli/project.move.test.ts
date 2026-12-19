import { FetchHttpClient } from "effect/http";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { Command } from "effect/cli";

import { cli } from "../binCli.ts";
import { deriveServerPaths } from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";

const runCli = (args: ReadonlyArray<string>) =>
  Command.runWith(cli, { version: "0.0.0" })(args).pipe(
    Effect.provide(
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer, FetchHttpClient.layer),
    ),
  );

const readProjects = (baseDir: string) =>
  Effect.gen(function* () {
    const { dbPath } = yield* deriveServerPaths(baseDir, undefined);
    return yield* ProjectStore.ProjectStoreV2.pipe(
      Effect.flatMap((store) => store.listShells()),
      Effect.provide(ProjectStore.layer.pipe(Layer.provide(Sqlite.layerFromPath(dbPath)))),
    );
  });

it.effect("moves a project whose old checkout no longer exists", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped();
    const oldRoot = yield* fs.makeTempDirectoryScoped();
    const newRoot = yield* fs.makeTempDirectoryScoped();
    const otherRoot = yield* fs.makeTempDirectoryScoped();

    yield* runCli(["project", "add", oldRoot, "--base-dir", baseDir]);
    yield* runCli(["project", "add", otherRoot, "--base-dir", baseDir]);
    const moved = (yield* readProjects(baseDir)).find(
      (project) => project.workspaceRoot === oldRoot,
    );
    yield* fs.remove(oldRoot, { recursive: true });

    // The stored path, typed with a trailing slash, still names the project.
    yield* runCli(["project", "move", `${oldRoot}/`, newRoot, "--base-dir", baseDir]);
    const projects = yield* readProjects(baseDir);
    assert.equal(projects.find((project) => project.id === moved?.id)?.workspaceRoot, newRoot);

    // A root another project owns is rejected.
    const exit = yield* Effect.exit(
      runCli(["project", "move", newRoot, otherRoot, "--base-dir", baseDir]),
    );
    if (exit._tag !== "Failure")
      return assert.fail("Moving onto another project's root succeeded.");
    assert.include(Cause.pretty(exit.cause), "already belongs to project");
    assert.equal(
      (yield* readProjects(baseDir)).find((project) => project.id === moved?.id)?.workspaceRoot,
      newRoot,
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
