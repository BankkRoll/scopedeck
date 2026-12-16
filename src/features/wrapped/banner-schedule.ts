import { MIN_REPORTS_FOR_FILM } from "@/domain/wrapped";

/**
 * The year a Wrapped banner announces on `now`, or `null` outside the season. December shows the
 * year that is ending; January still shows the year that just ended.
 *
 * @example wrappedBannerYear(new Date(2027, 0, 9)) // 2026
 */
export function wrappedBannerYear(now: Date): number | null {
  const month = now.getMonth();
  if (month === 11) return now.getFullYear();
  if (month === 0) return now.getFullYear() - 1;
  return null;
}

/** Input to {@link shouldShowWrappedBanner}. */
export interface BannerInput {
  year: number | null;
  /** Reports filed in `year`, or `null` while the cache is loading. */
  reports: number | null;
  /** Years the viewer dismissed. */
  dismissed: readonly number[];
}

/** Whether the banner shows: in season, enough reports for a full film, and not dismissed. */
export function shouldShowWrappedBanner({ year, reports, dismissed }: BannerInput): boolean {
  if (year === null || reports === null) return false;
  return reports >= MIN_REPORTS_FOR_FILM && !dismissed.includes(year);
}
