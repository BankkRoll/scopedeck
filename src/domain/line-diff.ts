/**
 * Line-based text diff for comparing policy versions, plus hunk folding for display.
 *
 * The diff is a longest-common-subsequence over lines after trimming the shared prefix and
 * suffix. Policies are at most a few hundred lines and consecutive versions usually differ in a
 * handful of places, so the trimmed middle is small and the O(n·m) table stays cheap.
 */

/** One line of a diff. `same` lines appear in both texts. */
export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/** A run of unchanged lines hidden from a folded diff. */
export interface DiffGap {
  kind: "gap";
  count: number;
}

/** Past this many cells the middle is compared as one replaced block instead. */
const MAX_TABLE_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
}

/**
 * The lines removed from `before` and added in `after`, in reading order, with removals
 * listed before additions where a block was replaced.
 *
 * @example
 * diffLines("a\nb\nc", "a\nB\nc")
 * // [{ kind: "same", text: "a" }, { kind: "removed", text: "b" },
 * //  { kind: "added", text: "B" }, { kind: "same", text: "c" }]
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const result: DiffLine[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  result.push(...diffMiddle(midA, midB));
  result.push(...a.slice(endA).map((text): DiffLine => ({ kind: "same", text })));
  return result;
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const removed = (text: string): DiffLine => ({ kind: "removed", text });
  const added = (text: string): DiffLine => ({ kind: "added", text });
  if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_TABLE_CELLS) {
    return [...a.map(removed), ...b.map(added)];
  }

  // lcs[i * width + j] = length of the LCS of a[i..] and b[j..].
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i] ?? "";
    const right = b[j] ?? "";
    if (left === right) {
      out.push({ kind: "same", text: left });
      i++;
      j++;
    } else if ((lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0)) {
      out.push(removed(left));
      i++;
    } else {
      out.push(added(right));
      j++;
    }
  }
  out.push(...a.slice(i).map(removed), ...b.slice(j).map(added));
  return out;
}

/**
 * Hides unchanged runs longer than `context` lines on each side of a change, like a unified
 * diff. A diff with no changes folds to a single gap.
 *
 * @param context - Unchanged lines to keep next to each change.
 */
export function foldUnchanged(lines: readonly DiffLine[], context = 3): (DiffLine | DiffGap)[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++)
      keep[k] = true;
  });
  const out: (DiffLine | DiffGap)[] = [];
  let hidden = 0;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (hidden > 0) out.push({ kind: "gap", count: hidden });
      hidden = 0;
      out.push(line);
    } else {
      hidden++;
    }
  });
  if (hidden > 0) out.push({ kind: "gap", count: hidden });
  return out;
}

/** How many lines were added and removed. */
export function diffStats(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "added") added++;
    else if (line.kind === "removed") removed++;
  }
  return { added, removed };
}
