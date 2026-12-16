/**
 * The film's procedural score, synthesised with Web Audio so nothing is downloaded.
 *
 * - A four-chord pad loops under everything; kick, bass, hats and snare join as the film reaches
 *   later scenes, and the last scene drops back to pad and kick.
 * - The AudioContext clock is the film clock: suspending it pauses the film, and scene cuts can be
 *   quantised to the next beat with {@link FilmAudio.nextBeatAt}.
 * - Speakers and the recording tap are separate: muting silences the speakers while an export
 *   still captures the soundtrack, and the clock keeps running.
 */

const TEMPO_BEAT = 0.5;
const STEP = 0.125;
const LOOKAHEAD = 0.12;
const START_DELAY = 0.1;

/** Pad chords, one per bar: Am, F, C, G. */
const CHORDS = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [261.63, 329.63, 392],
  [196, 246.94, 293.66],
] as const;
/** Bass roots for each chord. */
const ROOTS = [55, 43.65, 65.41, 49] as const;

type AudioContextConstructor = typeof AudioContext;

function audioContextClass(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/**
 * Procedural soundtrack bound to one AudioContext. Create it from a user gesture so autoplay
 * policies allow it to start.
 */
export class FilmAudio {
  private readonly context: AudioContext;
  private readonly master: GainNode;
  private readonly speakers: GainNode;
  private readonly noise: AudioBuffer;
  private readonly tap: MediaStreamAudioDestinationNode | null;
  private readonly origin: number;
  private readonly kicks: number[] = [];
  private nextStepAt: number;
  private step = 0;
  private level = 0;
  private finale = false;
  private mutedState: boolean;
  private disposed = false;

  /**
   * Creates the score, or returns `null` when Web Audio is unavailable; the film then runs on a
   * wall clock in silence.
   */
  static create(muted: boolean): FilmAudio | null {
    const Context = audioContextClass();
    if (!Context) return null;
    try {
      return new FilmAudio(new Context(), muted);
    } catch {
      return null;
    }
  }

  private constructor(context: AudioContext, muted: boolean) {
    this.context = context;
    this.mutedState = muted;
    this.master = context.createGain();
    this.master.gain.value = 0.7;
    const compressor = context.createDynamicsCompressor();
    this.speakers = context.createGain();
    this.speakers.gain.value = muted ? 0 : 1;
    this.master.connect(compressor);
    compressor.connect(this.speakers).connect(context.destination);
    let tap: MediaStreamAudioDestinationNode | null;
    try {
      tap = context.createMediaStreamDestination();
      compressor.connect(tap);
    } catch {
      tap = null;
    }
    this.tap = tap;
    this.noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.origin = context.currentTime + START_DELAY;
    this.nextStepAt = this.origin;
  }

  /** Film clock in seconds. Stops while suspended. */
  now(): number {
    return this.context.currentTime;
  }

  get muted(): boolean {
    return this.mutedState;
  }

  /** Mutes the speakers without stopping the clock or the recording tap. */
  setMuted(muted: boolean): void {
    this.mutedState = muted;
    this.speakers.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, 0.05);
  }

  /** The soundtrack as a stream, for recording, or `null` when the browser cannot provide one. */
  get stream(): MediaStream | null {
    return this.tap?.stream ?? null;
  }

  /**
   * Sets the arrangement for scene `index`: later scenes layer in more instruments.
   *
   * @param index - Current scene, or -1 before the film starts.
   * @param last - The last scene strips back to pad and kick.
   */
  setScene(index: number, last: boolean): void {
    this.level = Math.max(0, index);
    this.finale = last;
  }

  /** Schedules notes slightly ahead of the clock. Call every frame. */
  schedule(): void {
    if (this.disposed || this.context.state !== "running") return;
    const horizon = this.context.currentTime + LOOKAHEAD;
    while (this.nextStepAt < horizon) {
      const t = this.nextStepAt;
      const s = this.step % 16;
      const bar = Math.floor(this.step / 16);
      const lvl = this.level;
      const last = this.finale;
      if (s === 0) this.pad(t, CHORDS[bar % 4] ?? CHORDS[0], 2, lvl);
      if (s % 4 === 0 && lvl >= 1) this.kick(t);
      if (s % 4 === 2 && lvl >= 1 && !last)
        this.bass(t, (ROOTS[bar % 4] ?? ROOTS[0]) * (s === 10 ? 2 : 1), lvl);
      if (s % 4 === 2 && lvl >= 2 && !last) this.hit(t, "highpass", 7500, 0.7, 0.22, 0.05);
      if (s % 2 === 1 && lvl >= 5 && !last) this.hit(t, "highpass", 9000, 0.7, 0.07, 0.03);
      if ((s === 4 || s === 12) && lvl >= 3 && !last) this.hit(t, "bandpass", 1800, 0.9, 0.55, 0.17);
      this.nextStepAt += STEP;
      this.step++;
    }
  }

  /** The next beat at least 30 ms after `now`, so a cut lands on the music. */
  nextBeatAt(now: number): number {
    return this.origin + Math.ceil((now - this.origin + 0.03) / TEMPO_BEAT) * TEMPO_BEAT;
  }

  /** Decaying pulse from the latest kick at or before `now`, 0..1, for the particles' beat. */
  pulse(now: number): number {
    for (let k = this.kicks.length - 1; k >= 0; k--) {
      const at = this.kicks[k] ?? 0;
      if (at <= now) {
        if (k > 32) this.kicks.splice(0, k - 8);
        return Math.exp(-(now - at) * 7);
      }
    }
    return 0;
  }

  /** A filtered noise sweep for scene cuts. */
  whoosh(): void {
    if (this.disposed) return;
    const c = this.context;
    const t = c.currentTime;
    const source = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    source.buffer = this.noise;
    filter.type = "bandpass";
    filter.Q.value = 2.5;
    filter.frequency.setValueAtTime(300, t);
    filter.frequency.exponentialRampToValueAtTime(5000, t + 0.55);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.22, t + 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t);
    source.stop(t + 0.75);
  }

  /** Freezes the clock, as pause and a hidden window do. */
  suspend(): void {
    if (!this.disposed && this.context.state === "running") void this.context.suspend();
  }

  resume(): void {
    if (!this.disposed && this.context.state === "suspended") void this.context.resume();
  }

  /** Stops all sound and releases the context. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    void this.context.close().catch(() => undefined);
  }

  private envelope(gain: GainNode, t: number, attack: number, peak: number, decay: number): void {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private kick(t: number): void {
    const c = this.context;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    this.envelope(gain, t, 0.004, 1, 0.38);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.5);
    this.kicks.push(t);
  }

  private hit(
    t: number,
    type: BiquadFilterType,
    frequency: number,
    q: number,
    peak: number,
    decay: number,
  ): void {
    const c = this.context;
    const source = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    source.buffer = this.noise;
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    this.envelope(gain, t, 0.002, peak, decay);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t);
    source.stop(t + decay + 0.05);
  }

  private bass(t: number, frequency: number, lvl: number): void {
    const c = this.context;
    const osc = c.createOscillator();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.value = frequency;
    filter.type = "lowpass";
    filter.frequency.value = 260 + lvl * 80;
    filter.Q.value = 6;
    this.envelope(gain, t, 0.01, 0.28, 0.22);
    osc.connect(filter).connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  private pad(t: number, chord: readonly number[], duration: number, lvl: number): void {
    const c = this.context;
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(500 + lvl * 200, t);
    filter.frequency.linearRampToValueAtTime(900 + lvl * 240, t + duration);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.05, t + 0.9);
    gain.gain.linearRampToValueAtTime(0.0001, t + duration + 0.4);
    filter.connect(gain).connect(this.master);
    for (const frequency of chord) {
      for (const detune of [-7, 7]) {
        const osc = c.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = frequency;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(t);
        osc.stop(t + duration + 0.5);
      }
    }
  }
}
