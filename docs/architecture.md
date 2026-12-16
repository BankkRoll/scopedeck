# Architecture

Scopedeck is a Tauri 2 app. A Rust core owns credentials, networking and storage; a React web
view renders the UI and talks to the core only through named commands.

```
┌──────────────────────── web view (React) ─────────────────────────┐
│ features/*  →  query/* (TanStack Query)  →  ipc/* (Zod-validated) │
└───────────────────────────────┬───────────────────────────────────┘
                     invoke("command", args) │ events: reports-updated, …
┌───────────────────────────────┴──────────────── Rust core ────────┐
│ commands/*  →  sync.rs  →  api/* (reqwest)  →  api.hackerone.com  │
│      │            │                                               │
│      │            └──→  cache/* (SQLite + FTS5)                    │
│      └──→ state.rs  →  credentials.rs (OS keychain)                │
│ background.rs (periodic report sync, notifications)               │
│ redaction.rs + logging.rs (every log line passes through)         │
└───────────────────────────────────────────────────────────────────┘
```

## Trust boundary

The web view is treated as untrusted. It renders Markdown from the API, so it must not be able to
leak or misuse anything if a sanitizer bug ever lets script through.

- **Capabilities.** [`capabilities/main.json`](../src-tauri/capabilities/main.json) grants only
  `core:event:allow-listen` and `core:event:allow-unlisten`. No plugin is reachable from
  JavaScript; dialogs, the opener, notifications and the updater are called from Rust.
- **Commands never return the token.** Commands that need the API take the client from
  `AppState`. `ApiToken` has a redacted `Debug` impl and no `Serialize` impl; the only type
  that serializes the token is the private record written to the keychain.
- **No file paths from the UI.** Attachments and exports go through Rust-side pickers. The UI
  receives opaque attachment ids, and the path behind each id stays in the core.
- **External links.** `open_external` accepts only `https` URLs on `hackerone.com`,
  `docs.hackerone.com` and `api.hackerone.com`.
- **CSP.** `default-src 'self'`, no remote scripts and `connect-src` limited to Tauri IPC.
  `style-src` allows inline styles because CodeMirror injects them at runtime. `img-src` allows
  only HackerOne's profile-photo CDN, for program logos; Markdown images stay stripped.

## Rust core

[`src-tauri/src`](../src-tauri/src)

