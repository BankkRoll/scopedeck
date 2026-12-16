import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { isNetworkError, toAppError } from "@/ipc/errors";
import { reportApiReachable } from "@/lib/connectivity";
import { reportCredentialsRejected } from "@/lib/credentials-alarm";

function track(error: unknown) {
  const appError = toAppError(error);
  if (isNetworkError(appError)) reportApiReachable(false);
  if (appError.kind === "api" && appError.error.kind === "unauthorized") reportCredentialsRejected();
}

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: {
      /** Set on mutations that test new credentials, whose 401 means "wrong token", not "revoked". */
      checksCredentials?: boolean;
    };
  }
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: track,
      onSuccess: () => {
        reportApiReachable(true);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        // A wrong token typed into the sign-in form is that form's error, not a revoked session.
        if (mutation.meta?.checksCredentials) return;
        track(error);
      },
    }),
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}
