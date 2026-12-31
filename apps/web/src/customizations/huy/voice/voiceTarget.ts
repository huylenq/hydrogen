import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";

export interface VoiceSource {
  projection: Pick<ThreadStructure, "thread" | "providerThreads" | "runs"> | null;
  selectedProvider: string | undefined;
  activeProviderInstanceId: ProviderInstanceId | null;
  sideChatsOffered: boolean;
  providers: ReadonlyArray<ServerProvider>;
  settings: ServerSettings;
}

// Never substitute another thread for a direct call. A new native id is only
// valid for a dedicated voice child with no previous provider thread.
export function voiceTarget(input: VoiceSource) {
  const { projection, selectedProvider, activeProviderInstanceId } = input;
  if (!projection) return null;
  const { thread, providerThreads } = projection;
  if (selectedProvider !== "codex") {
    if (
      !input.sideChatsOffered ||
      orchestrationV2WorktreePending(thread.worktreePath, projection.runs)
    )
      return null;
    const model = resolveProjectDefaultProviderModelSelection(
      input.providers.filter((p) => p.driver === "codex" && p.installed && p.status !== "error"),
      input.settings,
      thread.projectId,
    );
    return model ? { kind: "side" as const, model } : null;
  }
  const active = providerThreads.find((t) => t.id === thread.activeProviderThreadId);
  const native =
    active?.providerInstanceId === activeProviderInstanceId ? active.nativeThreadRef : null;
  return {
    kind: "direct" as const,
    nativeId: native?.driver === "codex" && native.strength === "strong" ? native.nativeId : null,
    freshSide:
      thread.lineage.voiceSideChat === true &&
      !thread.activeProviderThreadId &&
      !providerThreads.length &&
      thread.modelSelection.instanceId === activeProviderInstanceId,
  };
}
