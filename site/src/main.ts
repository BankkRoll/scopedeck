/**
 * Page behaviour for the Scopedeck site:
 *
 * - Promotes the download button for the visitor's platform.
 * - The phone menu.
 * - Mounts the hero film once the page has loaded and the main thread is idle, so the film never
 *   competes with first paint, and hands the hero's colours to the film's current scene.
 * - "Play fullscreen": the same container goes fullscreen with the interactive player.
 */
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/familjen-grotesk/latin-400.css";
import "@fontsource/familjen-grotesk/latin-500.css";
import "./styles.css";
import type { HeroFilm, HeroFilmOptions } from "./hero-film";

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

function whenIdle(callback: () => void): void {
  const run = () => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(callback, { timeout: 2500 });
    else setTimeout(callback, 200);
  };
  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });
}

function setupFilm(): void {
  const hero = document.querySelector<HTMLElement>(".hero");
  const container = document.getElementById("film");
  const playButton = document.querySelector<HTMLButtonElement>("[data-play-film]");
  if (!hero || !container) return;

  let film: HeroFilm | null = null;
  let playing = false;
  const onPalette: HeroFilmOptions["onPalette"] = ({ background, ink }) => {
    hero.style.setProperty("--hero-bg", background);
    hero.style.setProperty("--hero-ink", ink);
  };

  const mount = async (interactive: boolean) => {
    const { mountHeroFilm } = await import("./hero-film");
    film?.dispose();
    film = mountHeroFilm(container, {
      interactive,
      onPalette: interactive ? undefined : onPalette,
      onClose: () => void stop(),
    });
  };

  const stop = async () => {
    if (!playing) return;
    playing = false;
    container.classList.remove("is-overlay");
    document.body.classList.remove("film-open");
    container.removeAttribute("role");
    container.removeAttribute("aria-label");
    container.removeAttribute("tabindex");
    if (document.fullscreenElement === container) await document.exitFullscreen().catch(() => undefined);
    await mount(false);
    playButton?.focus({ preventScroll: true });
  };

  const start = async () => {
    if (playing) return;
    playing = true;
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-label", "Scopedeck Wrapped film");
    container.tabIndex = -1;
    let fullscreen = false;
    if (container.requestFullscreen as typeof container.requestFullscreen | undefined) {
      fullscreen = await container.requestFullscreen({ navigationUI: "hide" }).then(
        () => true,
        () => false,
      );
    }
    // COMPAT: iPhone Safari has no element fullscreen, so the player covers the viewport instead.
    if (!fullscreen) {
      container.classList.add("is-overlay");
      document.body.classList.add("film-open");
    }
    await mount(true);
  };

  document.addEventListener("fullscreenchange", () => {
    if (playing && document.fullscreenElement !== container && !container.classList.contains("is-overlay")) {
      void stop();
    }
  });
  container.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && container.classList.contains("is-overlay")) void stop();
  });
  playButton?.addEventListener("click", () => void start());

  whenIdle(() => {
    if (!playing) void mount(false);
  });
}

promoteDownload();
setupMenu();
setupFilm();
