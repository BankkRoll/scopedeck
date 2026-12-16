/**
 * The banner's tiny live preview: the year's digits as a low-count particle cloud. Loaded lazily
 * so Three.js and the film fonts stay out of the main bundle until a banner is due.
 */
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";

import { useCallback, useState } from "react";
import { buildFormation } from "./engine/formations";
import { FilmRenderer } from "./engine/renderer";
import { createTextRasterizer, loadFilmFonts } from "./engine/text-raster";
import { MORPH_SECONDS } from "./engine/timeline";

const PARTICLES = 1500;
const LOOK = {
  palette: { background: "#2337C6", ink: "#F4EFE6", accent: "#FF5A36" },
  tilt: 0,
  spin: 0,
};

/** Props for {@link BannerPreview}. */
export interface BannerPreviewProps {
  year: number;
}

/**
 * Morphs into the year once, then drifts. The loop stops while the preview is off-screen or the
 * window is hidden; with reduced motion it draws one still frame.
 */
export function BannerPreview({ year }: BannerPreviewProps) {
  const [failed, setFailed] = useState(false);

  // A callback ref, so the renderer lives exactly as long as its host element.
  const hostRef = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host) return;
      let renderer: FilmRenderer;
      try {
        renderer = new FilmRenderer({ count: PARTICLES, layout: "center", pointScale: 0.55 });
      } catch {
        setFailed(true);
        return;
      }
      renderer.canvas.className = "absolute inset-0 block size-full";
      host.append(renderer.canvas);

      let frame = 0;
      let visible = true;
      let ready = false;
      let disposed = false;
      let morphStart = 0;

      const draw = (ms: number) => {
        if (!morphStart) morphStart = ms;
        renderer.render({
          time: ms / 1000,
          morph: (ms - morphStart) / 1000 / MORPH_SECONDS,
          beat: 0,
          paused: false,
        });
      };
      const loop = (ms: number) => {
        frame = 0;
        draw(ms);
        schedule();
      };
      const schedule = () => {
        if (frame || !ready) return;
        if (renderer.reducedMotion) {
          draw(performance.now() + MORPH_SECONDS * 1000);
          return;
        }
        if (visible && !document.hidden) frame = requestAnimationFrame(loop);
      };
      const halt = () => {
        cancelAnimationFrame(frame);
        frame = 0;
      };

      void loadFilmFonts().then(() => {
        if (disposed) return;
        renderer.setScene(
          LOOK,
          buildFormation(
            { kind: "text", text: String(year), width: 4.6, italic: true },
            PARTICLES,
            createTextRasterizer(),
          ),
        );
        renderer.resize(host.clientWidth, host.clientHeight);
        ready = true;
        schedule();
      });

      const intersection = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true;
        if (visible) schedule();
        else halt();
      });
      intersection.observe(host);
      const onVisibility = () => {
        if (document.hidden) halt();
        else schedule();
      };
      document.addEventListener("visibilitychange", onVisibility);

      return () => {
        disposed = true;
        halt();
        intersection.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        renderer.dispose();
      };
    },
    [year],
  );

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="relative grid h-7 w-[84px] shrink-0 place-items-center overflow-hidden rounded-md bg-[#2337C6] text-[#F4EFE6]"
    >
      {failed ? (
        <span className="font-['Instrument_Serif'] text-[19px] leading-none italic">{year}</span>
      ) : null}
    </div>
  );
}
