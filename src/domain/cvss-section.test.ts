import { describe, expect, it } from "vitest";
import { extractCvssVector, removeCvssSection, upsertCvssSection } from "./cvss-section";

const VECTOR = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
const OTHER = "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N";

describe("cvss section", () => {
  it("appends a section to a body without one", () => {
    const body = upsertCvssSection("## Summary\n\nText", VECTOR);
    expect(body).toBe(`## Summary\n\nText\n\n## CVSS\n\n\`${VECTOR}\`\n`);
    expect(extractCvssVector(body)).toBe(VECTOR);
  });

  it("replaces an existing section in place", () => {
    const body = `## CVSS\n\n\`${VECTOR}\`\n\n## References\n\n- x`;
    const next = upsertCvssSection(body, OTHER);
    expect(extractCvssVector(next)).toBe(OTHER);
    expect(next).toContain("## References");
    expect(next.match(/## CVSS/g)).toHaveLength(1);
  });

  it("keeps the vector's version and ignores invalid ones", () => {
    const v30 = "CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
    const v40 = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N";
    expect(extractCvssVector(`## CVSS\n\n\`${v30}\``)).toBe(v30);
    expect(extractCvssVector(`## CVSS\n\n\`${v40}/E:A\`\n`)).toBe(v40);
    expect(extractCvssVector("## CVSS\n\n`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`")).toBe(VECTOR);
    expect(extractCvssVector("## CVSS\n\n`nonsense`")).toBeNull();
    expect(extractCvssVector("")).toBeNull();
  });

  it("starts an empty body with the section", () => {
    expect(upsertCvssSection("", VECTOR)).toBe(`## CVSS\n\n\`${VECTOR}\`\n`);
  });

  it("removes the section and nothing else", () => {
    expect(removeCvssSection(upsertCvssSection("## Summary\n\nText", VECTOR))).toBe("## Summary\n\nText\n");
    const middle = `## Summary\n\nText\n\n## CVSS\n\n\`${VECTOR}\`\n\n## References\n\n- x\n`;
    expect(removeCvssSection(middle)).toBe("## Summary\n\nText\n\n## References\n\n- x\n");
    expect(removeCvssSection(`## CVSS\n\n\`${VECTOR}\`\n`)).toBe("");
    expect(removeCvssSection("No section")).toBe("No section");
  });
});
