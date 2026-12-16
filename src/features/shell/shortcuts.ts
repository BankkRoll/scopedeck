import { useEffect, useRef } from "react";

/** Every app-wide command a key binding can trigger. */
export type ShortcutAction =
  | "palette"
  | "help"
  | "goPrograms"
  | "goReports"
  | "goIntents"
  | "goHacktivity"
  | "goEarnings"
  | "goWrapped"
  | "goSettings"
  | "compose"
  | "search"
  | "refresh"
  | "toggleSidebar";

/** One row of the shortcuts dialog. */
export interface ShortcutDefinition {
  action: ShortcutAction;
  keys: string[];
  label: string;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** The platform modifier as shown in hints: ⌘ on Apple platforms, Ctrl elsewhere. */
export const MOD_LABEL = isMac ? "⌘" : "Ctrl";

/** App-wide shortcuts, in the order the shortcuts dialog lists them. */
export const SHORTCUTS: ShortcutDefinition[] = [
  { action: "palette", keys: [MOD_LABEL, "K"], label: "Open the command palette" },
  { action: "toggleSidebar", keys: [MOD_LABEL, "B"], label: "Show or hide the sidebar" },
  { action: "help", keys: ["?"], label: "Show keyboard shortcuts" },
  { action: "search", keys: ["/"], label: "Focus the search field" },
  { action: "refresh", keys: ["R"], label: "Sync the current view" },
  { action: "compose", keys: ["C"], label: "Write a new report" },
  { action: "goPrograms", keys: ["G", "P"], label: "Go to programs" },
  { action: "goReports", keys: ["G", "R"], label: "Go to reports" },
  { action: "goIntents", keys: ["G", "I"], label: "Go to report intents" },
  { action: "goHacktivity", keys: ["G", "H"], label: "Go to hacktivity" },
  { action: "goEarnings", keys: ["G", "E"], label: "Go to earnings" },
  { action: "goWrapped", keys: ["G", "W"], label: "Open Wrapped" },
  { action: "goSettings", keys: [MOD_LABEL, ","], label: "Open settings" },
];

/** Shortcuts handled by lists and forms themselves, listed for discoverability. */
export const LIST_SHORTCUTS = [
  { keys: ["J"], label: "Next row" },
  { keys: ["K"], label: "Previous row" },
  { keys: ["Enter"], label: "Open the selected row" },
  { keys: [MOD_LABEL, "Enter"], label: "Review and submit, in the composer" },
];

const SEQUENCES: Record<string, ShortcutAction> = {
  p: "goPrograms",
  r: "goReports",
  i: "goIntents",
  h: "goHacktivity",
  e: "goEarnings",
  w: "goWrapped",
};

const SINGLE: Record<string, ShortcutAction> = {
  "?": "help",
  "/": "search",
  r: "refresh",
  c: "compose",
};

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.closest(".cm-editor") !== null
  );
}

/** Options for {@link useGlobalShortcuts}. */
export interface GlobalShortcutOptions {
  /**
   * When false, every key passes through untouched. Set it while a fullscreen view that owns
   * the keyboard is open, so app shortcuts don't fire underneath it.
   */
  enabled?: boolean;
}

/**
 * Listens for the app-wide shortcuts in {@link SHORTCUTS} on `window`, ignoring keys typed into
 * inputs and editors.
 *
 * @param onAction - Called with the matched action; the latest callback is always used.
 * @param options - See {@link GlobalShortcutOptions}.
 */
export function useGlobalShortcuts(
  onAction: (action: ShortcutAction) => void,
  { enabled = true }: GlobalShortcutOptions = {},
): void {
  const handlerRef = useRef(onAction);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    handlerRef.current = onAction;
    enabledRef.current = enabled;
  });

  useEffect(() => {
    let pendingG = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!enabledRef.current) {
        pendingG = 0;
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const fire = (action: ShortcutAction) => {
        event.preventDefault();
        handlerRef.current(action);
      };
      if (mod && event.key.toLowerCase() === "k") {
        fire("palette");
        return;
      }
      if (mod && event.key.toLowerCase() === "b") {
        fire("toggleSidebar");
        return;
      }
      if (mod && event.key === ",") {
        fire("goSettings");
        return;
      }
      if (mod || event.altKey || isTyping(event.target)) return;

      const key = event.key.toLowerCase();
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const sequence = SEQUENCES[key];
        if (sequence) fire(sequence);
        return;
      }
      if (key === "g") {
        pendingG = Date.now();
        return;
      }
      const single = SINGLE[event.key] ?? SINGLE[key];
      if (single) fire(single);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
