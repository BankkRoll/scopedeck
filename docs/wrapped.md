# Wrapped

Wrapped turns one year of your HackerOne activity into a one-minute film. It opens from the
sidebar, <kbd>G</kbd> <kbd>W</kbd>, the command palette, the "See it as a film" links on the
earnings and reports pages, and a banner shown from 1 December to 31 January.

## Where the numbers come from

Everything is computed on your machine by
[`src/domain/wrapped.ts`](../src/domain/wrapped.ts) from data Scopedeck has already cached:

| Source                                        | Used for                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `GET /me/reports`                             | Reports sent and landed, severity mix, weaknesses, months, hours, streaks, response times |
| `GET /payments/earnings`                      | Total paid, largest bounty, bounty count, programs that paid                              |
| `GET /me` (reputation, signal, impact, ranks) | The standing scene                                                                        |

- **The year** is the calendar year in your system time zone, so a report sent at 23:30 on
  31 December counts for that year even when it is already 1 January in UTC.
- **Landed** counts reports that are triaged, retesting or resolved. Duplicates, informative,
  not applicable and spam do not count, and neither do reports still waiting for a first decision.
- **Standing** uses the percentile ranks from `/me`: a signal percentile of 95 means better than
  95% of hackers, shown as "Top 5%". Past the top half, the scene shows your rank or reputation
  instead.
- **Amounts** are in USD, the currency the API reports earnings in.
- **Scenes without data are skipped.** No earnings means no bounty scene, no profile means no
  standing scene, and a year with fewer than three reports gets a single short scene instead of
  the full film.

## Privacy

- The film renders locally from the SQLite cache. It makes no network requests of its own, and
  nothing is uploaded.
- The video export and the **Copy recap** text contain only totals: counts, amounts, the
  severity mix, a weakness class, months and hours. They never include report titles, report ids
  or amounts tied to a named program.
- **Include program names** adds your most-reported program handles to the end card and the
  recap. It is off every time the export sheet opens and is never saved, because many programs
  are private and their disclosure rules still apply.
- Videos are saved through a save dialog run by the Rust core, which accepts only `.mp4` or
  `.webm` files up to 300 MB. No file path is passed to or from the web view.

## Playback

| Input                                       | Action            |
| ------------------------------------------- | ----------------- |
| Tap the right 70%, swipe left, <kbd>→</kbd> | Next scene        |
| Tap the left 30%, swipe right, <kbd>←</kbd> | Previous scene    |
| Hold anywhere                               | Pause while held  |
| <kbd>Space</kbd>                            | Pause or play     |
| <kbd>M</kbd>                                | Mute              |
| <kbd>F</kbd>                                | Toggle fullscreen |
| <kbd>Esc</kbd>                              | Close             |

With reduced motion turned on in your system settings, scenes cut instead of morphing, and
nothing spins or drifts.

Saving a video needs `MediaRecorder`, which some Linux WebKitGTK builds lack. When it is missing,
**Save video** is hidden; **Copy recap** still works.

## Code

| Path                                                             | Responsibility                                     |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| [`src/domain/wrapped.ts`](../src/domain/wrapped.ts)              | Statistics, scene choice, copy and the recap text  |
| [`src/features/wrapped/engine/`](../src/features/wrapped/engine) | Formations, renderer, score, timeline and recorder |
| [`src/features/wrapped/`](../src/features/wrapped)               | The fullscreen screen, export sheet and banner     |
| [`site/`](../site)                                               | The landing page, which plays the same engine      |

The film was ported from a single-file prototype kept at
[`docs/wrapped/reference-film.html`](wrapped/reference-film.html).