| Module              | Responsibility                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/client.rs`     | Basic-auth client, percent-encoded paths, pagination that refuses `links.next` on another origin, multipart uploads                         |
| `api/rate_limit.rs` | Sliding-window limiter per bucket (read, write, structured scopes)                                                                          |
| `api/retry.rs`      | Full-jitter backoff, `Retry-After` as seconds or HTTP date; non-idempotent requests are not retried on 5xx                                  |
| `api/error.rs`      | `ApiError`, a tagged enum mapped from status codes and JSON:API error bodies                                                                |
| `api/*.rs`          | One module per resource: DTOs and endpoint functions                                                                                        |
| `credentials.rs`    | `CredentialStore` trait with a keychain implementation and an in-memory one for tests                                                       |
| `cache/`            | SQLite in WAL mode, versioned migrations, an FTS5 index over programs and assets, drafts, templates, saved searches and settings            |
| `sync.rs`           | Fetches from the API and writes into the cache; detects scope and report changes                                                            |
| `background.rs`     | Periodic report sync, change events and opt-in notifications                                                                                |
| `ai/`               | Optional assistant: Anthropic, OpenAI-compatible and Ollama clients behind one `complete` call; no redirects, loopback-only local endpoints |
| `redaction.rs`      | Registry of secret strings and a `MakeWriter` that scrubs them from every log line                                                          |
| `commands/`         | Thin Tauri command handlers; errors become a tagged `CommandError` the UI can switch on                                                     |

`leak_tests.rs` signs in against a mock server, exercises the commands at trace-level logging, and
asserts the token and the base64 `Authorization` value appear in none of: raw logs, redacted logs,
command responses, or the SQLite files on disk. A second test does the same for the AI provider key
and checks that prompt text never reaches the logs.

## Report assistant

The assistant is off by default. Its settings live in the `kv` table; the provider key lives in
the keychain under its own account and is registered with the redaction registry when loaded. The
webview sends a system prompt and a user prompt to `ai_complete` and gets text back; prompt
building and reply parsing live in [`src/domain/ai-prompts.ts`](../src/domain/ai-prompts.ts) so
they are unit-tested without a model. For hosted providers the composer also requires a per-program
opt-in, stored locally, before it sends anything.

## Windows installer

The NSIS installer uses Scopedeck's own template,
[`src-tauri/windows/installer.nsi`](../src-tauri/windows/installer.nsi), forked from the Tauri CLI
2.12.5 template. Sections, registry layout and command-line modes (`/S`, `/P`, `/UPDATE`, `/NS`,
`/R`, `/D=`) match upstream so the updater keeps working; only the pages differ. The installer is
one page that installs, updates, reinstalls or downgrades in place, then a progress page and a
finish page. The uninstaller has its own confirm and finish pages. When the user opts to remove
their data, [`hooks.nsh`](../src-tauri/windows/hooks.nsh) runs the app with `--remove-credentials`
before its files are deleted, because only the app knows how its keychain entries are named.

When upgrading the Tauri CLI, diff the new upstream template against 2.12.5 and carry over any
changes outside the page code.

## Data flow: stale-while-revalidate

Each synced resource has two commands, `*_cached` and `*_sync`. The UI runs both as separate
queries:

1. `*_cached` reads SQLite and returns `{ data, syncedAt }` immediately, so screens render
   offline and on cold start.
2. `*_sync` fetches from the API, writes the cache, and returns the fresh value, which the hook
   writes into the cached query's data.

The status bar shows the last sync time and whether the device is offline. A failed sync leaves the
cached data on screen with an inline error.

Scope syncs are incremental (`filter[updated_at__gt]` since the last sync) with a full refresh
every six hours to pick up deletions. Assets that changed in the latest sync get a "new" badge.

The program page's secondary resources (bounty table, updates, policy versions and custom
fields) are fetched lazily, one program at a time, and never as part of a list or background
sync. Each is stored as one JSON body per program in `program_extras` and uses the same
`*_cached` / `*_sync` pair, but the hook passes `freshFor` so a sync only runs when the stored
copy is older than its window: six hours for the bounty table, policy versions and custom
fields, one hour for updates. That window counts the `syncedAt` stored in SQLite, so restarting
the app does not refetch. Updates load with the page so the tab can show an unread dot; policy
versions load with the default Policy tab for the "policy changed" notice; the bounty table loads
only when the Rewards tab (or a `BountyRange`) is shown, and never for programs without bounties;
custom fields load only for programs that report `has_required_custom_fields`. A cold visit costs
at most four reads, a warm one none. Paginated lists stop after the first page.

## Submitting a report

The composer follows the steps of the report form on hackerone.com, in the same order and with
the same required fields: asset, template, weakness, severity, then title, description and impact.
Submitting without an asset, without a rating when severity was chosen, or with a rating above the
asset's maximum raises the same "attention required" prompts as the website, and they need a
reputation acknowledgement before the review can be confirmed. The Hacker API accepts a severity
rating but not a CVSS vector, so the vector is written into the description under a CVSS heading,
with its own version prefix (`CVSS:4.0`, `CVSS:3.1` or `CVSS:3.0`).

The severity methods come from the program's `submission_requirements`, which only the program
detail endpoint returns, so a list refresh keeps the values the last detail sync stored. The method
select lists the allowed methods in the website's order (CVSS 4.0, CVSS 3.1, CVSS 3.0 HackerOne,
Manual) and starts on the first; before the program has been synced in detail it offers 4.0, 3.1
and Manual. CVSS 4.0 scores the base metrics with the [`cvss4`](https://www.npmjs.com/package/cvss4)
package, which matches FIRST's reference calculator on every base vector. HackerOne's CVSS 3.0 is
the CVSS 3.0 environmental score with the selected asset's confidentiality, integrity and
availability requirements as CR, IR and AR (HackerOne adds a `none` requirement weighted 0), so the
rating follows the asset. Switching between 3.0 and 3.1 keeps the metrics; any other switch removes
the CVSS section and keeps the rating. The draft stores no method: it is read back from the
vector's prefix.

The program's other requirements apply too: a required asset or weakness blocks submission, as do
pending identity verification and exhausted trial reports. A signal below the program's minimum
and required custom fields are notices on the program step. Custom fields are not part of the API,
so the review step links to the program's form on hackerone.com for anything the API cannot carry.

The composer supports two paths. Which one is offered depends on the program, and the app
remembers when a program rejects intents.

- **Direct.** `report_preview` returns the exact JSON body `report_submit` will send. The review
  dialog shows that body and requires an explicit confirmation before `POST /reports`.
- **Intent.** The draft becomes a report intent, attachments are uploaded, and the app polls the
  intent until it settles. Submitting a ready intent needs the same confirmation.

Drafts autosave to SQLite 400 ms after the last edit.

## Frontend

[`src`](../src)

| Directory     | Responsibility                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `ipc/`        | One typed wrapper per command. Every response is parsed with Zod before use.                                                       |
| `domain/`     | Pure logic with unit tests: Hacktivity query compiler, scope matching, finding import, draft validation, earnings aggregation, CSV |
| `query/`      | Query keys and the stale-while-revalidate hook                                                                                     |
| `features/`   | One directory per screen                                                                                                           |
| `components/` | Shared UI: data table, Markdown renderer and editor, primitives in `ui/`                                                           |
| `testing/`    | Fixtures and a mock IPC backend used by unit and end-to-end tests                                                                  |

Routing uses hash history because the app is served from the bundle, not a web server.

## Tests

| Layer          | Tool                                 | What it covers                                                                       |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------------------ |
| Rust unit      | `cargo test`                         | DTO parsing, retry and rate-limit timing, cache queries, sync change detection       |
| Rust HTTP      | `cargo test` with wiremock           | Every endpoint's success path and error mapping                                      |
| Secret leakage | `cargo test leak_tests`              | Token absent from logs, responses and the database                                   |
| Frontend unit  | Vitest and Testing Library           | Domain logic and the published finding schema                                        |
| End to end     | Playwright against `vite --mode e2e` | Onboarding, browsing, composing and submitting, import, reports, Hacktivity, palette |

The e2e mode replaces Tauri IPC with an in-memory backend
([`src/testing/mock-backend.ts`](../src/testing/mock-backend.ts)), so no test reaches the
network.
