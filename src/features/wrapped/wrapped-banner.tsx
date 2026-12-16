/**
 * A slim strip at the top of the app from December 1 to January 31, announcing the year's Wrapped
 * once there is enough data for a full film. Dismissal is remembered per year.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { usePersistedState } from "@/lib/persisted-state";
import { shouldShowWrappedBanner, wrappedBannerYear } from "./banner-schedule";
import { useWrapped } from "./use-wrapped";

const BannerPreview = lazy(async () => ({ default: (await import("./banner-preview")).BannerPreview }));

const dismissedSchema = z.array(z.number());

function PreviewPlaceholder() {
  return <div aria-hidden="true" className="h-7 w-[84px] shrink-0 rounded-md bg-[#2337C6]" />;
}

function SeasonBanner({ year }: { year: number }) {
  const navigate = useNavigate();
  const { wrapped } = useWrapped(year);
  const [dismissed, setDismissed] = usePersistedState("wrapped.dismissed", dismissedSchema, []);
  if (!shouldShowWrappedBanner({ year, reports: wrapped?.reports ?? null, dismissed })) return null;

  return (
    <section
      aria-label={`Your ${year} Wrapped`}
      className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface px-4"
    >
      <Suspense fallback={<PreviewPlaceholder />}>
        <BannerPreview year={year} />
      </Suspense>
      <p className="flex min-w-0 flex-1 items-baseline gap-2 truncate">
        <span className="text-[13px] font-medium text-ink">Your {year} Wrapped is ready</span>
        <span className="truncate text-[13px] text-muted">
          A one-minute film of your year, made on this device.
        </span>
      </p>
      <Button variant="primary" size="sm" onClick={() => void navigate({ to: "/wrapped", search: { year } })}>
        Open
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Dismiss"
        onClick={() => {
          setDismissed((current) => (current.includes(year) ? current : [...current, year]));
        }}
      >
        <X />
      </Button>
    </section>
  );
}

/** Props for {@link WrappedBanner}. */
export interface WrappedBannerProps {
  /** Overrides the clock, for tests. */
  now?: Date;
}

/** The seasonal Wrapped announcement; renders nothing out of season or on the film itself. */
export function WrappedBanner({ now }: WrappedBannerProps) {
  const [today] = useState(() => now ?? new Date());
  const onFilm = useRouterState({ select: (state) => state.location.pathname === "/wrapped" });
  const year = wrappedBannerYear(now ?? today);
  if (year === null || onFilm) return null;
  return <SeasonBanner year={year} />;
}
