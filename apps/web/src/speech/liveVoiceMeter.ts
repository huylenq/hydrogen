// Chromium can clock input analysis independently of the system playback device.
// Keep the standard latency hint for browsers whose Web Audio types omit sinkId.
export function createSilentAudioContext() {
  const options = { latencyHint: "interactive", sinkId: { type: "none" } } as const;
  return new AudioContext(options);
}

// Observe the same stream sent to WebRTC. No recording, output node or second capture.
export function makeLiveVoiceMeter() {
  const history = new Float32Array(48);
  const subscribers = new Set<() => void>();
  return {
    history,
    subscribe(listener: () => void) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    connect(stream: MediaStream, failed: () => void) {
      const context = createSilentAudioContext();
      try {
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const timer = window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) sum += sample * sample;
          // Lift normal mic levels into the recorder's scale. Silence stays flat.
          history.copyWithin(0, 1);
          history[history.length - 1] = Math.min(1, Math.sqrt(sum / samples.length) * 3);
          for (const draw of subscribers) draw();
        }, 40);
        void context.resume().catch(failed);
        return () => {
          window.clearInterval(timer);
          source.disconnect();
          analyser.disconnect();
          void context.close();
          history.fill(0);
        };
      } catch (error) {
        void context.close();
        throw error;
      }
    },
  };
}
