import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { authStatus } from "@/ipc/auth";
import { earningsCached, earningsSync } from "@/ipc/payments";
import { profileCached, profileSync } from "@/ipc/profile";
import { reportsCached, reportsSync } from "@/ipc/reports";
import { buildWrapped, wrappedYears, type Wrapped } from "@/domain/wrapped";
import { queryKeys } from "@/query/keys";
import { useCachedResource } from "@/query/use-cached-resource";

/** The viewer's IANA zone; Wrapped buckets every date in it. */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export interface WrappedData {
  /** `null` until the reports cache has been read. */
  wrapped: Wrapped | null;
  /** Years with any data, newest first. */
  years: number[];
  /** The year shown: the requested one, else the newest with data, else the current year. */
  year: number;
  loading: boolean;
}

/**
 * Builds Wrapped from the local cache, revalidating in the background like every other screen.
 * Nothing here reaches the network beyond the normal `*_sync` commands.
 *
 * @param requestedYear - A year from the route, or undefined for the default.
 */
export function useWrapped(requestedYear?: number): WrappedData {
  const reports = useCachedResource({
    cacheKey: queryKeys.reports.cached,
    syncKey: queryKeys.reports.sync,
    readCache: reportsCached,
    sync: reportsSync,
  });
  const earnings = useCachedResource({
    cacheKey: queryKeys.earnings.cached,
    syncKey: queryKeys.earnings.sync,
    readCache: earningsCached,
    sync: earningsSync,
  });
  const profile = useCachedResource({
    cacheKey: queryKeys.profile.cached,
    syncKey: queryKeys.profile.sync,
    readCache: profileCached,
    sync: profileSync,
  });
  const auth = useQuery({ queryKey: queryKeys.auth, queryFn: authStatus, staleTime: Infinity });

  const timeZone = useMemo(() => localTimeZone(), []);
  const years = useMemo(
    () => wrappedYears(reports.data ?? [], earnings.data?.earnings ?? [], timeZone),
    [reports.data, earnings.data, timeZone],
  );
  const year = requestedYear ?? years[0] ?? new Date().getFullYear();

  const wrapped = useMemo(() => {
    if (!reports.data) return null;
    return buildWrapped({
      reports: reports.data,
      earnings: earnings.data?.earnings ?? [],
      profile: profile.data ?? null,
      handle: auth.data?.username ?? null,
      year,
      timeZone,
    });
  }, [reports.data, earnings.data, profile.data, auth.data, year, timeZone]);

  return { wrapped, years, year, loading: reports.loadingCache };
}
