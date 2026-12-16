/**
 * Page behaviour for the Scopedeck site:
 *
 * - Promotes the download button for the visitor's platform.
 * - The phone menu.
 * - The Wrapped banner: remembers a dismissal, and "Watch" opens the film in a dialog. The film
 *   engine (and Three.js) is imported only then, never on page load.
 * - The screenshot lightbox, with arrow-key paging across every screenshot on the page.
 */
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/familjen-grotesk/latin-400.css";
import "@fontsource/familjen-grotesk/latin-500.css";
import "./styles.css";

type Platform = "windows" | "macos" | "linux";

function detectPlatform(): Platform | null {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const hint = `${nav.userAgentData?.platform ?? ""} ${navigator.userAgent}`.toLowerCase();
  // Phones and tablets get no installer, so none of the buttons is promoted for them.
  if (/android|iphone|ipad|mobile/.test(hint)) return null;
  if (hint.includes("win")) return "windows";
  if (hint.includes("mac")) return "macos";
  if (hint.includes("linux") || hint.includes("x11")) return "linux";
  return null;
}

function promoteDownload(): void {
  const platform = detectPlatform();
  if (!platform) return;
  for (const group of document.querySelectorAll<HTMLElement>("[data-downloads]")) {
    const match = group.querySelector<HTMLElement>(`[data-platform="${platform}"]`);
    if (!match) continue;
    for (const link of group.querySelectorAll<HTMLElement>("[data-platform]")) {
      link.classList.toggle("btn--solid", link === match);
    }
    group.prepend(match);
  }
}

function setupMenu(): void {
  const toggle = document.querySelector<HTMLButtonElement>("[data-menu-toggle]");
  const menu = document.getElementById("site-menu");
  if (!toggle || !menu) return;
  const set = (open: boolean) => {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    document.body.classList.toggle("menu-open", open);
  };
  toggle.addEventListener("click", () => {
    set(toggle.getAttribute("aria-expanded") !== "true");
  });
  menu.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) set(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
      set(false);
      toggle.focus();
    }
  });
}

// -----------------------------------------------------------------------------
// Dialogs
// -----------------------------------------------------------------------------

/**
 * Wires the behaviour both dialogs share: a click on the backdrop closes, the page behind stops
 * scrolling, and focus goes back to the control that opened it.
 */
function modal(dialog: HTMLDialogElement, onClose?: () => void): (opener: HTMLElement) => void {
  let opener: HTMLElement | null = null;
  dialog.addEventListener("click", (event) => {
    // A click on ::backdrop is reported with the dialog itself as the target. The lightbox's
    // empty areas are marked too, since its box covers nearly the whole viewport.
    const target = event.target;
    if (target === dialog || (target instanceof Element && target.hasAttribute("data-backdrop"))) {
      dialog.close();
    }
  });
  dialog.addEventListener("close", () => {
    document.body.classList.remove("dialog-open");
    onClose?.();
    opener?.focus({ preventScroll: true });
    opener = null;
  });
  return (from) => {
    opener = from;
    document.body.classList.add("dialog-open");
    dialog.showModal();
  };
}

// NOTE: Bumped with the next announcement so a dismissal only hides the banner it was made on.
const BANNER_KEY = "scopedeck:banner:wrapped-2026";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(BANNER_KEY) === "dismissed";
  } catch {
    return false;
  }
}

function setupBanner(): void {
  const banner = document.querySelector<HTMLElement>("[data-banner]");
  if (!banner) return;
  if (readDismissed()) {
    banner.remove();
    return;
  }

  banner.querySelector("[data-banner-dismiss]")?.addEventListener("click", () => {
    try {
      localStorage.setItem(BANNER_KEY, "dismissed");
    } catch {
      // Without storage the banner simply shows again on the next visit.
    }
    banner.remove();
    document.querySelector<HTMLElement>(".brand")?.focus({ preventScroll: true });
  });

  const watch = banner.querySelector<HTMLButtonElement>("[data-watch]");
  const dialog = document.querySelector<HTMLDialogElement>("[data-film-dialog]");
  const stage = dialog?.querySelector<HTMLElement>("[data-film-stage]");
  if (!watch || !dialog || !stage) return;

  let film: { dispose(): void } | null = null;
  const open = modal(dialog, () => {
    film?.dispose();
    film = null;
  });
  dialog.querySelector("[data-film-close]")?.addEventListener("click", () => {
    dialog.close();
  });

  watch.addEventListener("click", () => {
    open(watch);
    void import("./wrapped-film").then(({ mountWrappedFilm }) => {
      // The viewer may have closed the dialog while the engine was still downloading.
      if (!dialog.open || film) return;
      film = mountWrappedFilm(stage, {
        onClose: () => {
          dialog.close();
        },
      });
    });
  });
}

function setupLightbox(): void {
  const dialog = document.querySelector<HTMLDialogElement>("[data-lightbox]");
  const image = dialog?.querySelector<HTMLImageElement>("[data-lightbox-image]");
  const caption = dialog?.querySelector<HTMLElement>("[data-lightbox-caption]");
  const count = dialog?.querySelector<HTMLElement>("[data-lightbox-count]");
  const shots = [...document.querySelectorAll<HTMLAnchorElement>("a.shot")];
  if (!dialog || !image || !caption || !count || shots.length === 0) return;

  let index = 0;
  const show = (next: number) => {
    index = (next + shots.length) % shots.length;
    const shot = shots[index];
    const thumb = shot?.querySelector("img");
    if (!shot || !thumb) return;
    const full = shot.href;
    // PERF: The half-size image is already decoded on the page; show it at once and swap in the
    // full-size one when it has loaded, instead of a blank frame.
    image.src = thumb.currentSrc || thumb.src;
    image.alt = thumb.alt;
    caption.textContent = thumb.alt;
    count.textContent = `${index + 1} / ${shots.length}`;
    const loader = new Image();
    loader.src = full;
    loader.decode().then(
      () => {
        if (shots[index] === shot) image.src = full;
      },
      () => undefined,
    );
  };

  const open = modal(dialog);
  dialog.querySelector("[data-lightbox-close]")?.addEventListener("click", () => {
    dialog.close();
  });
  dialog.querySelector("[data-lightbox-prev]")?.addEventListener("click", () => {
    show(index - 1);
  });
  dialog.querySelector("[data-lightbox-next]")?.addEventListener("click", () => {
    show(index + 1);
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") show(index - 1);
    else if (event.key === "ArrowRight") show(index + 1);
    else return;
    event.preventDefault();
  });

  shots.forEach((shot, i) => {
    shot.addEventListener("click", (event) => {
      // Modified clicks keep their usual meaning, such as opening the image in a new tab.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      show(i);
      open(shot);
    });
  });
}

promoteDownload();
setupMenu();
setupBanner();
setupLightbox();
