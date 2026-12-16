import { describe, expect, it } from "vitest";
import type { ProgramUpdate } from "@/ipc/program-extras";
import { humanizeEnum, newestUpdateAt, severityMethodLabel, unreadUpdateIds } from "./program-facts";

const update = (id: string, createdAt: string | null): ProgramUpdate => ({
  id,
  title: null,
  message: null,
  createdAt,
});

describe("humanizeEnum", () => {
  it("turns API enums into sentence case", () => {
    expect(humanizeEnum("VULNERABLE_NETWORK_CONNECTION_IN_CLIENT_APPLICATIONS")).toBe(
      "Vulnerable network connection in client applications",
    );
    expect(humanizeEnum("fast-payments")).toBe("Fast payments");
  });
});

describe("severityMethodLabel", () => {
  it("names known methods and humanizes unknown ones", () => {
    expect(severityMethodLabel("cvss_4_0")).toBe("CVSS 4.0");
    expect(severityMethodLabel("cvss_3_1")).toBe("CVSS 3.1");
    expect(severityMethodLabel("cvss_3_0_hackerone")).toBe("CVSS 3.0 (HackerOne)");
    expect(severityMethodLabel("manual")).toBe("Manual");
    expect(severityMethodLabel("OWASP_RISK")).toBe("Owasp risk");
  });
});

describe("unread updates", () => {
  const updates = [
    update("3", "2026-12-10T00:00:00Z"),
    update("2", "2026-11-01T00:00:00Z"),
    update("1", null),
  ];

  it("counts everything as unread before the first visit", () => {
    expect(unreadUpdateIds(updates, null)).toEqual(new Set(["3", "2", "1"]));
  });

  it("counts only updates newer than the last visit", () => {
    expect(unreadUpdateIds(updates, "2026-11-15T00:00:00Z")).toEqual(new Set(["3"]));
    expect(unreadUpdateIds(updates, "2026-12-10T00:00:00Z")).toEqual(new Set());
  });

  it("finds the newest timestamp to remember", () => {
    expect(newestUpdateAt(updates)).toBe("2026-12-10T00:00:00Z");
    expect(newestUpdateAt([update("1", null)])).toBeNull();
  });
});
