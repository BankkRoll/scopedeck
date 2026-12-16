import { describe, expect, it } from "vitest";
import {
  clampScene,
  createTimeline,
  exportFinished,
  exportProgress,
  FINAL_SCENE_SECONDS,
  isLastScene,
  jump,
  next,
  pause,
  play,
  previous,
  resume,
  SCENE_SECONDS,
  sceneElapsed,
  sceneProgress,
  segmentProgress,
  tick,
  togglePause,
} from "./timeline";

const started = (count = 5, now = 0, scene = 0) => play(createTimeline(count), now, scene);

describe("timeline", () => {
  it("does nothing before play", () => {
    const idle = createTimeline(4);
    expect(idle.scene).toBe(-1);
    expect(next(idle, 1)).toBe(idle);
    expect(pause(idle, 1, "manual")).toBe(idle);
    expect(tick(idle, 100)).toBe(idle);
    expect(sceneProgress(idle, 3)).toBe(0);
  });

  it("starts at a clamped scene", () => {
    expect(started(5, 0, 3).scene).toBe(3);
    expect(started(5, 0, 99).scene).toBe(4);
    expect(started(5, 0, -2).scene).toBe(0);
    expect(clampScene(createTimeline(3), Number.NaN)).toBe(0);
    expect(createTimeline(0).count).toBe(1);
  });

  it("auto-advances every scene length and holds on the last scene", () => {
    let state = started(3, 10);
    state = tick(state, 10 + SCENE_SECONDS - 0.01);
    expect(state.scene).toBe(0);
    state = tick(state, 10 + SCENE_SECONDS);
    expect(state.scene).toBe(1);
    expect(state.sceneStartedAt).toBe(10 + SCENE_SECONDS);
    state = tick(state, 10 + SCENE_SECONDS * 2);
    expect(state.scene).toBe(2);
    expect(isLastScene(state)).toBe(true);
    const held = tick(state, 1000);
    expect(held.scene).toBe(2);
  });

  it("reports per-scene progress for the top bar", () => {
    const state = started(3, 0, 1);
    expect(sceneProgress(state, SCENE_SECONDS / 2)).toBeCloseTo(0.5);
    expect(segmentProgress(state, 0, 1)).toBe(1);
    expect(segmentProgress(state, 2, 1)).toBe(0);
    expect(sceneProgress(state, SCENE_SECONDS * 3)).toBe(1);
    expect(sceneProgress(jump(state, 2, 0), 0)).toBe(1);
  });

  it("steps next and previous; previous at the first scene stays", () => {
    let state = started(4);
    state = next(state, 1);
    expect(state.scene).toBe(1);
    state = previous(state, 2);
    expect(state.scene).toBe(0);
    const cut = state.cut;
    state = previous(state, 3);
    expect(state.scene).toBe(0);
    expect(state.cut).toBe(cut + 1);
  });

  it("replays from the start when next is pressed on the last scene", () => {
    const state = next(started(3, 0, 2), 5);
    expect(state.scene).toBe(0);
    expect(state.sceneStartedAt).toBe(5);
  });

  it("jumps to any scene", () => {
    expect(jump(started(6), 4, 1).scene).toBe(4);
    expect(jump(started(6), 40, 1).scene).toBe(5);
  });

  it("queues a cut for a later time, such as the next beat", () => {
    let state = next(started(4), 1, 1.5);
    expect(state.scene).toBe(0);
    expect(state.queued).toEqual({ scene: 1, at: 1.5 });
    state = next(state, 1.2, 1.5);
    expect(state.queued).toEqual({ scene: 2, at: 1.5 });
    state = tick(state, 1.4);
    expect(state.scene).toBe(0);
    state = tick(state, 1.5);
    expect(state.scene).toBe(2);
    expect(state.queued).toBeNull();
  });

  it("does not auto-advance while a cut is queued", () => {
    const state = jump(started(4), 3, SCENE_SECONDS - 0.1, SCENE_SECONDS + 0.4);
    expect(tick(state, SCENE_SECONDS + 0.1).scene).toBe(0);
    expect(tick(state, SCENE_SECONDS + 0.4).scene).toBe(3);
  });

  it("cuts immediately when the queued time is not in the future", () => {
    expect(next(started(4), 2, 2).scene).toBe(1);
  });

  it("does not count paused time towards a scene", () => {
    let state = started(3);
    state = pause(state, 2, "manual");
    expect(sceneElapsed(state, 50)).toBe(2);
    expect(tick(state, 50).scene).toBe(0);
    state = resume(state, 50, "manual");
    expect(sceneElapsed(state, 51)).toBe(3);
    expect(tick(state, 50 + SCENE_SECONDS - 2).scene).toBe(1);
  });

  it("shifts a queued cut by the time spent paused", () => {
    let state = next(started(3), 1, 1.5);
    state = pause(state, 1.2, "manual");
    state = resume(state, 11.2, "manual");
    expect(state.queued?.at).toBeCloseTo(11.5);
  });

  it("toggles a manual pause", () => {
    let state = togglePause(started(), 1);
    expect(state.pause).toBe("manual");
    state = togglePause(state, 2);
    expect(state.pause).toBeNull();
  });

  it("only resumes on hold release when the hold caused the pause", () => {
    const manual = pause(started(), 1, "manual");
    expect(pause(manual, 2, "hold").pause).toBe("manual");
    expect(resume(manual, 3, "hold").pause).toBe("manual");

    const held = pause(started(), 1, "hold");
    expect(held.pause).toBe("hold");
    expect(resume(held, 2, "hold").pause).toBeNull();

    const upgraded = pause(held, 1.5, "manual");
    expect(upgraded.pause).toBe("manual");
    expect(upgraded.pausedAt).toBe(1);
    expect(resume(upgraded, 2, "hold").pause).toBe("manual");
  });

  it("ends a pause when the viewer navigates", () => {
    const state = next(pause(started(), 1, "manual"), 4);
    expect(state.pause).toBeNull();
    expect(state.scene).toBe(1);
  });

  it("measures export progress and completion", () => {
    let state = started(3);
    const total = 2 * SCENE_SECONDS + FINAL_SCENE_SECONDS;
    expect(exportProgress(state, 4)).toBeCloseTo(4 / total);
    state = jump(state, 2, 0);
    expect(exportFinished(state, FINAL_SCENE_SECONDS - 0.1)).toBe(false);
    expect(exportFinished(state, FINAL_SCENE_SECONDS)).toBe(true);
    expect(exportProgress(state, FINAL_SCENE_SECONDS)).toBe(1);
  });
});
