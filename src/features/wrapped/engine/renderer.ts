/**
 * The film's particle renderer: one Three.js point cloud that morphs between formations.
 *
 * - Every particle carries its previous (`aFrom`) and next (`aTo`) position; the vertex shader
 *   blends them with a per-particle stagger, so a cut is a single attribute upload.
 * - The formation sits in an anchor (layout) and a pivot (tilt and spin) group. The camera only
 *   drifts for parallax and never orbits, so the copy's free area stays free.
 * - Layout fits each formation into the part of the viewport the copy leaves empty: the right
 *   side when wide, the top half when portrait, tighter when short.
 * - `prefers-reduced-motion` is followed live: no turbulence, spin or drift, and instant morphs.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  MathUtils,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Sphere,
  Vector3,
  WebGLRenderer,
} from "three";
import type { WrappedScene } from "@/domain/wrapped";
import { dotFormation, seededRandom, type Formation } from "./formations";

/** Thrown when the browser cannot create a WebGL context, so the UI can explain instead of failing. */
export class WebGLUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("This film needs WebGL, which this browser has turned off.", { cause });
    this.name = "WebGLUnavailableError";
  }
}

/** The parts of a scene the renderer reads. */
export type SceneLook = Pick<WrappedScene, "palette" | "tilt" | "spin">;

/** Options for {@link FilmRenderer}. */
export interface FilmRendererOptions {
  /** Particle count; every formation passed to {@link FilmRenderer.setScene} must match it. */
  count: number;
  /** Upper bound for the device pixel ratio. Defaults to 2. */
  pixelRatioCap?: number;
  /**
   * `film` leaves room for the copy as the full-screen film does; `center` fits the formation in
   * the middle of the canvas, for small previews.
   */
  layout?: "film" | "center";
  /** Multiplies particle size; small previews use larger points to stay legible. */
  pointScale?: number;
}

/** Per-frame input to {@link FilmRenderer.render}. */
export interface FrameInput {
  /** Wall-clock seconds; drives turbulence, drift and spin even while the film clock is paused. */
  time: number;
  /** Morph progress into the current formation, 0..1. */
  morph: number;
  /** Kick-drum pulse, 0..1. */
  beat: number;
  /** Freezes spin while the film is paused. */
  paused: boolean;
}

/** Options for {@link FilmRenderer.resize}. */
export interface ResizeOptions {
  /** Overrides the device pixel ratio, as an export does to render at exact pixels. */
  pixelRatio?: number;
  /** Exports ignore the short-window layout, which only exists to make room for controls. */
  recording?: boolean;
}

const CAMERA_DISTANCE = 10;
const FOV = 35;
const PORTRAIT_BELOW = 1.05;
const SHORT_BELOW_PX = 520;
const MAX_LAYOUT_SCALE = 1.3;

const VERTEX_SHADER = /* glsl */ `
attribute vec4 aFrom;
attribute vec4 aTo;
attribute float aSeed;
uniform float uMix, uTime, uBeat, uCalm, uPR, uScale, uSize;
varying float vA;
varying float vF;
void main() {
  float t = clamp(uMix * 1.5 - aSeed * .5, 0., 1.);
  t = t < .5 ? 4. * t * t * t : 1. - pow(-2. * t + 2., 3.) / 2.;
  vec3 p = mix(aFrom.xyz, aTo.xyz, t);
  float b = sin(t * 3.14159) * (1. - uCalm);
  p += b * vec3(sin(aSeed * 91. + uTime * 1.7), cos(aSeed * 57. + uTime * 1.3), sin(aSeed * 33. - uTime * 1.1)) * (1.1 + aSeed);
  p += (1. - uCalm) * .025 * vec3(sin(uTime * .8 + aSeed * 60.), cos(uTime * .6 + aSeed * 40.), sin(uTime * .7 + aSeed * 20.));
  p *= 1. + uBeat * .018;
  vA = mix(aFrom.w, aTo.w, t);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (15. + vA * 14.) * uSize * uPR * (1. + uBeat * .35) * (.75 + aSeed * .5) * mix(1., uScale, .55) / -mv.z;
  vF = smoothstep(17., 6., -mv.z);
}`;

const FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uInk, uAc;
varying float vA;
varying float vF;
void main() {
  float d = length(gl_PointCoord - .5);
  if (d > .5) discard;
  float a = smoothstep(.5, .1, d) * mix(.74, .96, vA) * (.35 + .65 * vF);
  gl_FragColor = vec4(mix(uInk, uAc, vA), a);
}`;

const IDLE_LOOK: SceneLook = {
  palette: { background: "#14110F", ink: "#F4EFE6", accent: "#E5401F" },
  tilt: 0,
  spin: 0.1,
};

const reducedMotionQuery = () =>
  typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/**
 * Renders the point cloud into a canvas it owns. Mount {@link FilmRenderer.canvas} wherever the
 * film should appear and call {@link FilmRenderer.dispose} on unmount; a fresh canvas per
 * instance keeps React StrictMode's double mount from reusing a lost WebGL context.
 *
 * @example
 * const film = new FilmRenderer({ count: 42_000 });
 * host.append(film.canvas);
 * film.resize(innerWidth, innerHeight);
 * film.setScene(scene, formation);
 * requestAnimationFrame((ms) => film.render({ time: ms / 1000, morph: 1, beat: 0, paused: false }));
 */
export class FilmRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly count: number;

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly anchor = new Group();
  private readonly pivot = new Group();
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly from: BufferAttribute;
  private readonly to: BufferAttribute;
  private readonly inkTarget = new Color(IDLE_LOOK.palette.ink);
  private readonly accentTarget = new Color(IDLE_LOOK.palette.accent);
  private readonly uniforms: {
    uMix: { value: number };
    uTime: { value: number };
    uBeat: { value: number };
    uCalm: { value: number };
    uPR: { value: number };
    uScale: { value: number };
    uSize: { value: number };
    uInk: { value: Color };
    uAc: { value: Color };
  };
  private readonly layoutMode: "film" | "center";
  private readonly pixelRatioCap: number;
  private readonly motionQuery: MediaQueryList | null;
  private readonly onMotionChange = () => {
    this.calm = this.motionQuery?.matches ?? false;
  };
  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
  };
  private readonly onContextRestored = () => {
    this.contextLost = false;
  };

  private look: SceneLook = IDLE_LOOK;
  private formation: Formation;
  private calm: boolean;
  private contextLost = false;
  private disposed = false;
  private short = false;
  private lastTime: number | null = null;
  private spinAngle = 0;
  private pointer = { x: 0, y: 0 };
  private readonly current = { x: 0, y: 0, s: 1 };
  private readonly wanted = { x: 0, y: 0, s: 1 };

  /** @throws {WebGLUnavailableError} When WebGL cannot be initialised. */
  constructor({ count, pixelRatioCap = 2, layout = "film", pointScale = 1 }: FilmRendererOptions) {
    this.count = count;
    this.layoutMode = layout;
    this.pixelRatioCap = pixelRatioCap;
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    try {
      this.renderer = new WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        alpha: true,
        premultipliedAlpha: false,
        powerPreference: "high-performance",
      });
    } catch (error) {
      throw new WebGLUnavailableError(error);
    }
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.devicePixelRatio());
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);

    this.anchor.add(this.pivot);
    this.scene.add(this.anchor);

    this.formation = dotFormation(count);
    this.from = new BufferAttribute(this.formation.positions.slice(), 4);
    this.to = new BufferAttribute(this.formation.positions.slice(), 4);
    const rnd = seededRandom(1337);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) seeds[i] = rnd();
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
    this.geometry.setAttribute("aFrom", this.from);
    this.geometry.setAttribute("aTo", this.to);
    this.geometry.setAttribute("aSeed", new BufferAttribute(seeds, 1));
    // NOTE: Positions are computed in the shader, so Three cannot derive bounds; a generous fixed
    // sphere keeps frustum culling from ever dropping the cloud.
    this.geometry.boundingSphere = new Sphere(new Vector3(), 60);

    this.uniforms = {
      uMix: { value: 1 },
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uCalm: { value: 0 },
      uPR: { value: this.renderer.getPixelRatio() },
      uScale: { value: 1 },
      uSize: { value: pointScale },
      uInk: { value: new Color(IDLE_LOOK.palette.ink) },
      uAc: { value: new Color(IDLE_LOOK.palette.accent) },
    };
    this.material = new ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
    });
    this.pivot.add(new Points(this.geometry, this.material));

    this.motionQuery = reducedMotionQuery();
    this.calm = this.motionQuery?.matches ?? false;
    this.motionQuery?.addEventListener("change", this.onMotionChange);
  }

  /** Whether the viewer asked for reduced motion; followed live. */
  get reducedMotion(): boolean {
    return this.calm;
  }

  /**
   * Morphs from the previous target formation into `formation` and eases colours, tilt and spin
   * towards `look`. Morph progress comes from {@link FrameInput.morph}.
   */
  setScene(look: SceneLook, formation: Formation): void {
    if (formation.positions.length !== this.count * 4) {
      throw new RangeError(
        `Formation has ${formation.positions.length / 4} particles, expected ${this.count}`,
      );
    }
    this.from.array.set(this.to.array);
    this.from.needsUpdate = true;
    this.to.array.set(formation.positions);
    this.to.needsUpdate = true;
    this.formation = formation;
    this.look = look;
    this.inkTarget.set(look.palette.ink);
    this.accentTarget.set(look.palette.accent);
  }

  /** Pointer position for parallax, each axis -0.5..0.5 from the viewport centre. */
  setPointer(x: number, y: number): void {
    this.pointer = { x, y };
  }

  /** Sizes the drawing buffer in CSS pixels and snaps the layout to the new viewport. */
  resize(width: number, height: number, { pixelRatio, recording = false }: ResizeOptions = {}): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.renderer.setPixelRatio(pixelRatio ?? this.devicePixelRatio());
    this.renderer.setSize(width, height, false);
    this.uniforms.uPR.value = this.renderer.getPixelRatio();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.short = !recording && height < SHORT_BELOW_PX;
    this.computeLayout();
    Object.assign(this.current, this.wanted);
  }

  /** Draws one frame. Cheap to skip: all motion is derived from `time`, not frame count. */
  render({ time, morph, beat, paused }: FrameInput): void {
    if (this.disposed || this.contextLost) return;
    const dt = this.lastTime === null ? 1 / 60 : Math.min(Math.max(time - this.lastTime, 0), 0.05);
    this.lastTime = time;
    const calm = this.calm;
    const look = this.look;
    const u = this.uniforms;

    u.uMix.value = calm ? 1 : Math.min(Math.max(morph, 0), 1);
    u.uBeat.value = calm ? 0 : beat;
    u.uTime.value = time;
    u.uCalm.value = calm ? 1 : 0;

    const colourEase = 1 - Math.pow(0.02, dt);
    const layoutEase = 1 - Math.pow(0.08, dt);
    u.uInk.value.lerp(this.inkTarget, colourEase);
    u.uAc.value.lerp(this.accentTarget, colourEase);

    this.computeLayout();
    this.current.x += (this.wanted.x - this.current.x) * layoutEase;
    this.current.y += (this.wanted.y - this.current.y) * layoutEase;
    this.current.s += (this.wanted.s - this.current.s) * layoutEase;
    this.anchor.position.set(this.current.x, this.current.y, 0);
    this.anchor.scale.setScalar(this.current.s);
    u.uScale.value = this.current.s;

    const spin = look.spin;
    if (!calm && !paused) this.spinAngle += dt * (typeof spin === "number" ? spin : 0);
    let yaw: number;
    if (spin === "sway") {
      yaw = calm ? -0.35 : -0.35 + Math.sin(time * 0.25) * 0.4;
    } else if (spin === 0) {
      // A still scene settles on the nearest whole turn, so text always faces the viewer.
      this.spinAngle +=
        (Math.round(this.spinAngle / (Math.PI * 2)) * Math.PI * 2 - this.spinAngle) * layoutEase;
      yaw = this.spinAngle;
    } else {
      yaw = this.spinAngle;
    }
    this.pivot.rotation.x += (look.tilt - this.pivot.rotation.x) * layoutEase;
    this.pivot.rotation.y += (yaw - this.pivot.rotation.y) * layoutEase;

    this.camera.position.set(
      calm ? 0 : this.pointer.x * 0.8 + Math.sin(time * 0.2) * 0.25,
      calm ? 0 : -this.pointer.y * 0.5 + Math.cos(time * 0.17) * 0.15,
      CAMERA_DISTANCE,
    );
    this.camera.lookAt(0, 0, 0);
    this.renderer.render(this.scene, this.camera);
  }

  /** Releases the GPU resources and the canvas. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.motionQuery?.removeEventListener("change", this.onMotionChange);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  private devicePixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
  }

  private computeLayout(): void {
    const halfH = CAMERA_DISTANCE * Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const halfW = halfH * this.camera.aspect;
    const f = this.formation;
    let fitW: number;
    let fitH: number;
    if (this.layoutMode === "center") {
      this.wanted.x = 0;
      this.wanted.y = 0;
      fitW = halfW * 0.92;
      fitH = halfH * 0.92;
      this.wanted.s = Math.min(fitW / f.halfW, fitH / f.halfH);
      return;
    }
    if (this.camera.aspect >= PORTRAIT_BELOW) {
      this.wanted.x = halfW * 0.34;
      this.wanted.y = halfH * 0.12;
      fitW = halfW * 0.5;
      fitH = halfH * (this.short ? 0.64 : 0.68);
    } else {
      this.wanted.x = 0;
      this.wanted.y = halfH * 0.4;
      fitW = halfW * 0.9;
      fitH = halfH * 0.46;
    }
    this.wanted.s = Math.min(fitW / f.halfW, fitH / f.halfH, MAX_LAYOUT_SCALE);
  }
}
