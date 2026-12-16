/**
 * The `/wrapped` route: a fullscreen overlay that plays the year's film above the app shell.
 *
 * - Enters native fullscreen on open and leaves it on close; a button keeps windowed mode
 *   available.
 * - `?year=` picks the year, `?scene=` the scene Play starts at; the start card always shows first.
 * - Esc, or the close button, returns to wherever the viewer came from.
 */
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/familjen-grotesk/400.css";
import "@fontsource/familjen-grotesk/500.css";
import "@fontsource/familjen-grotesk/600.css";
import "./wrapped.css";

import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { windowSetFullscreen } from "@/ipc/system";
import { Film } from "./film";
import { useWrapped } from "./use-wrapped";

function StatusScreen({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);
  return (
    <div className="wf" role="region" aria-label="Scopedeck Wrapped">
      <div className="wf-corner">
        <button type="button" className="wf-btn wf-btn-icon" aria-label="Close Wrapped" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <p className="wf-status" role="status">
        {message}
      </p>
    </div>
  );
}

/** The Wrapped film route. */
export function WrappedPage() {
  const search = useSearch({ from: "/wrapped" });
  const navigate = useNavigate();
  const router = useRouter();
  const { wrapped, years, loading } = useWrapped(search.year);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenRef = useRef(false);

  // NOTE: The film fills the app window. Native fullscreen is opt-in through the toggle, and is
  // only undone on close when the film itself turned it on.
  useEffect(() => {
    fullscreenRef.current = fullscreen;
  }, [fullscreen]);
  useEffect(
    () => () => {
      if (fullscreenRef.current) void windowSetFullscreen(false).catch(() => undefined);
    },
    [],
  );

  const toggleFullscreen = useCallback(() => {
    const next = !fullscreen;
    windowSetFullscreen(next).then(
      () => {
        setFullscreen(next);
      },
      () => undefined,
    );
  }, [fullscreen]);

  const close = useCallback(() => {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ to: "/programs" });
  }, [router, navigate]);

  const selectYear = useCallback(
    (year: number) => {
      void navigate({ to: "/wrapped", search: { year, scene: search.scene }, replace: true });
    },
    [navigate, search.scene],
  );

  if (!wrapped) {
    return (
      <StatusScreen
        message={
          loading
            ? "Reading your local cache."
            : "Nothing cached yet. Sync your reports, then open Wrapped again."
        }
        onClose={close}
      />
    );
  }

  return (
    <Film
      key={wrapped.year}
      wrapped={wrapped}
      years={years}
      initialScene={search.scene ?? 0}
      fullscreen={fullscreen}
      onToggleFullscreen={toggleFullscreen}
      onSelectYear={selectYear}
      onClose={close}
    />
  );
}
