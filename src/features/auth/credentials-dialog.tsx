import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { AlertDialog } from "radix-ui";
import { signOut } from "@/ipc/auth";
import { ExternalLink } from "@/components/external-link";
import { Button } from "@/components/ui/button";
import { hackerOne } from "@/domain/deep-links";
import { clearCredentialsRejected, useCredentialsRejected } from "@/lib/credentials-alarm";
import { queryKeys } from "@/query/keys";
import { CredentialForm } from "./onboarding";

/**
 * Blocks the app after HackerOne answers 401. Every synced view is stale until the token is
 * replaced, so this cannot be dismissed: the only ways out are new credentials or signing out.
 */
export function CredentialsDialog() {
  const rejected = useCredentialsRejected();
  const queryClient = useQueryClient();
  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      clearCredentialsRejected();
      queryClient.clear();
      queryClient.setQueryData(queryKeys.auth, { username: null });
    },
  });

  return (
    <AlertDialog.Root open={rejected}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[70] bg-black/70" />
        <AlertDialog.Content
          onEscapeKeyDown={(event) => {
            event.preventDefault();
          }}
          className="fixed top-1/2 left-1/2 z-[71] flex max-h-[90vh] w-[min(460px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-lg border border-line-strong bg-surface"
        >
          <div className="flex gap-3 border-b border-line px-5 py-4">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <div className="flex flex-col gap-1">
              <AlertDialog.Title className="text-[15px] font-semibold tracking-tight">
                HackerOne rejected your API credentials
              </AlertDialog.Title>
              <AlertDialog.Description className="text-[13px] leading-5 text-muted">
                Your token was revoked or regenerated. Nothing can sync until you replace it. Create a new one
                under <ExternalLink href={hackerOne.apiToken}>Settings, API token</ExternalLink> on HackerOne.
              </AlertDialog.Description>
            </div>
          </div>
          <div className="px-5 py-4">
            <CredentialForm submitLabel="Update credentials" />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 text-[13px] text-faint">
            <span>Cached data stays readable after you update.</span>
            <Button
              variant="ghost"
              size="sm"
              disabled={leave.isPending}
              onClick={() => {
                leave.mutate();
              }}
            >
              Sign out
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
