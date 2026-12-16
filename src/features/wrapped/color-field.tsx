import { useLayoutEffect, useRef } from "react";
import type { CutOrigin } from "./use-film";

/** Props for {@link ColorField}. */
export interface ColorFieldProps {
  color: string;
  /** Changes on every cut, so a cut back to the same colour still wipes. */
  cut: number;
  /** Where the wipe starts; defaults to the formation's side of the screen. */
  origin: CutOrigin | null;
  reducedMotion: boolean;
}

const WIPE = "clip-path 1.05s cubic-bezier(.7,0,.2,1)";

/**
 * The flat scene colour. On a cut, the new colour grows as a circle from `origin` over the old
 * one, then becomes the base once the wipe has covered the screen.
 */
export function ColorField({ color, cut, origin, reducedMotion }: ColorFieldProps) {
  const baseRef = useRef<HTMLDivElement>(null);
  const wipeRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(color);

  // Layout effect: the base must switch to the previous colour before the browser paints the cut.
  useLayoutEffect(() => {
    const base = baseRef.current;
    const wipe = wipeRef.current;
    if (!base || !wipe) return;
    const previous = currentRef.current;
    currentRef.current = color;
    if (reducedMotion) {
      base.style.background = color;
      wipe.style.transition = "none";
      wipe.style.clipPath = "circle(0 at 50% 50%)";
      return;
    }
    const width = window.innerWidth;
    const height = window.innerHeight;
    const x = origin?.x ?? width * 0.62;
    const y = origin?.y ?? height * 0.45;
    base.style.background = previous;
    wipe.style.transition = "none";
    wipe.style.background = color;
    wipe.style.clipPath = `circle(0px at ${x}px ${y}px)`;
    // Force a style flush so the transition starts from the empty circle.
    wipe.getBoundingClientRect();
    wipe.style.transition = WIPE;
    wipe.style.clipPath = `circle(${Math.ceil(Math.hypot(width, height) * 1.02)}px at ${x}px ${y}px)`;
    const settle = () => {
      base.style.background = color;
    };
    wipe.addEventListener("transitionend", settle, { once: true });
    return () => {
      wipe.removeEventListener("transitionend", settle);
    };
  }, [color, cut, origin, reducedMotion]);

  return (
    <>
      <div ref={baseRef} className="wf-field" aria-hidden="true" />
      <div ref={wipeRef} className="wf-wipe" aria-hidden="true" />
    </>
  );
}
