import { SIDE_VOICE_CONTEXT_TOKENS } from "@t3tools/contracts/rpc";
import { useGT } from "gt-react";
import { PhoneIcon, PhoneOffIcon, PhoneOutgoingIcon } from "lucide-react";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import type { makeLiveVoiceMeter } from "~/speech/liveVoiceMeter";
import type { useLiveVoiceState } from "~/speech/liveVoiceState";
import { VoiceLevelLine } from "~/components/chat/VoiceLevelLine";
import { VOICE_LEVEL_PILL_SURFACE, VOICE_LEVEL_PILL_METER } from "~/components/chat/VoiceInputPill";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";

export function useVoiceCallControls({
  phase,
  enabled,
  disabled,
  needsFirst,
  sideCall,
  shortcut,
  meter,
  toggle,
}: {
  phase: ReturnType<typeof useLiveVoiceState.getState>["phase"];
  enabled: boolean;
  disabled: boolean;
  needsFirst: boolean;
  sideCall: "start" | "resume" | null;
  shortcut: string | null;
  meter: ReturnType<typeof makeLiveVoiceMeter>;
  toggle: () => void;
}) {
  const gt = useGT();
  const vim = useClientSettings((settings) => settings.modalKeyboardEnabled);
  const active = phase !== "idle";
  const reuse = sideCall === "resume";
  const endLabel = gt`End Live Voice`;
  const title =
    phase === "connecting"
      ? gt`Connecting…`
      : phase === "stopping"
        ? gt`Ending voice…`
        : active
          ? endLabel
          : sideCall
            ? reuse
              ? gt`Resume Codex side call`
              : gt`Start a Codex side call`
            : gt`Live Voice`;
  const hint = needsFirst
    ? gt`Available after the first message.`
    : sideCall && !reuse
      ? gt`Start a Codex side call. Share up to about ${{ tokens: SIDE_VOICE_CONTEXT_TOKENS }} tokens of recent context.`
      : active || sideCall
        ? title
        : gt`Live Voice with ChatGPT uses your microphone and recent conversation.`;
  const tooltip = [hint, vim && "v", shortcut].filter(Boolean).join("  ");
  return {
    startButton:
      !active && enabled ? (
        <SharedTooltipTrigger
          label={tooltip}
          render={
            <Button
              data-slot="live-voice-start"
              variant={sideCall && !reuse ? "warning-outline" : "ghost"}
              size="icon-sm"
              aria-label={title}
              disabled={disabled}
              onPointerDown={(event) => event.preventDefault()}
              onClick={toggle}
            />
          }
        >
          {sideCall ? <PhoneOutgoingIcon /> : <PhoneIcon />}
        </SharedTooltipTrigger>
      ) : null,
    pill:
      active && enabled ? (
        <div
          data-live-voice={phase}
          className={cn(
            VOICE_LEVEL_PILL_SURFACE,
            "pointer-events-auto flex h-8 w-50 max-w-full items-center gap-1 rounded-full pr-1 pl-2",
          )}
        >
          <span role="status" className="sr-only">
            {phase === "live" ? gt`Listening` : title}
          </span>
          {phase === "live" ? (
            <VoiceLevelLine
              history={meter.history}
              subscribe={meter.subscribe}
              fadeEdges="symmetric"
              className={cn(VOICE_LEVEL_PILL_METER, "flex-1")}
            />
          ) : (
            <div className="flex flex-1 justify-center">
              <Spinner aria-hidden size="sm" tone="muted" />
            </div>
          )}
          <Button
            data-slot="live-voice-end"
            variant="destructive"
            size="icon-xs-pill"
            className="min-h-6 min-w-6"
            aria-label={endLabel}
            aria-pressed
            disabled={phase === "stopping"}
            title={tooltip}
            onClick={toggle}
          >
            <PhoneOffIcon />
          </Button>
        </div>
      ) : null,
  };
}
