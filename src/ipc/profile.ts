import { z } from "zod";
import { call } from "./invoke";
import { cached } from "./common";

const profileSchema = z.object({
  username: z.string().nullable(),
  name: z.string().nullable(),
  reputation: z.number().nullable(),
  signal: z.number().nullable(),
  /** Percentile rank: 95 means better than 95% of hackers. */
  signalPercentile: z.number().nullable(),
  impact: z.number().nullable(),
  impactPercentile: z.number().nullable(),
  rank: z.number().nullable(),
});
export type Profile = z.infer<typeof profileSchema>;

const snapshotSchema = cached(profileSchema.nullable());

export const profileCached = () => call("profile_cached", snapshotSchema);
export const profileSync = () => call("profile_sync", snapshotSchema);
