import { describe, expect, it } from "vitest";
import { diffLines, diffStats, foldUnchanged, type DiffLine } from "./line-diff";

const same = (text: string): DiffLine => ({ kind: "same", text });
const added = (text: string): DiffLine => ({ kind: "added", text });
const removed = (text: string): DiffLine => ({ kind: "removed", text });

function apply(lines: DiffLine[], side: "before" | "after"): string {
  const skip = side === "before" ? "added" : "removed";
  return lines
    .filter((line) => line.kind !== skip)
    .map((line) => line.text)
    .join("\n");
}

describe("diffLines", () => {
  it("reports no changes for identical text", () => {
    expect(diffLines("a\nb", "a\nb")).toEqual([same("a"), same("b")]);
  });

  it("finds a replaced line between shared context", () => {
    expect(diffLines("a\nb\nc", "a\nB\nc")).toEqual([same("a"), removed("b"), added("B"), same("c")]);
  });

  it("handles pure insertions and deletions", () => {
    expect(diffLines("a\nc", "a\nb\nc")).toEqual([same("a"), added("b"), same("c")]);
    expect(diffLines("a\nb\nc", "a\nc")).toEqual([same("a"), removed("b"), same("c")]);
    expect(diffLines("", "x\ny")).toEqual([added("x"), added("y")]);
    expect(diffLines("x", "")).toEqual([removed("x")]);
  });

  it("ignores line-ending style and a trailing newline", () => {
    expect(diffLines("a\r\nb\r\n", "a\nb")).toEqual([same("a"), same("b")]);
  });

  it("keeps the longest common subsequence in the middle", () => {
    const lines = diffLines("x\na\nb\nc\ny", "x\nb\nq\nc\ny");
    expect(lines.filter((line) => line.kind === "same").map((line) => line.text)).toEqual([
      "x",
      "b",
      "c",
      "y",
    ]);
    expect(diffStats(lines)).toEqual({ added: 1, removed: 1 });
  });

  it("reconstructs both inputs", () => {
    const before = "# Policy\n\nNo DoS.\nTest staging only.\n\n## Rewards\nUp to $5k";
    const after = "# Policy\n\nNo DoS.\nNo social engineering.\nTest staging only.\n\n## Rewards\nUp to $10k";
    const lines = diffLines(before, after);
    expect(apply(lines, "before")).toBe(before);
    expect(apply(lines, "after")).toBe(after);
  });
});

describe("foldUnchanged", () => {
  it("keeps context around changes and folds the rest", () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join("\n");
    const after = before.replace("line 10", "line ten");
    const folded = foldUnchanged(diffLines(before, after), 2);
    expect(folded[0]).toEqual({ kind: "gap", count: 8 });
    expect(folded.slice(1, 7)).toEqual([
      same("line 8"),
      same("line 9"),
      removed("line 10"),
      added("line ten"),
      same("line 11"),
      same("line 12"),
    ]);
    expect(folded.at(-1)).toEqual({ kind: "gap", count: 7 });
  });

  it("folds an unchanged document into one gap", () => {
    expect(foldUnchanged(diffLines("a\nb", "a\nb"))).toEqual([{ kind: "gap", count: 2 }]);
  });
});
