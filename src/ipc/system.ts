import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import { call } from "./invoke";
import { voidSchema } from "./common";
import { CommandFailure, parseCommandError } from "./errors";

export const openExternal = (url: string) => call("open_external", voidSchema, { url });
export const saveTextFile = (
  defaultName: string,
  extension: "csv" | "json" | "txt" | "md",
  contents: string,
) => call("save_text_file", z.boolean(), { defaultName, extension, contents });
export const notificationsEnable = () => call("notifications_enable", z.boolean());

const updateInfoSchema = z.object({ version: z.string(), notes: z.string().nullable() }).nullable();
export type UpdateInfo = z.infer<typeof updateInfoSchema>;

export const updateCheck = () => call("update_check", updateInfoSchema);
export const updateInstall = () => call("update_install", voidSchema);

export const REPORTS_UPDATED_EVENT = "reports-updated";
export const SYNC_FAILED_EVENT = "background-sync-failed";

/**
 * Enters or leaves native fullscreen for the main window. Wrapped uses it so the film fills the
 * screen; every other view stays windowed.
 *
 * @param fullscreen - `true` to enter fullscreen, `false` to restore the window.
 */
export const windowSetFullscreen = (fullscreen: boolean) =>
  call("window_set_fullscreen", voidSchema, { fullscreen });

/** Container formats `save_video_file` accepts. */
export type VideoExtension = "mp4" | "webm";

/**
 * Asks where to save a rendered video and writes it there.
 *
 * The bytes travel as the raw IPC body instead of a JSON array, which would be several times
 * larger and slow to serialize for a film of tens of megabytes. Errors are mapped exactly like
 * {@link call} so callers can switch on `CommandFailure.error`.
 *
 * @param bytes - The encoded video.
 * @param extension - Matches the container the recorder produced.
 * @param fileName - Suggested name without extension, such as `scopedeck-wrapped-2026`.
 * @returns `true` when saved, `false` when the user cancelled the dialog.
 */
export async function saveVideoFile(
  bytes: Uint8Array,
  extension: VideoExtension,
  fileName: string,
): Promise<boolean> {
  const command = "save_video_file";
  let raw: unknown;
  try {
    raw = await invoke(command, bytes, {
      headers: { "x-file-extension": extension, "x-file-name": fileName },
    });
  } catch (error) {
    throw new CommandFailure(parseCommandError(error));
  }
  const parsed = z.boolean().safeParse(raw);
  if (!parsed.success) {
    throw new CommandFailure({
      kind: "contract",
      command,
      issues: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    });
  }
  return parsed.data;
}
