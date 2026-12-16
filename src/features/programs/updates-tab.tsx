import { useEffect, useState } from "react";
import { Markdown } from "@/components/markdown";
import { EmptyState, ErrorNotice } from "@/components/status";
import { formatDate, formatRelative } from "@/domain/format";
import { newestUpdateAt, unreadUpdateIds } from "@/domain/program-facts";
import type { ProgramUpdate } from "@/ipc/program-extras";
import type { AppError } from "@/ipc/errors";

interface UpdatesTabProps {
  updates: readonly ProgramUpdate[] | undefined;
  loading: boolean;
  error: AppError | null;
  /** When this tab was last read, as the newest update's timestamp. */
  lastSeen: string | null;
  onSeen: (newest: string) => void;
}

function updateTitle(update: ProgramUpdate): string {
  const title = update.title?.trim();
  if (title) return title;
  const date = formatDate(update.createdAt);
  return date ? date : "Update";
}

/**
 * Program updates, newest first. Updates posted since the previous visit keep their unread dot
 * for this whole visit even though opening the tab marks them read.
 */
export function UpdatesTab({ updates, loading, error, lastSeen, onSeen }: UpdatesTabProps) {
  const [seenAtOpen] = useState(lastSeen);
  const newest = updates ? newestUpdateAt(updates) : null;

  useEffect(() => {
    if (newest && (lastSeen === null || Date.parse(newest) > Date.parse(lastSeen))) onSeen(newest);
  }, [newest, lastSeen, onSeen]);

  if (!updates || (updates.length === 0 && loading)) {
    return error ? (
      <ErrorNotice error={error} className="mx-5 mt-4" />
    ) : (
      <EmptyState title="Loading updates" />
    );
  }
  if (updates.length === 0) {
    return (
      <EmptyState title="No program updates">
        Announcements such as scope changes and bonus campaigns appear here.
      </EmptyState>
    );
  }

  const unread = unreadUpdateIds(updates, seenAtOpen);
  return (
    <>
      {error ? <ErrorNotice error={error} className="mx-5 mt-4" /> : null}
      <ol aria-label="Program updates">
        {updates.map((update) => {
          const isUnread = unread.has(update.id);
          const title = updateTitle(update);
          return (
            <li key={update.id} className="border-b border-line px-5 py-4">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="flex items-center gap-2 font-medium text-ink">
                  {isUnread ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-accent"
                      role="img"
                      aria-label="Unread"
                    />
                  ) : null}
                  {title}
                </h3>
                {update.createdAt ? (
                  <span className="shrink-0 text-[12px] text-faint" title={formatDate(update.createdAt)}>
                    {formatRelative(update.createdAt)}
                  </span>
                ) : null}
              </div>
              {update.message ? <Markdown source={update.message} className="mt-2 max-w-3xl" /> : null}
            </li>
          );
        })}
      </ol>
    </>
  );
}
