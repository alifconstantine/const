export type DiveChimeKind = "done" | "approval" | "error";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioContext();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Plays a subtle, modern WebAudio completion/status chime with zero external audio assets.
 * Returns total playback duration in milliseconds so Echo Guard can mute mic VAD cleanly.
 */
export function playDiveChime(kind: DiveChimeKind): number {
  const ctx = getAudioContext();
  if (!ctx) return 0;

  const now = ctx.currentTime;
  const tones: { freq: number; delay: number; dur: number; type: OscillatorType }[] =
    kind === "done"
      ? [
          { freq: 587.33, delay: 0, dur: 0.11, type: "sine" },
          { freq: 880, delay: 0.085, dur: 0.16, type: "sine" },
        ]
      : kind === "approval"
        ? [
            { freq: 523.25, delay: 0, dur: 0.09, type: "triangle" },
            { freq: 659.25, delay: 0.11, dur: 0.12, type: "triangle" },
          ]
        : [
            { freq: 392, delay: 0, dur: 0.11, type: "sine" },
            { freq: 293.66, delay: 0.1, dur: 0.15, type: "sine" },
          ];

  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.setValueAtTime(tone.freq, now + tone.delay);

    gain.gain.setValueAtTime(0.0001, now + tone.delay);
    gain.gain.exponentialRampToValueAtTime(0.09, now + tone.delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.delay + tone.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + tone.delay);
    osc.stop(now + tone.delay + tone.dur + 0.02);
  }

  return 260;
}
