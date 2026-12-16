import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { z } from "zod";
import { EarningsPage } from "@/features/earnings/earnings-page";
import { HacktivityPage } from "@/features/hacktivity/hacktivity-page";
import { IntentsPage } from "@/features/intents/intents-page";
import { ProgramPage } from "@/features/programs/program-page";
import { ProgramsPage } from "@/features/programs/programs-page";
import { ReportPage } from "@/features/reports/report-page";
import { ReportsPage } from "@/features/reports/reports-page";
import { SettingsPage } from "@/features/settings/settings-page";
import { AppShell } from "@/features/shell/app-shell";

const rootRoute = createRootRoute({ component: AppShell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router signals redirects by throwing
    throw redirect({ to: "/programs" });
  },
});

const programsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/programs",
  component: ProgramsPage,
});
const programRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/programs/$handle",
  component: ProgramPage,
});

const composeSearchSchema = z.object({
  draft: z.string().optional(),
  program: z.string().optional(),
});

const composeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/compose",
  validateSearch: (search) => composeSearchSchema.parse(search),
  component: lazyRouteComponent(() => import("@/features/composer/composer-page"), "ComposerPage"),
});

const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: ReportsPage,
});
const reportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports/$id",
  component: ReportPage,
});
const intentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/intents",
  component: IntentsPage,
});
const hacktivityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/hacktivity",
  component: HacktivityPage,
});
const earningsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/earnings",
  component: EarningsPage,
});

// NOTE: Hash URLs hand search values over as strings, so numbers are coerced, and a malformed
// value falls back to the default instead of failing the whole route.
const wrappedSearchSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional().catch(undefined),
  scene: z.coerce.number().int().min(0).optional().catch(undefined),
});

// The film draws itself as a fullscreen overlay, so it stays a root child and the shell keeps
// rendering beneath it.
const wrappedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/wrapped",
  validateSearch: (search) => wrappedSearchSchema.parse(search),
  component: lazyRouteComponent(() => import("@/features/wrapped/wrapped-page"), "WrappedPage"),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  programsRoute,
  programRoute,
  composeRoute,
  reportsRoute,
  reportRoute,
  intentsRoute,
  hacktivityRoute,
  earningsRoute,
  wrappedRoute,
  settingsRoute,
]);

/** The app router. Hash history, because the Tauri webview serves the bundle from a custom protocol. */
export const router = createRouter({ routeTree, history: createHashHistory(), defaultPreload: false });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
