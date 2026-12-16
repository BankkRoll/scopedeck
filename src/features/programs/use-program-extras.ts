/**
 * Hooks for the program page's on-demand resources. Each one is cached locally and refetched
 * at most once per freshness window for the program being viewed, and only while a component
 * that needs it is mounted, so browsing never fans out across programs.
 */
import {
  programBountyTableCached,
  programBountyTableSync,
  programCustomFieldsCached,
  programCustomFieldsSync,
  programPolicyVersionsCached,
  programPolicyVersionsSync,
  programUpdatesCached,
  programUpdatesSync,
} from "@/ipc/program-extras";
import { queryKeys } from "@/query/keys";
import { useCachedResource } from "@/query/use-cached-resource";

const HOUR = 60 * 60_000;

/** Bounty tables and policies change a few times a year. */
export const SLOW_RESOURCE_FRESH_FOR = 6 * HOUR;
/** Program updates are announcements worth seeing the same day. */
export const UPDATES_FRESH_FOR = HOUR;

/**
 * The program's bounty table (`data` is `null` when it has none).
 *
 * @param enabled - Pass `false` to skip loading, for example for programs without bounties.
 */
export function useBountyTable(handle: string, enabled = true) {
  return useCachedResource({
    cacheKey: queryKeys.programBountyTable.cached(handle),
    syncKey: queryKeys.programBountyTable.sync(handle),
    readCache: () => programBountyTableCached(handle),
    sync: () => programBountyTableSync(handle),
    enabled: enabled && handle !== "",
    freshFor: SLOW_RESOURCE_FRESH_FOR,
  });
}

/** The program's latest updates, newest first. */
export function useProgramUpdates(handle: string) {
  return useCachedResource({
    cacheKey: queryKeys.programUpdates.cached(handle),
    syncKey: queryKeys.programUpdates.sync(handle),
    readCache: () => programUpdatesCached(handle),
    sync: () => programUpdatesSync(handle),
    enabled: handle !== "",
    freshFor: UPDATES_FRESH_FOR,
  });
}

/** The program's latest policy versions, newest first. */
export function usePolicyVersions(handle: string) {
  return useCachedResource({
    cacheKey: queryKeys.programPolicyVersions.cached(handle),
    syncKey: queryKeys.programPolicyVersions.sync(handle),
    readCache: () => programPolicyVersionsCached(handle),
    sync: () => programPolicyVersionsSync(handle),
    enabled: handle !== "",
    freshFor: SLOW_RESOURCE_FRESH_FOR,
  });
}

/**
 * The program's custom report fields.
 *
 * @param enabled - Only programs that require custom fields are worth a request.
 */
export function useCustomFields(handle: string, enabled: boolean) {
  return useCachedResource({
    cacheKey: queryKeys.programCustomFields.cached(handle),
    syncKey: queryKeys.programCustomFields.sync(handle),
    readCache: () => programCustomFieldsCached(handle),
    sync: () => programCustomFieldsSync(handle),
    enabled: enabled && handle !== "",
    freshFor: SLOW_RESOURCE_FRESH_FOR,
  });
}
