/**
 * The film's playback state machine. Pure: every transition takes the current state and the film
 * clock's `now` in seconds and returns a new state, so it is driven identically by the live film,
 * the exporter and tests.
 *
 * - Each scene plays {@link SCENE_SECONDS}, then cuts to the next; the last scene holds.
 * - A manual pause and a hold-to-pause are tracked separately, so releasing a hold never resumes a
 *   film the viewer paused on purpose.
 * - Cuts can be queued for a later time, which the film uses to land them on the next beat.
 * - Paused time does not count towards a scene, whichever clock drives it.
 */

/** How long a scene plays before the film cuts to the next one. */
export const SCENE_SECONDS = 8;

/** How long the particles take to morph into a new formation. */
export const MORPH_SECONDS = 2.2;

/** How long the last scene runs in an export before the recording stops. */
export const FINAL_SCENE_SECONDS = 5;

/** Why the film is paused, or `null` while it plays. */
export type PauseReason = "manual" | "hold" | null;

/** A cut waiting for its time, usually the next beat. */
export interface QueuedCut {
  scene: number;
  /** Film clock time the cut happens at. */
  at: number;
}

/** Immutable playback state. Create it with {@link createTimeline}. */
export interface TimelineState {
  /** Number of scenes, at least 1. */
  readonly count: number;
  /** Current scene, or -1 before the film starts. */
  readonly scene: number;
  /** Increments on every cut, including a replay of the same index. */
  readonly cut: number;
  /** Film clock time the current scene started, shifted forward by time spent paused. */
  readonly sceneStartedAt: number;
  readonly pause: PauseReason;
  /** Film clock time the current pause began; meaningless while playing. */
  readonly pausedAt: number;
  readonly queued: QueuedCut | null;
}

/**
 * A timeline that has not started yet.
 *
 * @param count - Scene count; clamped to at least 1.
 */
export function createTimeline(count: number): TimelineState {
  return {
    count: Math.max(1, Math.floor(count)),
    scene: -1,
    cut: 0,
    sceneStartedAt: 0,
    pause: null,
    pausedAt: 0,
    queued: null,
  };
}

/** Clamps `scene` into the timeline's range. */
export function clampScene(state: TimelineState, scene: number): number {
  if (!Number.isFinite(scene)) return 0;
  return Math.min(Math.max(Math.trunc(scene), 0), state.count - 1);
}

/** Whether the film has started. */
export const isStarted = (state: TimelineState): boolean => state.scene >= 0;

/** Whether the current scene is the last one, which holds instead of advancing. */
export const isLastScene = (state: TimelineState): boolean => state.scene === state.count - 1;

/** Whether the film is paused for any reason. */
export const isPaused = (state: TimelineState): boolean => state.pause !== null;

/** Seconds the current scene has played, not counting pauses. 0 before the film starts. */
export function sceneElapsed(state: TimelineState, now: number): number {
  if (!isStarted(state)) return 0;
  const end = state.pause ? state.pausedAt : now;
  return Math.max(0, end - state.sceneStartedAt);
}

/** How far the current scene's progress segment is filled, 0..1. The last scene shows full. */
export function sceneProgress(state: TimelineState, now: number): number {
  if (!isStarted(state)) return 0;
  if (isLastScene(state)) return 1;
  return Math.min(sceneElapsed(state, now) / SCENE_SECONDS, 1);
}

/** Fill of progress segment `index`, 0..1: past scenes full, future scenes empty. */
export function segmentProgress(state: TimelineState, index: number, now: number): number {
  if (index < state.scene) return 1;
  if (index > state.scene) return 0;
  return sceneProgress(state, now);
}

function cutTo(state: TimelineState, scene: number, now: number): TimelineState {
  return {
    ...state,
    scene: clampScene(state, scene),
    cut: state.cut + 1,
    sceneStartedAt: now,
    pause: null,
    queued: null,
  };
}

