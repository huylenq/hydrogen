export type ChangedFilesExpansion = Record<string, Record<string, boolean>>;
export const CHANGED_FILES_EXPANSION_VERSION = 2;

export function readChangedFilesExpansion(
  version: number | undefined,
  value: ChangedFilesExpansion | undefined,
): ChangedFilesExpansion {
  if (version !== CHANGED_FILES_EXPANSION_VERSION || !value || typeof value !== "object") {
    return {};
  }

  const nextState: ChangedFilesExpansion = {};
  for (const [threadId, turns] of Object.entries(value)) {
    if (!threadId || !turns || typeof turns !== "object") {
      continue;
    }

    const nextTurns: Record<string, boolean> = {};
    for (const [turnId, expanded] of Object.entries(turns)) {
      if (turnId && typeof expanded === "boolean") {
        nextTurns[turnId] = expanded;
      }
    }

    if (Object.keys(nextTurns).length > 0) {
      nextState[threadId] = nextTurns;
    }
  }

  return nextState;
}
