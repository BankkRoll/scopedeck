import { describe, expect, it } from "vitest";
import { severityFor } from "./cvss";
import { baseScore4, formatVector4, parseVector4 } from "./cvss4";

// Scores from FIRST's reference calculator (github.com/FIRSTdotorg/cvss-v4-calculator, commit
// c5b0d409ae), the implementation behind first.org/cvss/calculator/4.0. Only base metrics are
// set, so threat, environmental and supplemental metrics take their defaults (CVSS-B).
const REFERENCE: readonly [string, number][] = [
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H", 10],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N", 9.3],
  ["CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N", 8.5],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:H/VI:L/VA:N/SC:H/SI:H/SA:H", 8.5],
  ["CVSS:4.0/AV:N/AC:H/AT:N/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N", 8.2],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:L/VA:N/SC:N/SI:N/SA:N", 7.1],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:P/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N", 5.3],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:A/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N", 5.1],
  // Libraries that "fix" the reference's floating-point rounding report 5.0 here.
  ["CVSS:4.0/AV:N/AC:L/AT:P/PR:H/UI:A/VC:L/VI:L/VA:L/SC:H/SI:H/SA:H", 4.9],
  ["CVSS:4.0/AV:L/AC:H/AT:N/PR:H/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N", 1.8],
  ["CVSS:4.0/AV:A/AC:H/AT:P/PR:L/UI:A/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N", 1],
  ["CVSS:4.0/AV:P/AC:H/AT:P/PR:H/UI:A/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N", 1],
  ["CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N", 0],
];

describe("CVSS 4.0", () => {
  it.each(REFERENCE)("scores %s as %d", (vector, expected) => {
    const metrics = parseVector4(vector);
    expect(metrics).not.toBeNull();
    if (metrics) expect(baseScore4(metrics)).toBe(expected);
  });

  it("rates scores on the qualitative scale", () => {
    const ratings = REFERENCE.map(([vector]) => {
      const metrics = parseVector4(vector);
      return metrics ? severityFor(baseScore4(metrics)) : null;
    });
    expect(new Set(ratings)).toEqual(new Set(["critical", "high", "medium", "low", "none"]));
    expect(severityFor(9.3)).toBe("critical");
    expect(severityFor(4.9)).toBe("medium");
  });

  it("round-trips a base vector", () => {
    const vector = REFERENCE[2]?.[0] ?? "";
    const metrics = parseVector4(vector);
    expect(metrics && formatVector4(metrics)).toBe(vector);
  });

  it("keeps only the base metrics of a full vector", () => {
    const full =
      "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:U/CR:L/MAV:A/MSI:S/S:P/U:Amber";
    const metrics = parseVector4(full);
    expect(metrics && formatVector4(metrics)).toBe(
      "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N",
    );
  });

  it("rejects malformed, incomplete and other-version vectors", () => {
    expect(parseVector4("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N")).toBeNull();
    expect(parseVector4("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:R/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N")).toBeNull();
    expect(parseVector4("CVSS:4.0/AV:N/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N")).toBeNull();
    expect(parseVector4("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:Z")).toBeNull();
    expect(parseVector4("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")).toBeNull();
    expect(parseVector4("")).toBeNull();
  });
});