/**
 * Starts (or restarts) the film at `scene`.
 *
 * @example play(createTimeline(9), audio.now(), 0)
 */
export function play(state: TimelineState, now: number, scene = 0): TimelineState {
  return cutTo(state, scene, now);
}

/**
 * Cuts to `scene`, now or at `at` when given and in the future. Any pause ends, as in the
 * prototype: choosing a scene means wanting to watch it.
 */
export function jump(state: TimelineState, scene: number, now: number, at?: number): TimelineState {
  if (!isStarted(state)) return state;
  const resumed = resume(state, now, state.pause ?? "manual");
  if (at !== undefined && at > now) {
    return { ...resumed, queued: { scene: clampScene(state, scene), at } };
  }
  return cutTo(resumed, scene, now);
}

/** Next scene; on the last scene this replays from the start. */
export function next(state: TimelineState, now: number, at?: number): TimelineState {
  if (!isStarted(state)) return state;
  const from = state.queued?.scene ?? state.scene;
  return jump(state, from === state.count - 1 ? 0 : from + 1, now, at);
}

/** Previous scene; the first scene stays where it is but restarts. */
export function previous(state: TimelineState, now: number, at?: number): TimelineState {
  if (!isStarted(state)) return state;
  const from = state.queued?.scene ?? state.scene;
  return jump(state, Math.max(0, from - 1), now, at);
}

/**
 * Pauses. A manual pause overrides a hold, so a viewer who pauses mid-hold stays paused after
 * letting go; a hold never downgrades a manual pause.
 */
export function pause(state: TimelineState, now: number, reason: "manual" | "hold"): TimelineState {
  if (!isStarted(state)) return state;
  if (state.pause === "manual" || state.pause === reason) return state;
  if (state.pause === "hold") return { ...state, pause: reason };
  return { ...state, pause: reason, pausedAt: now };
}

/**
 * Resumes if the film is paused for `reason`. A manual resume clears any pause; releasing a hold
 * only clears a pause the hold caused.
 */
export function resume(state: TimelineState, now: number, reason: "manual" | "hold"): TimelineState {
  if (state.pause === null) return state;
  if (reason === "hold" && state.pause !== "hold") return state;
  const shift = Math.max(0, now - state.pausedAt);
  return {
    ...state,
    pause: null,
    sceneStartedAt: state.sceneStartedAt + shift,
    queued: state.queued ? { ...state.queued, at: state.queued.at + shift } : null,
  };
}

/** Pause button and Space: toggles a manual pause. */
export function togglePause(state: TimelineState, now: number): TimelineState {
  return state.pause ? resume(state, now, "manual") : pause(state, now, "manual");
}

/**
 * Advances time: applies a due queued cut, or auto-advances a scene that has run its length.
 * Call once per frame.
 */
export function tick(state: TimelineState, now: number): TimelineState {
  if (!isStarted(state) || state.pause) return state;
  if (state.queued) {
    return now >= state.queued.at ? cutTo(state, state.queued.scene, now) : state;
  }
  if (!isLastScene(state) && sceneElapsed(state, now) >= SCENE_SECONDS) {
    return cutTo(state, state.scene + 1, now);
  }
  return state;
}

/**
 * Share of a full export that has played, 0..1, counting {@link FINAL_SCENE_SECONDS} for the
 * last scene.
 */
export function exportProgress(state: TimelineState, now: number): number {
  if (!isStarted(state)) return 0;
  const total = (state.count - 1) * SCENE_SECONDS + FINAL_SCENE_SECONDS;
  const done = state.scene * SCENE_SECONDS + Math.min(sceneElapsed(state, now), SCENE_SECONDS);
  return Math.min(done / total, 1);
}

/** Whether an export has captured the whole film. */
export function exportFinished(state: TimelineState, now: number): boolean {
  return isLastScene(state) && sceneElapsed(state, now) >= FINAL_SCENE_SECONDS;
}
