import { useEffect, useState, type ReactNode } from "react";
import type { WrappedScene } from "@/domain/wrapped";

/** Delay before new copy replaces the old, so the old words have mostly slid out. */
const SWAP_MS = 280;

/** Each word in its own mask so it can rise into view, staggered 55 ms apart. */
function Words({ text }: { text: string }) {
  return text.split(" ").map((word, index) => (
    <span key={index}>
      {index > 0 ? " " : null}
      <span className="wf-word">
        <span style={{ transitionDelay: `${index * 55}ms` }}>{word}</span>
      </span>
    </span>
  ));
}

interface Displayed {
  scene: WrappedScene;
  cut: number;
  last: boolean;
}

/** Props for {@link SceneCopy}. */
export interface SceneCopyProps {
  scene: WrappedScene;
  /** Changes on every cut; a new value plays the exit and entrance even for the same scene. */
  cut: number;
  last: boolean;
  /** Shown under the headline on the last scene: the stats row and the share actions. */
  footer?: ReactNode;
}

/**
 * The kicker and headline. On a cut the current words slide down behind their masks, the copy
 * swaps, then the new words rise one by one.
 */
export function SceneCopy({ scene, cut, last, footer }: SceneCopyProps) {
  const [displayed, setDisplayed] = useState<Displayed>({ scene, cut, last });
  const [revealed, setRevealed] = useState(-1);

  useEffect(() => {
    if (displayed.cut === cut) return;
    const timer = window.setTimeout(() => {
      setDisplayed({ scene, cut, last });
    }, SWAP_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [scene, cut, last, displayed.cut]);

  useEffect(() => {
    // Two frames, so the hidden state is painted before the transition to visible starts.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        setRevealed(displayed.cut);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [displayed.cut]);

  const show = revealed === displayed.cut && displayed.cut === cut;
  return (
    <div className="wf-copy" data-show={show ? "" : undefined} aria-live="polite">
      <p className="wf-kick">
        <Words text={displayed.scene.kicker} />
      </p>
      <h2 className="wf-head">
        <Words text={displayed.scene.headline} />
      </h2>
      {displayed.last ? footer : null}
    </div>
  );
}
