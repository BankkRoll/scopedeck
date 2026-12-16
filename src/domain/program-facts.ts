/**
 * Display helpers for program facts: enum names from the API as readable labels, severity
 * methods, and unread program updates.
 */
import type { ProgramUpdate } from "@/ipc/program-extras";

/**
 * An `UPPER_SNAKE_CASE` API enum as a sentence-case label.
 *
 * @example humanizeEnum("VULNERABLE_NETWORK_CONNECTION_IN_CLIENT_APPLICATIONS")
 * // "Vulnerable network connection in client applications"
 */
export function humanizeEnum(value: string): string {
  const words = value.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const SEVERITY_METHOD_LABELS: Record<string, string> = {
  cvss_4_0: "CVSS 4.0",
  cvss_3_1: "CVSS 3.1",
  cvss_3_0_hackerone: "CVSS 3.0 (HackerOne)",
  cvss_3_0: "CVSS 3.0",
  manual: "Manual",
};

/**
 * A severity calculation method as the program form names it.
 *
 * @example severityMethodLabel("cvss_3_0_hackerone") // "CVSS 3.0 (HackerOne)"
 */
export function severityMethodLabel(method: string): string {
  return SEVERITY_METHOD_LABELS[method.toLowerCase()] ?? humanizeEnum(method);
}

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Updates posted after `lastSeen`. Before the tab has ever been opened (`lastSeen` is `null`),
 * every update counts as unread.
 */
export function unreadUpdateIds(updates: readonly ProgramUpdate[], lastSeen: string | null): Set<string> {
  const seen = time(lastSeen);
  return new Set(
    updates
      .filter((update) => {
        if (seen === null) return true;
        const created = time(update.createdAt);
        return created !== null && created > seen;
      })
      .map((update) => update.id),
  );
}

/** The newest `createdAt` among the updates, to remember as "seen". */
export function newestUpdateAt(updates: readonly ProgramUpdate[]): string | null {
  let newest: string | null = null;
  let newestTime = -Infinity;
  for (const update of updates) {
    const created = time(update.createdAt);
    if (created !== null && created > newestTime) {
      newest = update.createdAt;
      newestTime = created;
    }
  }
  return newest;
}
