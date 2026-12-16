import { describe, expect, it } from "vitest";
import type { SubmissionRequirements } from "@/ipc/programs";
import {
  FALLBACK_METHODS,
  allowedMethods,
  convertVector,
  initialMethod,
  normaliseVector,
  scoreVector,
  vectorMethod,
} from "./severity-method";

const V31 = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
const V30 = "CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
const V40 = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N";

const requirements = (methods: string[]): SubmissionRequirements => ({
  severityCalculationMethods: methods,
  assetRequired: false,
  weaknessRequired: false,
  signalRequirement: null,
});

describe("allowedMethods", () => {
  it("lists the program's methods in HackerOne's order", () => {
    expect(allowedMethods(requirements(["manual", "cvss_3_1", "cvss_4_0"]))).toEqual([
      "cvss_4_0",
      "cvss_3_1",
      "manual",
    ]);
    expect(allowedMethods(requirements(["cvss_4_0", "manual"]))).toEqual(["cvss_4_0", "manual"]);
    expect(allowedMethods(requirements(["manual", "cvss_3_0_hackerone"]))).toEqual([
      "cvss_3_0_hackerone",
      "manual",
    ]);
  });

  it("skips unknown methods and falls back when nothing known is left", () => {
    expect(allowedMethods(requirements(["cvss_5_0", "manual"]))).toEqual(["manual"]);
    expect(allowedMethods(requirements(["cvss_5_0"]))).toEqual(FALLBACK_METHODS);
    expect(allowedMethods(null)).toEqual(["cvss_4_0", "cvss_3_1", "manual"]);
  });
});

describe("vectors", () => {
  it("recognises each version", () => {
    expect(vectorMethod(V40)).toBe("cvss_4_0");
    expect(vectorMethod(V31)).toBe("cvss_3_1");
    expect(vectorMethod(V30)).toBe("cvss_3_0_hackerone");
    expect(vectorMethod("AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")).toBe("cvss_3_1");
    expect(vectorMethod("CVSS:4.0/AV:N")).toBeNull();
  });

  it("normalises without changing the version", () => {
    expect(normaliseVector(`${V30}/E:F`)).toBe(V30);
    expect(normaliseVector(`${V40}/E:A`)).toBe(V40);
  });

  it("carries v3 metrics between 3.0 and 3.1 only", () => {
    expect(convertVector(V31, "cvss_3_0_hackerone")).toBe(V30);
    expect(convertVector(V30, "cvss_3_1")).toBe(V31);
    expect(convertVector(V31, "cvss_4_0")).toBeNull();
    expect(convertVector(V40, "cvss_3_1")).toBeNull();
    expect(convertVector(V40, "cvss_4_0")).toBe(V40);
  });

  it("scores with the method the prefix names", () => {
    expect(scoreVector(V40, null)).toEqual({
      method: "cvss_4_0",
      vector: V40,
      score: 9.3,
      rating: "critical",
    });
    expect(scoreVector(V31, null)?.score).toBe(9.8);
    const asset = { confidentiality: "none", integrity: "none", availability: "low" };
    expect(scoreVector(V31, asset)?.score).toBe(9.8);
    expect(scoreVector(V30, asset)?.rating).not.toBe("critical");
    expect(scoreVector("nonsense", null)).toBeNull();
  });
});

describe("initialMethod", () => {
  const allowed = ["cvss_4_0", "cvss_3_1", "manual"] as const;
  it("follows the vector, then a manual rating, then the first allowed method", () => {
    expect(initialMethod({ vector: V31, rated: true, allowed })).toBe("cvss_3_1");
    expect(initialMethod({ vector: null, rated: true, allowed })).toBe("manual");
    expect(initialMethod({ vector: null, rated: false, allowed })).toBe("cvss_4_0");
    expect(initialMethod({ vector: V30, rated: true, allowed })).toBe("cvss_4_0");
  });
});
