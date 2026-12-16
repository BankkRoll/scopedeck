import { normaliseVector } from "./severity-method";

const SECTION = /^## CVSS[ \t]*\n+`([^`\n]+)`[ \t]*\n?/m;

/**
 * The CVSS vector recorded in a report body's `## CVSS` section in canonical form, keeping its
 * version (4.0, 3.1, or 3.0 for HackerOne's CVSS 3.0), or null when the body has none or it does
 * not parse.
 *
 * The Hacker API takes only a severity rating, so the vector travels in the report text. Finding
 * import writes the same section, which keeps both paths compatible.
 *
 * @example extractCvssVector("## CVSS\n\n`CVSS:3.1/AV:N/...`")
 */
export function extractCvssVector(markdown: string): string | null {
  const raw = SECTION.exec(markdown)?.[1];
  if (!raw) return null;
  return normaliseVector(raw);
}

/**
 * Replaces the body's `## CVSS` section with `vector`, or appends one when there is none.
 *
 * @example upsertCvssSection("## Summary\n\nText", "CVSS:3.1/AV:N/...")
 */
export function upsertCvssSection(markdown: string, vector: string): string {
  const section = `## CVSS\n\n\`${vector}\`\n`;
  if (SECTION.test(markdown)) return markdown.replace(SECTION, section);
  const trimmed = markdown.trimEnd();
  return trimmed ? `${trimmed}\n\n${section}` : section;
}

/**
 * Removes the body's `## CVSS` section, leaving the rest of the text untouched. Used when the
 * hacker switches to a manual rating or submits without severity, so the body never carries a
 * vector that contradicts the rating.
 *
 * @example removeCvssSection("## Summary\n\nText\n\n## CVSS\n\n`CVSS:3.1/...`\n") // "## Summary\n\nText\n"
 */
export function removeCvssSection(markdown: string): string {
  if (!SECTION.test(markdown)) return markdown;
  const without = markdown.replace(SECTION, "").replace(/\n{3,}/g, "\n\n");
  const trimmed = without.trimEnd();
  return trimmed ? `${trimmed}\n` : "";
}
