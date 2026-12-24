import type { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { ComposerSpeechControls, ComposerSpeechNotice } from "./ComposerSpeechButton";
import { VoiceInputSetup } from "./VoiceInputSetup";

/** The chat and Flow footers share the same recording, retry and cleanup controls. */
export function ComposerVoiceControls({
  speechInput,
  disabled,
  shortcutLabel,
}: {
  speechInput: ReturnType<typeof useEnvironmentSpeechInput>;
  disabled: boolean;
  shortcutLabel: string | null;
}) {
  const speechDownload = speechInput.state.phase === "idle" ? (speechInput.download ?? null) : null;
  // Another draft's recording dims this mic in place, so the footer keeps its width.
  const showMic = speechInput.available || speechDownload || speechInput.busyElsewhere;
  return (
    <>
      {showMic || speechInput.state.phase === "error" ? (
        <ComposerSpeechNotice
          state={speechInput.state}
          download={speechDownload}
          disabled={
            disabled || (!speechInput.available && speechInput.state.errorAction !== "settings")
          }
          onStart={() => void speechInput.start()}
          onCancel={() => speechInput.cancel()}
          onCancelDownload={() => void speechInput.setup.cancelDownload()}
          onSkipPostProcessing={() => speechInput.skipPostProcessing()}
        />
      ) : null}
      {showMic ? (
        <ComposerSpeechControls
          floatingStatus
          download={speechDownload}
          state={speechInput.state}
          shortcutLabel={shortcutLabel}
          rawAudio={speechInput.rawAudio}
          disabled={disabled || speechInput.busyElsewhere}
          onStart={() => void speechInput.start()}
          onPrewarm={speechInput.prewarm}
          onStop={() => void speechInput.stop()}
          onCancel={() => speechInput.cancel()}
          onSkipPostProcessing={() => speechInput.skipPostProcessing()}
        />
      ) : null}
      <VoiceInputSetup
        environmentId={speechInput.transcriptionEnvironmentId}
        open={speechInput.setup.open}
        step={speechInput.setup.step}
        status={speechInput.status}
        model={speechInput.setup.model}
        language={speechInput.setup.language}
        downloading={speechInput.setup.downloading}
        error={speechInput.setup.error}
        onOpenChange={speechInput.setup.setOpen}
        onRetryCatalog={speechInput.setup.retryCatalog}
        onDownload={() => void speechInput.setup.download()}
        onCancelDownload={() => void speechInput.setup.cancelDownload()}
        onStartRecording={() => void speechInput.setup.startRecording()}
      />
    </>
  );
}
