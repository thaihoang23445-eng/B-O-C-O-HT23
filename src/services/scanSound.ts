export type ScanSoundKind = 'success' | 'error';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio on iOS Safari / Android Chrome during a direct user gesture
 * (e.g. tapping "Quét mã QR", tapping the viewfinder, or submitting a barcode)
 * so subsequent async camera-frame detections play at full volume immediately.
 */
export function unlockScanAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const silentBuffer = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silentBuffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // Ignore unlock errors on restricted environments
  }
}

function createMasterBus(ctx: AudioContext): GainNode {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-6, ctx.currentTime);
  compressor.knee.setValueAtTime(6, ctx.currentTime);
  compressor.ratio.setValueAtTime(12, ctx.currentTime);
  compressor.attack.setValueAtTime(0.002, ctx.currentTime);
  compressor.release.setValueAtTime(0.08, ctx.currentTime);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.98, ctx.currentTime);

  masterGain.connect(compressor);
  compressor.connect(ctx.destination);
  return masterGain;
}

function scheduleSuccessBeep(ctx: AudioContext): void {
  const now = ctx.currentTime;
  const master = createMasterBus(ctx);

  // Classic loud high-pitched barcode scanner "TÍT!" (~2400 Hz)
  const oscMain = ctx.createOscillator();
  const oscBody = ctx.createOscillator();
  const env = ctx.createGain();

  oscMain.type = 'square';
  oscMain.frequency.setValueAtTime(2420, now);

  oscBody.type = 'triangle';
  oscBody.frequency.setValueAtTime(2420, now);

  const mainGain = ctx.createGain();
  mainGain.gain.setValueAtTime(0.65, now);

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.55, now);

  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(1.0, now + 0.006);
  env.gain.setValueAtTime(1.0, now + 0.135);
  env.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

  oscMain.connect(mainGain);
  oscBody.connect(bodyGain);
  mainGain.connect(env);
  bodyGain.connect(env);
  env.connect(master);

  oscMain.start(now);
  oscBody.start(now);
  oscMain.stop(now + 0.18);
  oscBody.stop(now + 0.18);
}

function scheduleErrorBuzzer(ctx: AudioContext): void {
  const now = ctx.currentTime;
  const master = createMasterBus(ctx);

  // Filter keeps loud mid-range buzzer harmonics punchy on phone speakers
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2200, now);
  filter.connect(master);

  // Two distinct loud buzzer pulses: "TÈ - TÈ!"
  const pulses: Array<{ start: number; duration: number; baseFreq: number; endFreq: number }> = [
    { start: 0, duration: 0.19, baseFreq: 195, endFreq: 185 },
    { start: 0.26, duration: 0.28, baseFreq: 185, endFreq: 162 },
  ];

  for (const pulse of pulses) {
    const t0 = now + pulse.start;
    const t1 = t0 + pulse.duration;

    const oscLowA = ctx.createOscillator();
    const oscLowB = ctx.createOscillator();
    const oscMid = ctx.createOscillator();

    // Detuned sawtooth pair + octave square creates unmistakable loud "tè tè" buzz on mobile speakers
    oscLowA.type = 'sawtooth';
    oscLowA.frequency.setValueAtTime(pulse.baseFreq, t0);
    oscLowA.frequency.linearRampToValueAtTime(pulse.endFreq, t1);

    oscLowB.type = 'sawtooth';
    oscLowB.frequency.setValueAtTime(pulse.baseFreq * 1.035, t0);
    oscLowB.frequency.linearRampToValueAtTime(pulse.endFreq * 1.035, t1);

    oscMid.type = 'square';
    oscMid.frequency.setValueAtTime(pulse.baseFreq * 2, t0);
    oscMid.frequency.linearRampToValueAtTime(pulse.endFreq * 2, t1);

    const gLowA = ctx.createGain();
    gLowA.gain.setValueAtTime(0.55, t0);
    const gLowB = ctx.createGain();
    gLowB.gain.setValueAtTime(0.55, t0);
    const gMid = ctx.createGain();
    gMid.gain.setValueAtTime(0.45, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t0);
    env.gain.linearRampToValueAtTime(1.0, t0 + 0.008);
    env.gain.setValueAtTime(1.0, Math.max(t0 + 0.01, t1 - 0.025));
    env.gain.exponentialRampToValueAtTime(0.001, t1);

    oscLowA.connect(gLowA);
    oscLowB.connect(gLowB);
    oscMid.connect(gMid);
    gLowA.connect(env);
    gLowB.connect(env);
    gMid.connect(env);
    env.connect(filter);

    oscLowA.start(t0);
    oscLowB.start(t0);
    oscMid.start(t0);
    oscLowA.stop(t1 + 0.01);
    oscLowB.stop(t1 + 0.01);
    oscMid.stop(t1 + 0.01);
  }
}

/**
 * Plays a loud scanner sound:
 * - 'success': loud crisp "TÍT!" beep for valid scans
 * - 'error': loud double "TÈ TÈ!" buzzer for duplicate or out-of-list/mismatch scans
 */
export function playScanSound(kind: ScanSoundKind): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const trigger = () => {
      if (kind === 'success') {
        scheduleSuccessBeep(ctx);
      } else {
        scheduleErrorBuzzer(ctx);
      }
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(trigger)
        .catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Ignore audio context autoplay errors
  }
}
