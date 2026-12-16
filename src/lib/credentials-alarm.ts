import { useSyncExternalStore } from "react";

let rejected = false;
const listeners = new Set<() => void>();

function publish(next: boolean) {
  if (next === rejected) return;
  rejected = next;
  for (const listener of listeners) listener();
}

/** Records that HackerOne refused the stored credentials, so the app blocks until they are replaced. */
export function reportCredentialsRejected(): void {
  publish(true);
}

/** Clears the alarm after a successful sign-in or sign-out. */
export function clearCredentialsRejected(): void {
  publish(false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether a request has been rejected with 401 since the credentials were last saved. */
export function useCredentialsRejected(): boolean {
  return useSyncExternalStore(subscribe, () => rejected);
}
