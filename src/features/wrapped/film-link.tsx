import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import type { SceneKind } from "@/domain/wrapped";
import { useWrapped } from "./use-wrapped";

/** Props for {@link FilmLink}. */
export interface FilmLinkProps {
  /** The scene the film opens on. */
  scene: SceneKind;
  /** Defaults to the newest year with data. */
  year?: number;
}

/**
 * A quiet "See it as a film" link that opens Wrapped on the scene matching the current view.
 * Renders nothing when that year's film has no such scene, such as a year without bounties.
 *
 * @example
 * <FilmLink scene="bounties" />
 */
export function FilmLink({ scene, year }: FilmLinkProps) {
  const { wrapped } = useWrapped(year);
  const index = wrapped?.scenes.findIndex((candidate) => candidate.kind === scene) ?? -1;
  if (!wrapped || index < 0) return null;

  return (
    <Link
      to="/wrapped"
      search={{ year: wrapped.year, scene: index }}
      title={`Play Scopedeck Wrapped ${String(wrapped.year)} from this scene`}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink [&_svg]:size-3.5 [&_svg]:text-faint hover:[&_svg]:text-ink"
    >
      <Sparkles aria-hidden />
      See it as a film
    </Link>
  );
}
