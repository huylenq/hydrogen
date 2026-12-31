import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";

import * as DateTime from "effect/DateTime";
import { restoreSnapshotBodies } from "./orchestrationV2DedupedBodies.ts";

function isLocalTimelineRow(
  projection: Pick<OrchestrationV2ThreadProjection, "thread">,
  row: OrchestrationV2ProjectedTurnItem,
): boolean {
  return row.visibility === "local" || row.sourceThreadId === projection.thread.id;
}

export function omitLocalVisibleTurnItems(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection | null {
  let omitted = 0;
  for (const row of projection.visibleTurnItems) {
    if (!isLocalTimelineRow(projection, row)) continue;
    // Require object identity so row restoration reproduces the exact entry.
    if (projection.turnItems[omitted] !== row.item) return null;
    omitted += 1;
  }
  if (omitted === 0) return null;
  return { ...projection, turnItems: projection.turnItems.slice(omitted) };
}

/** Restore marked snapshots before reducers or caches see them. */
export function restoreLocalVisibleTurnItems(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection {
  const local = projection.visibleTurnItems
    .filter((row) => isLocalTimelineRow(projection, row))
    .map((row) => row.item);
  if (local.length === 0) return projection;
  return { ...projection, turnItems: [...local, ...projection.turnItems] };
}

/** Undoes both opt-in compactions; bodies carry their own markers, so they need no flag. */
export function boundedSnapshotProjection(snapshot: {
  readonly projection: OrchestrationV2ThreadProjection;
  readonly turnItemsOmitLocalVisible?: true | undefined;
}): OrchestrationV2ThreadProjection {
  const projection = restoreSnapshotBodies(
    snapshot.turnItemsOmitLocalVisible === true
      ? restoreLocalVisibleTurnItems(snapshot.projection)
      : snapshot.projection,
  );
  const rows = projection.visibleTurnItems;
  const ordered = orderLegacyVoice(rows, (row) => row.item);
  return ordered === rows
    ? projection
    : {
        ...projection,
        visibleTurnItems: ordered.map((row, i) => ({ ...row, position: rows[i]!.position })),
      };
}

// Early Live Voice builds allocated transcripts in the pre-run import range. Reinsert
// just those rows by time on read, preserving stored cursors and all other relative order.
export function orderLegacyVoice<T>(
  rows: readonly T[],
  itemOf: (row: T) => OrchestrationV2TurnItem,
): readonly T[] {
  const legacy = (row: T) => {
    const item = itemOf(row);
    return (
      item.ordinal < 1_000_000 && item.runId === null && item.id.startsWith("live-voice:turn-item:")
    );
  };
  if (!rows.some(legacy)) return rows;
  const pending = rows.filter(legacy);
  const ordered: T[] = [];
  const time = (row: T) => DateTime.toEpochMillis(itemOf(row).startedAt ?? itemOf(row).updatedAt);
  let index = 0;
  for (const row of rows) {
    if (legacy(row)) continue;
    while (index < pending.length && time(pending[index]!) < time(row))
      ordered.push(pending[index++]!);
    ordered.push(row);
  }
  return ordered.concat(pending.slice(index));
}
