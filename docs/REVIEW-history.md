# Review: Graph Export, Phase 1 (working tree, 2026-12-18)

> Carried over from obsidian-graph-export 1.0.0–1.4.2; names in older entries may refer to Graph Export.

Reviewed against API-NOTES.md, then PLAN.md (§0 overrides; Phase 1 = §3–7).

## Tool state

| Check | Result |
|---|---|
| `npm run build` (tsc + esbuild production) | passes |
| `npx vitest run` | 27/27 pass. Perf line: 5000 notes, median 267 ms, worst 347 ms, 5.9 MB |
| `npm run lint` | 0 errors, 2 warnings: `main.ts:23` command name contains the plugin name; `settings.ts:20` no `getSettingDefinitions()` (1.13+ API, so ignoring it is correct at minAppVersion 1.8.7) |
| Bundle | `main.js` contains only `require("obsidian")`. `events` is bundled, there are no Node builtins, no `innerHTML`, no inline styles, no `adapter`, and no `console.log` |
| Test vault | No `graph-export.json` exists, so the plugin has not been run in the app yet (see S4) |

**Counts:** 0 blockers, 4 should-fix, 9 nits, plus test gaps (T1–T6).

---

## Should-fix

### S1. Settings changes apply live, so a half-edited exclusion can be written to the file
`src/settings.ts:143` (also `:39-45`, `:119`, `:131`), `src/main.ts:63-66`, `src/main.ts:100`, `src/main.ts:122-130`

- **What's wrong:** Every `onChange` writes straight into `plugin.settings`. `saveSettings()` only sets `dirty`. Rebuilding "on settings-tab close" is meant to keep a half-typed exclusion out of the file (comment at `settings.ts:108`), but it does not. Any rebuild that runs while the tab is open uses the live, half-edited settings. Three things can start one:
  - a debounce timer that was already pending when the tab opened,
  - any vault or metadata event (sync, another plugin, a file created by a template),
  - `onExternalSettingsChange`.
- **Failure scenario:**
  1. Exclude is `Private`.
  2. The user edits a note, then opens settings within 2 s.
  3. In the Exclude box they backspace `Private` to `Privat` to retype it.
  4. The pending timer fires. `Privat` does not match `Private/…`, because the prefix match needs `Privat/`.
  5. `Private/Secret.md`, its edges and its unresolved links are written to the export, which sync or git may then copy elsewhere.

  The output-path box has the same problem: deleting characters inside `graph-export.json` passes through valid paths such as `graph-expor.json`, and each one is saved and can be written.
- **Fix:** Have the tab edit a draft copy and commit it in `hide()`, or have `rebuild()` read a `committed` snapshot that only `loadSettings()` and `settingsClosed()` update. Either way, `scheduleBuild` and `rebuild` must never see uncommitted values.

### S2. The plugin can overwrite a JSON file it did not write
`src/writer.ts:20-21`

- **What's wrong:** If the output path already holds a file, `writeExport` replaces its content without checking who wrote it.
- **Failure scenario:** The user sets the output path to `data/contacts.json`, an existing file (for example, one created by another tool). It is silently replaced on the next build, and the old content is lost.
- **Fix:** Before calling `process`, check that the existing content starts with `{"options":` and contains `"generator":"graph-export"` (or parse the header). If it doesn't, skip the write, `console.error`, and show a `Notice` once.

### S3. The rebuild command gives no feedback, and write failures only reach the console
`src/main.ts:24`, `src/main.ts:107`, `src/main.ts:111-114`

- **What's wrong:** "Rebuild graph export" does nothing visible in three cases:
  - "Write on this device" is off: it returns early without saying so.
  - Before layout ready.
  - A write fails, for example because `createFolder` rejects when a *file* sits where a folder is needed, or because `vault.create` throws "already exists" on a case-insensitive file system when the configured path differs from the existing file only in case. The only trace is `console.error`, repeated on every rebuild.
- **Failure scenario:** On a second device with writing turned off, the user runs the command and sees nothing happen. The same happens on a broken output path, and the file stays stale with no explanation.
- **Fix:** For the manual command, show a `Notice`: "Writing is turned off on this device", "Graph export written" or "unchanged", or "Graph export failed: <message>". For automatic builds, show a `Notice` once for each distinct error.

### S4. The Phase 1 done-when checks and the list-key log were not done in the app
`PLAN.md` §7, §8; `API-NOTES.md` implication 3

- **What's wrong:** The test vault has no `graph-export.json`, so the plugin has never run in Obsidian. API-NOTES asks for the real `FrontmatterLinkCache.key` form for list properties (`related` or `related.0`) to be logged once in the test vault. None of the §7 criteria have been checked by hand: update on edit, rename, delete and new note; no excluded notes; a byte-identical file when nothing changes.
- **Failure scenario:** The unit tests only exercise the fake cache. Possible real-app differences include:
  - the key format,
  - `original` on frontmatter links (S1 and the scrubbing both depend on it),
  - the `resolved`/`changed` firing order,
  - `vault.create` firing `create` for the output file.

  Any of these could break Phase 1 without a failing test.
- **Fix:** Run the §8 manual checklist in `graph-export-test-vault`, record the observed key form in API-NOTES, and attach the resulting `graph-export.json`.

---

## Nits

- **N1. One missing note can become several unresolved nodes.** `src/build.ts:152`. The key is the raw linkpath, so `[[Foo]]`, `[[foo]]` and `[[Foo.md]]` become three unresolved nodes, although Obsidian resolves all three to one note once it exists. Fix: strip a trailing `.md` from the key, and consider case-folding the key while keeping the first-seen spelling, in sorted source order, as the label.
- **N2. Creating the output folder costs one extra rebuild.** `src/main.ts:37`, `src/writer.ts:8`. `vault.createFolder` fires `vault.on('create')` for the folder path, and only `outputPath` is filtered. The result is one extra build that the hash check turns into a no-op, so there is no loop. Fix: also ignore the parent folders of `outputPath`, or ignore events while a write is in progress.
- **N3. The wait value has no upper bound.** `src/settings.ts:92-94`, `src/main.ts:100`. A value above 2³¹−1 makes `setTimeout` fire immediately. Fix: clamp it, for example to 0–600000.
- **N4. Loaded settings are not type-checked.** `src/main.ts:54-58`. A hand-edited or synced `data.json` with `"exclude": "Private"` (a string) makes `createScope` throw on `.map`, and every build then fails into `console.error`. Fix: coerce arrays, booleans and numbers to the right type, falling back to the defaults.
- **N5. A late layout-ready callback can register events that are never removed (PLAUSIBLE).** `src/main.ts:27-45`. If the plugin is unloaded before layout ready (a hot reload during startup), the callback still runs and registers events on an unloaded component, and those are never cleaned up. Fix: return early from the callback if `this._loaded` is false, or track a local `unloaded` flag.
- **N6. Every rebuild reads and hashes the whole output file.** `src/writer.ts:20`. That is about 6 MB of read, two full cyrb53 passes and a regex copy each time. Fix: keep the last written content hash in memory and read the file only when that is unknown (the first build) or the file's `mtime` changed. Comparing strings directly is also cheaper than hashing both.
- **N7. `getCache` is called twice per note.** `src/build.ts:102`, `:170`. Fix: reuse the first result.
- **N8. The command name repeats the plugin name.** `src/main.ts:23`. The lint warning is valid: the palette shows "Graph Export: Rebuild graph export". PLAN fixes this name, so the lead should decide. Suggestion: "Rebuild export file".
- **N9. Scrubbing can miss unquoted YAML links (PLAUSIBLE).** `src/build.ts:51-67`, `:105-114`. YAML parses an unquoted `- [[Secret]]` as a nested array `[["Secret"]]`. Obsidian then likely produces no `frontmatterLink` for it, so `hidden` stays empty and `copyProps` can still copy `Secret` into props. This only applies with copyProps on (default off). Fix: when scrubbing, also drop nested arrays whose single string resolves or matches into an excluded path, and add a test.

Also, after the output path changes, the old file stays behind. With attachments on, that old file becomes an attachment node, because only the current `outputPath` is filtered (`main.ts:124`). Mention this in the README or delete the old file. This is cosmetic.

---

## Coder's deviations: verdicts

| Deviation | Verdict |
|---|---|
| `subpaths` array on merged edges | **Keep.** Edges merge, so a sorted array is the only lossless form. It is deterministic (`build.ts:192`). |
| Header `device` omitted | **Keep.** There is no device-label setting, and a per-device value would make files from different devices differ for no reason. Update PLAN §3 to match. |
| Write check reads the existing file, ignoring `builtAt` | **Keep.** It avoids a rewrite on every startup. Add the in-memory cache (N6) and the ownership check (S2). |
| Links to excluded notes scrubbed from props, label and type | **Keep.** It matches §1, "removes everything about it". Tested. See N9. |
| Case-insensitive exclusion that also hides matching unresolved links | **Keep.** It fails safe for privacy, with the NFC fold as a bonus. |
| Vault `create`/`delete`, synced settings, rebuild on tab close | **Keep the events.** `create` is registered after layout ready, so there is no startup flood. **Change** the settings handling (S1): the "rebuild on close" protection is not real while settings are edited live. |
| esbuild 0.28, bundled `events` | **Keep.** Verified that the bundle requires only `obsidian`. |
| Perf: about 270 ms and 5.9 MB for 5000 notes | **Acceptable.** The generator makes about 50k edges (2 property and 8 body links per note), and each compact edge is about 110 B, mostly its 14-character key and two paths. The size is in line with the defaults. Real vaults usually have fewer links per note. Real `getFirstLinkpathDest` is slower than the fake's `Map`, so time it in the real 5k test vault. A main-thread block of a few hundred ms (more on mobile) after a 2 s pause is fine for Phase 1. |

## Verified correct (no action)

- `rel` derivation: `related`, `related.0` and `related.12` all become `related`, and `v1.note` is kept. Body links get `body`, embeds get `embed`, and the property filter applies to the derived rel.
- Resolution goes through `parseLinktext` then `getFirstLinkpathDest`. `[[#heading]]` becomes a self edge, and heading and block links collapse onto the note.
- Exclusion: excluded notes are never iterated, so their out-edges and unresolved links never appear. Edges into them are dropped by the `hasNode` check, and unresolved links into excluded paths are dropped too.
- Attachments: these are nodes only when turned on, and edges to them are dropped otherwise. Scope applies to them as well.
- Determinism: nodes and edges are sorted by code unit (no locale compares). `sortKeys` orders all attribute objects recursively. Map iteration feeds only sorted output. Edge-key collisions get a deterministic `-n` suffix, in sorted-id order.
- `contentHash` handles both compact and pretty output, and only the header's `builtAt` is replaced.
- Lifecycle:
  - Nothing runs before `onLayoutReady`.
  - All listeners use `registerEvent`.
  - The timer uses `window.setTimeout` and is cleared in `onunload`.
  - Writes are serialised through a promise queue that never rejects.
  - Events for the plugin's own output path are ignored, and the `.json` output is not indexed.
  - "Write on this device" uses `loadLocalStorage`/`saveLocalStorage` under a prefixed key, defaulting to on.
- Guidelines:
  - Settings headings use `setHeading()`, with no top-level or "settings" heading, and the text is in sentence case.
  - The code uses `this.app`, `createEl`, the Vault API with `process`, and `normalizePath`.
  - The manifest has `minAppVersion` 1.8.7 and `isDesktopOnly` false, and its description ends with a period.

## Test gaps

- **T1.** There are no tests for `writer.ts`: first create with nested folder creation, the no-op when only `builtAt` differs, and `process` when content changed. These need a small fake `Vault`.
- **T2.** There is no test for `validOutputPath`: `.obsidian/x.json`, `../x.json`, `x.JSON`, `a//b.json`, an empty string.
- **T3.** There are no lifecycle tests: debounce coalescing, own-output events ignored, no build when writing on this device is off, and no build with uncommitted settings (S1). This logic could be extracted from `main.ts` into a testable scheduler.
- **T4.** There is no test that an **include** list drops edges to notes outside it, or that an excluded attachment is dropped when attachments are on.
- **T5.** The determinism test only reorders top-level frontmatter keys. Add nested-object key order and the `keepSubpath` merge order across two source notes.
- **T6.** There is no test for property links with subpaths when `keepSubpath` is on, or for frontmatter links whose `original` differs from `[[link]]` (for example `[[s|Alias]]`).

---

# Round 2: re-review of the round 1 fixes (2026-12-18)

## Tool state

| Check | Result |
|---|---|
| Build | passes |
| Tests | 61/61 pass in 6 files. Perf: 5000 notes, median 323 ms, 5.9 MB |
| Lint | 0 errors, 1 warning (`getSettingDefinitions`, which correctly stays unused at 1.8.7) |
| Bundle | still requires only `obsidian` |

## Status of the round 1 items

| Item | Status | Notes |
|---|---|---|
| S1 live settings | **Resolved** | `rebuild()`, `waitMs()` and `outputPath()` all read `store.committed`. Only the tab reads `draft`. `commit()` runs synchronously in `hide()`, before the first `await`. Invalid intermediate output paths are discarded. A test covers a build with uncommitted settings. One new nit: R2-N1. |
| S2 foreign file | **Resolved** | The header regex is sound for compact and pretty output. Round 1 files have the same header, so the plugin still replaces its own older output. A foreign file now gives an error and a `Notice` instead of being overwritten. Edge case: R2-N2. |
| S3 feedback | **Resolved** | The manual command now gives a `Notice` when the plugin isn't ready, when writing is off on this device, and with the result: written, unchanged or failed. An automatic error is reported once per message. Small gap: R2-N3. |
| S4 in-app verification | **Not resolved** | The test vault still has no `graph-export.json`. API-NOTES still says the list-property key form is UNKNOWN. This is now the main thing left before Phase 1 can be called done. |
| N1 unresolved duplicates | **Resolved** | See R2-N4 for whether the label is stable. |
| N2 extra rebuild from folder creation | **Resolved** | `Scheduler.created` ignores the parent folders of the output path. Tested. |
| N3 wait value bound | **Resolved** | Clamped to 600000 in both the tab and `coerceSettings`. |
| N4 settings validation | **Resolved** | `coerceSettings` repairs wrong types. A lone exclusion string is kept, which fails safe. Tested. |
| N5 late layout-ready callback | **Resolved** | The `scheduler.stopped` guard skips it after unload. |
| N6 read on every build | **Resolved** | The writer caches content and mtime. See R2-N5 for when the cache could be stale. |
| N7 double `getCache` | **Resolved** | The `caches` Map is filled in sorted file order, so iteration stays deterministic. |
| N8 command name | **Resolved** | Renamed to "Rebuild export file", and the lint warning is gone. PLAN §4 line 146 still lists "Rebuild graph export"; the §0 amendment overrides it, but the line could be updated too. |
| N9 unquoted YAML | **Resolved** | `unquotedLink` handles the scalar form, list items, aliases and links containing a comma. Nested non-link data such as `[[1,2]]` is kept. Tested. Whether Obsidian really skips these as links is still unverified, but the code now covers both cases. |
| Old output left after a path change | **Not resolved** | Cosmetic. It is still not documented, and with attachments on the old file still becomes an attachment node. |
| T1 writer tests | **Resolved** | `tests/writer.test.ts`: create with folders, no-op when only `builtAt` differs, no read on a cache hit, read after an outside change, refusal of a foreign file. |
| T2 `validOutputPath` | **Resolved** | `tests/options.test.ts` |
| T3 lifecycle | **Partly resolved** | `Scheduler` is well covered. There is no test for the `main.ts` wiring: `settingsClosed` with `rebuildOnClose`, `setWritesHere`, `onExternalSettingsChange` while edits are pending, or `SettingsStore.discard`. |
| T4 include list and excluded attachment | **Resolved** | |
| T5 nested key order and subpath order | **Resolved** | |
| T6 property-link subpaths and alias scrub | **Resolved** | |

## Answers to the lead's questions

- **S1: can any build path see uncommitted settings?** No. The only reads of `draft` are in `settings.ts`. `onExternalSettingsChange` replaces `saved` and builds from it, while pending edits stay in `changes`. **If `hide()` is not called** (the app quits or is killed with the settings open, or Hot-Reload reloads the plugin while the tab is open), the edits are lost, because nothing is saved per keystroke any more. That is a safe failure, since nothing leaks, but it is a behaviour change from round 1 (R2-N1).
- **S2: is the foreign-file check sound?** Yes, for real files. It cannot be fooled by content inside `nodes`, which the test confirms. Earlier outputs of the plugin pass. Two limits:
  - an empty or BOM-prefixed file counts as foreign (R2-N2);
  - on a cache hit the header is not checked again. That is fine, because the cache only hits when the mtime matches the plugin's own write.
- **N1: is the result deterministic, and is the label stable?** It is deterministic: notes are processed in sorted path order, and links in fixed order within each note. The label is not stable under unrelated edits, though (R2-N4).
- **N6: can the content+mtime cache go stale?** Only in an unlikely case (R2-N5). Reading `file.stat` late errs on the safe side: it only causes an extra read.

## New nits

- **R2-N1. Edits are lost when the tab closes without `hide()`.** `src/settings.ts:102`, `src/settings-store.ts`.
  - **Scenario:** The user changes the exclude list, then Obsidian is quit, or Hot-Reload reloads the plugin, with settings still open. The change is gone. Nothing leaks.
  - **Fix:** Optionally call `settingsClosed()` from `onunload` too, or accept the loss and document it. Saving the draft to `data.json` per keystroke is not an option: sync would copy a half-typed exclusion to other devices, and they would build from it.
- **R2-N2. An empty or BOM-prefixed output file is treated as foreign.** `src/writer.ts:7`, `:41`.
  - **Scenario:** A sync conflict, an interrupted write or an iCloud placeholder leaves `graph-export.json` at 0 bytes, or an editor saves it with a BOM. Every build then fails with "not written by Graph Export" until the user deletes the file by hand.
  - **Fix:** Treat content whose trim is empty as replaceable, since there is nothing to lose. Allow an optional `\uFEFF` before `{`.
- **R2-N3. A recurring error is never reported again.** `src/scheduler.ts:21`, `:96-99`.
  - **Scenario:** A write fails ("no room"), recovers, and fails the same way days later. The second failure is silent, because `reported` is never cleared.
  - **Fix:** Call `this.reported.clear()` after a successful automatic build.
- **R2-N4. The unresolved label depends on the first source to link it.** `src/build.ts:171-175`.
  - **Scenario:** `Alpha.md` links `[[Foo]]` and `Beta.md` links `[[foo]]`. The label is `Foo`. Deleting the link in `Alpha.md` changes the label to `foo`, so the file changes for a reason unrelated to that node. The label can also differ depending on whether property links are turned on, since those are processed first.
  - **Fix:** Pick the label as the smallest spelling in code-unit order, or the most frequent spelling with the smallest as a tie-break. Then it depends only on the set of spellings, not on which note comes first.
- **R2-N5. The mtime cache can miss a rewrite in rare cases (PLAUSIBLE).** `src/writer.ts:37`.
  - **Scenario:** An outside tool rewrites the output with different content and the same `stat.mtime`. Two ways this can happen:
    - the file system stores mtime coarsely (FAT or exFAT at 2 s, some Android or network storage), and the rewrite lands within the same tick as the plugin's write;
    - a sync tool preserves the remote mtime and it happens to match.

    The writer then returns `unchanged`, and the wrong content stays until the graph changes.
  - **Fix:** Also store and compare `stat.size`. It is cheap, and makes an undetected rewrite much less likely.

---

# Phase 2 review: CLI queries (2026-12-18, working tree against 72b4f7b)

## Tool state

| Check | Result |
|---|---|
| Build | passes |
| Tests | 89/89 pass in 7 files |
| Lint | 0 errors, 1 warning (the known `getSettingDefinitions` one) |
| Bundle | `main.js` contains no runtime reference to `CliFlags` or `CliHandler`. The type imports are elided, and only the `registerCliHandler` property access remains |
| In app | Ran on 1.15.1 against `graph-export-test-vault` |

The in-app probes returned the following.

| Command | Output |
|---|---|
| `schema` | `{"ok":true,...}` with counts matching the export |
| `neighbours path=Private/Secret` | `Unknown note: Private/Secret` |
| `neighbours path=nope` | `Unknown note: nope`, the same message as an excluded note |
| `path from=Home to=projects/alpha.MD dir=both` | resolves, so case and `.md` are handled |
| `path from=Home` | the CLI's own plain-text `Error: Missing required parameter`, as documented |
| `schema extra=1` | `Unknown flag: extra` |
| `neighbours path` (bare) | `Unknown note: true` |
| `neighbours path=Home constructor=1` | **accepted** (P2-N1) |
| `help graph-export:path` | correct |

**Counts:** 0 blockers, 1 should-fix, 6 nits, plus test gaps.

## Verified correct

- **BFS:** it starts from `start` and stops once the goal has a predecessor, so the first route found is a shortest one.
  - `from == to` gives `[start]` with no edges. Self-loops are skipped (`cameFrom.has`), and `dir=both` removes duplicate self-loop edges by edge key.
  - With parallel edges, the reported edge is the first by `(to, rel, edgeKey)`, so it is deterministic.
  - The rel filter applies per edge. `dir` is validated: in, out or both for `neighbours`; out or both for `path`.
  - The predecessor map stores edge keys, so the route's edges and rels are exact.
- **neighbours:** the node itself is never listed as its own neighbour, but a self-link appears once among the edges. Nodes and edges are sorted.
- **schema:** comes from `summarise`, the same function that writes the export header. A test checks it against the header.
- **Privacy:**
  - Queries only see the graph from `build()`, so excluded notes and edges into or out of them never exist there.
  - `findNode` gives the same error for a missing note and an excluded one.
  - Error messages only echo the user's input.
  - An excluded note can't be an intermediate hop in a path.
- **Graph source:**
  - The cached graph is set to null by `markDirty`. That covers file events, settings commits on close, and sync changes to `data.json`.
  - It is also set to null by every `resolved` event.
  - The output file and its parent folders don't set it to null, which is correct.
  - A rebuild on demand doesn't write and doesn't touch `dirty`, so a pending write still runs.
  - Queries work when this device doesn't write: **verified in the app after the device.ts fix** (re-run by coder). writesHere() returned false, `neighbours` showed the new edge, and the export's mtime did not change. The earlier `[[Writes Off Probe]]` evidence from before the fix did not count.
  - `rebuild()` builds synchronously before its first `await`, so an invalidation during the write can't be overwritten by a stale graph.
- **Phase 1 is unchanged.** Splitting out `buildGraph()` doesn't touch the writer, so the no-op check and the Notices are as before. `summarise` gives the same header. It is iterated in a different order, but `sortKeys` fixes the order, and the Phase 1 determinism tests still pass.
- **Handlers:**
  - They are synchronous and wrapped in try/catch, including errors from `graph()` (tested).
  - They always return `JSON.stringify` of `{ok,data}` or `{ok,error}`.
  - `rel=` and `dir=` reject bare `true` and empty values.
- **Feature detection:** `typeof this.registerCliHandler !== 'function'` returns early on apps older than 1.12.2, before anything else is touched. It is called as a method on `this`, so the binding is correct. Keeping `minAppVersion` 1.8.7 (`manifest.json`, `versions.json`) is consistent with that.

## Should-fix

### P2-S1. If CLI registration throws, the whole plugin, export included, fails to load (PLAUSIBLE trigger)
`src/main.ts:62`, `src/main.ts:111-124`

- **What's wrong:** `registerQueries()` runs inside `onload` before `onLayoutReady` is registered. `registerCliHandler` throws `Command "…" is already registered` for a duplicate id (API-NOTES P1, confirmed by a probe). An exception there aborts `onload`: the listeners are never registered and the export never builds. That breaks the requirement that the export keeps working whatever happens to the CLI.
- **Failure scenarios:**
  - another plugin, or a leftover handler from an earlier load (for example after a hot reload that didn't clean up), already holds `graph-export:path`;
  - a future app version changes the method's contract.
- **Fix:** Wrap each `registerCliHandler` call in try/catch, `console.error` the failure, and continue. Optionally, move `registerQueries()` after the `onLayoutReady` registration.

## Nits

- **P2-N1. Some undeclared flags get through the unknown-flag check.** `src/cli.ts:64`. The check uses `k in flags`, which includes keys on the object prototype. Confirmed in the app: `neighbours path=Home constructor=1` and `… toString` succeed instead of failing with "Unknown flag". (`schema` is not affected, because its flags are `null`.) Fix: `Object.prototype.hasOwnProperty.call(flags, k)`, plus a test.
- **P2-N2. A bare `path` searches for a note called "true".** `src/cli.ts:22-26`. The CLI's required check is satisfied by `'true'`, so the user sees "Unknown note: true" instead of "Missing value for path". This is deliberate, because a note may be named `true`. Fix: if the value is `'true'` and `findNode` finds nothing, report "Missing value for <flag>".
- **P2-N3. Queries need the full vault path.** `src/query.ts:22-32`. In the app, `path=Ada Lovelace` returns "Unknown note" although `People/Ada Lovelace.md` exists. Users and agents will expect link-style names. Fix: if there is no path match, fall back to the unique node whose basename matches, without `.md` and ignoring case. If several match, return an "Ambiguous" error listing them, so excluded notes are never consulted. Alternatively, document that full paths are needed.
- **P2-N4. An unknown or miscased `rel` silently gives empty results.** `src/cli.ts:28-37`. `rel=Related` or a typo returns `data: null` ("no path") or no edges, which looks like a real answer. Fix: error with `Unknown rel: X` when a rel isn't in `summarise(graph).edgeRels`. That set is public in the schema, so this leaks nothing.
- **P2-N5. `path dir=both` can route through unresolved nodes and attachments.** `src/query.ts:90-110`. "Home → unresolved:x ← B" counts as a path, which is technically right but often not what is meant. Fix: document it, or skip `unresolved: true` nodes as intermediate hops by default, with a flag to allow them.
- **P2-N6. Existence of an excluded note can be inferred (pre-existing, Phase 1 too).** Suppose an included note links `[[X]]`. If X is excluded, neither an edge nor an `unresolved:x` node appears. If X doesn't exist, `unresolved:x` does appear. So `neighbours path=unresolved:x` returning "Unknown note" tells someone who can read the linking note that X exists but is hidden. Anyone with CLI access can usually read the vault anyway. Fix: none needed for v1; mention it in the README's Exclusion section.

## Test gaps

- **P2-T1.** There is no test for the caching in `main.ts`: the graph is reused between queries; it is rebuilt after `markDirty` or `resolved`; a query works with writing off and does not write; and a query doesn't clear the scheduler's `dirty` flag. This could be extracted into a small `GraphCache` with an injected build function.
- **P2-T2.** There is no test for feature detection: a host without `registerCliHandler`, and one whose `registerCliHandler` throws (P2-S1).
- **P2-T3.** Several cases are missing: prototype-key flags (P2-N1); bare `path` (P2-N2); a leading `/` and NFD input to `findNode`; which edge `path` reports when parallel edges exist; and `dir=both` through an unresolved node (P2-N5).

---

# Phase 2 round 2: re-review of the fixes (2026-12-18)

## Tool state

| Check | Result |
|---|---|
| Build | passes |
| Tests | 101/101 pass |
| Lint | 0 errors, 1 warning (the known one) |
| In app (1.15.1, test vault) | `path="Ada Lovelace"` resolves to `People/Ada Lovelace.md`. `path=Secret` (excluded) and `path=Nobody` (missing) both give `Unknown note: …`. `toString` is rejected as an unknown flag. `rel=Body` gives an error listing the known rels. |

## Status of the Phase 2 items

| Item | Status | Notes |
|---|---|---|
| P2-S1 registration failure kills onload | **Resolved** | `registerCommands` (`src/cli.ts:138-151`) wraps each call in try/catch and logs the failure. Tested. |
| P2-N1 prototype-key flags | **Resolved** | Uses a `Set` of declared names (`cli.ts:73`). Tested and confirmed in the app. |
| P2-N2 bare `path` | **Resolved** | Gives "path needs a value". **Known limitation:** a note whose name is literally `true` can no longer be given as `path=true`, because a bare flag also arrives as the string `'true'`. The workaround `path=true.md` works, since only the exact string `'true'` is rejected. Add one line about this to the README. |
| P2-N3 link-style names | **Resolved** | See R2-P1 for one nit. Privacy check: `findNode` (`src/query.ts:37-40`) accepts the resolved path only if the node is in the graph. A link name that resolves to an excluded note gives the same `Unknown note: <input>` as a name that resolves to nothing. Tested (`link names`) and confirmed in the app. |
| P2-N4 unknown rel | **Resolved** | Error that lists the known rels. These come from the built graph, which is already public in `schema`, so this leaks nothing. Tested. |
| P2-N5 routes through unresolved nodes | **Mostly resolved** | Unresolved nodes are no longer intermediate hops, though they can still be the start or the end. Tested. With `dir=both`, **attachment nodes** can still be a step: `A → img.png ← B` (attachments on). README line: "never goes through an unresolved note". This is a minor nit: either skip `attachment: true` nodes as intermediate hops too, or document it. |
| P2-N6 inferring an excluded note exists | **Resolved** | Documented in the README. |
| P2-T1 cache wiring | **Mostly resolved** | `GraphCache` is unit-tested, and the scheduler's invalidation is tested separately. Nothing tests main.ts connecting the two, but that wiring is one line (`main.ts:29`) and was checked by reading. |
| P2-T2 feature detection and throwing registration | **Resolved** | |
| P2-T3 edge cases | **Partly resolved** | Prototype flags, bare `path`/`from`/`dir`, and a miscased rel are now tested. Still untested: a leading `/` or NFD input to `findNode`, and which edge `path` reports when there are parallel edges. Low priority. |

No regressions found. `rebuild()` now uses `graphs.refresh()`, which keeps Phase 1 behaviour, and a failed build leaves the cache empty.

## New nit

- **R2-P1. An excluded note can shadow an included note of the same name.** `src/query.ts:37-38`, `src/main.ts:96-97`.
  - **Scenario:** `Private/Secret.md` (excluded) and `Public/Secret.md` (included) both exist, and `getFirstLinkpathDest('Secret', '')` prefers the excluded one. `neighbours path=Secret` then returns "Unknown note: Secret". Delete the excluded note and the same query succeeds. So the answer depends on a hidden note, which is a small existence oracle (the same class as P2-N6), and the query fails although an included match exists.
  - **Fix:** If the resolved path is not in the graph, fall back to the unique graph node whose basename (without `.md`, ignoring case) equals the input. If several match, give an "Ambiguous" error that lists only graph nodes. The result then no longer depends on excluded notes.

---

# Phase 3 review: graph view in Bases (2026-12-18, working tree against 871e161)

## Tool state

| Check | Result |
|---|---|
| Build | passes |
| Tests | 118/118 pass. The layout test reports 3000 nodes in 1170 ms |
| Lint | 0 errors, 1 warning (the known one) |
| Bundle | `main.js` is 194,045 B, 49,964 B gzipped |
| In app (1.15.1, `graph-export-test-vault` only) | The re-enable test below. No files were edited |

`extends Ft.BasesView` sits inside the factory function in the bundle, as intended.

**Counts:** 0 blockers, 3 should-fix, 6 nits, plus test gaps.

## The two grey dots in `graph-unresolved-hover.png`

With Home ("Start page") hovered, the hover reducer greys and unlabels every node that is not adjacent to Home (`view.ts:162-164`). It also hides every edge not touching Home (`view.ts:170-172`). The two dots are:

1. **`Private/Secret.md`** (top right, at the same position as the labelled "Secret" in `graph-default.png`). The base's filter (`file.ext == "md"`) lists it, so it is drawn as an entry. It is excluded, so the graph has no node for it, and it gets no edges and no neighbours. The fallback label is its basename, not the alias "Hidden alias". This is correct per PLAN and the README.
2. **`unresolved:leaf`** (centre). `Projects/Alpha.md` has `related: [[Leaf]]`, and with "Show unresolved links" on it appears as a one-hop unresolved node of Alpha. Its only edge (Alpha → Leaf) is hidden during the hover because it doesn't touch Home, so it looks detached. This is correct. It is a different node from `unresolved:projects/sub/deep/leaf`, Home's markdown link, because the link paths differ.

Both are correct. Secret's `[[Only In Secret]]` correctly does not appear.

## Verified correct

- **Feature detection:**
  - `registerView` checks `typeof registerBasesView`, and calls the `registration()` thunk, and so `createGraphViewClass`, only after that check.
  - A `false` return (Bases off) is ignored without logging, and the README tells the user to reload.
  - A throw is caught.
  - Disabling `no-unsupported-api` is scoped to `src/view.ts` alone, and everything in that file runs only behind the check, so the scope is safe. `main.ts` reaches it only through `registerView`.
  - **But see P3-S1:** a module-scope reference in sigma runs on every app version.
- **Lifecycle:**
  - `destroy()` clears the timer, disconnects the `ResizeObserver`, unsubscribes from `GraphCache`, calls `sigma.kill()`, removes the DOM and leaves `views`. It is idempotent.
  - It runs from the view's `onunload` and, for every live view, from `Plugin.onunload`.
  - A destroyed view ignores later `onDataUpdated` calls.
- **Privacy:**
  - An excluded entry is a lone node: `displayGraph` only walks edges from nodes the graph holds, so it has no edges and no neighbours. The neighbour pass starts only from graph nodes, so excluded notes can never be neighbours.
  - The rel filter applies both to finding neighbours and to edges.
  - Neighbours are one hop and drawn dimmed. Unresolved nodes appear only with their own toggle.
  - Clicking an unresolved node does nothing, so it never creates a note.
- **Determinism:** nodes and edges are sorted, seeds come from `cyrb53(key)`, and `inferSettings` and FA2 are deterministic for an ordered input (tested).
- **Diff key:** sorted paths, the options and the graph version. A layout runs again only when the `shown` display JSON changes, so an on-demand build followed by the scheduled refresh does not lay out twice.
- **Guidelines:** the plugin's own code sets no inline styles; sigma's canvases set their own. Colours come through the swatch classes, with no `innerHTML`, and errors only go to `console.error`. Option defaults are applied in `viewOptions`, because Bases doesn't apply them.
- **Bundle:** about 194 KB (50 KB gzipped). That matches API-NOTES P4: graphology 67.5 KB, sigma 3 +91.5 KB, FA2 +10.7 KB, plus the plugin itself. This is reasonable for a WebGL graph view. Sigma 4 would have added about 300 KB more.

## Should-fix

### P3-S1. sigma reads `WebGL2RenderingContext` when `main.js` loads, on every app version
`src/view.ts:3`; bundled from `node_modules/sigma/dist/index-*.js:143-145`

- **What's wrong:** At module scope, sigma 3 evaluates `var SIZE_FACTOR_PER_ATTRIBUTE_TYPE = _defineProperty({}, WebGL2RenderingContext.BOOL, …)`. In the built `main.js` it sits at brace depth 0, so it runs when the plugin loads. That happens on every app, including pre-1.10 apps and apps with Bases turned off. Keeping the class definition lazy doesn't help, because the `import Sigma from 'sigma'` is eager.
- **Failure scenario:** On any WebView without a `WebGL2RenderingContext` global (for example, Safari/WKWebView before iOS 15, or a locked-down Android WebView), `main.js` throws `ReferenceError` while loading. The whole plugin fails, including the Phase 1 export and the Phase 2 CLI. That breaks the rule that the plugin must load where the view can't run. API-NOTES P3's "sigma 3 falls back to `webgl`" covers creating the context, not this global. **PLAUSIBLE**, because it depends on which OS versions Obsidian mobile supports; it can't happen on desktop Electron.
- **Fix:** Load sigma lazily:
  - In `createGraphViewClass`, use `const { default: Sigma } = require('sigma') as typeof import('sigma')` instead of the top-level import. esbuild then wraps the bundled CJS module in a lazy `__commonJS` initialiser.
  - Register the view only if `typeof WebGL2RenderingContext !== 'undefined'`.
  - Then check with `grep` that `WebGL2RenderingContext.BOOL` sits inside a wrapper function in `main.js`.
  - Add a test that importing `main`/`view` in a context without `WebGL2RenderingContext` doesn't throw.

### P3-S2. Every change re-runs the full layout on the main thread, from scratch
`src/view.ts:128-130`, `src/layout.ts:14-27`, `src/view-model.ts:4`

- **What's wrong:** Whenever the display changes, for example one link added in one note, `layOut` re-seeds every node from its hash and runs the full FA2 again.
- **Measured** (synchronous `fa2.assign`, this machine):

  | Nodes | Iterations | Method | Time |
  |---|---|---|---|
  | 1000 | 150 | exact | 471 ms |
  | 1001 | 50 | exact | 165 ms |
  | 2000 | 50 | exact | 584 ms |
  | 2001 | 50 | Barnes-Hut | 875 ms |
  | 3000 (test) | 50 | Barnes-Hut | 1170 ms |

  The cost is uneven: it jumps at 1000 and at 2000 nodes.
- **Failure scenario:** A 2,500-note base is open while the user writes. Each time a link is added or removed, the app freezes for about 1 s on desktop, and probably 3–5× longer on mobile. Every node also jumps to a new position, because the layout starts over instead of continuing from the current picture.
- **Fix:**
  1. Seed nodes already on screen from the current sigma graph's x/y. Only new nodes get the hash seed. Run few iterations (about 20–30) for an incremental change, and the full count only on first draw or when more than about 20% of nodes are new.
  2. Scale iterations to a time budget, e.g. `iterations = clamp(round(1.5e8 / n²), 20, 150)` for exact mode, instead of the 1000-node step.
  3. Lower the cap on mobile (`Platform.isMobile` → about 1000).

  The 3000 cap itself is acceptable on desktop for a first draw. The repeated relayouts are the real problem.

### P3-S3. An open view doubles the full graph builds, and a stale cache makes cheap updates expensive
`src/view.ts:66-68`, `src/view.ts:81-84`, `src/view.ts:106-109`, `src/graph-cache.ts:20-22`

- **What's wrong:** `draw()` calls `host.graphs.get()` before comparing inputs. After any edit, `markDirty` invalidates the cache. The next `onDataUpdated` comes about 0.5–2.5 s after the write, and Bases also sends it on active-leaf changes and pane splits. That call schedules a render in 50 ms, overriding the view's `waitMs + 100` timer, and the render builds the whole graph on demand. About 2 s later the scheduler's `rebuild()` builds it again. So with an open graph base, every edit costs two full builds (about 300 ms each at 5k notes) instead of one. Merely switching panes while the cache is stale also triggers a build.
- **Failure scenario:** In a 5,000-note vault with a graph base open, typing produces an extra main-thread stall of about 300 ms after each pause, and a pane switch during the debounce window adds another.
- **Fix:** Make the scheduler the only builder while it is running: have it refresh `GraphCache` on its timer even when "Write on this device" is off (build without writing). Views then draw from the last graph (`GraphCache.peek()`) and wait for `fresh`. They build on demand only when there is no graph at all, as the CLI still may.

## Nits

- **P3-N1. Re-enabling the plugin leaves an open base blank. A cheap public-API fix works (tested).** `src/main.ts` `registerGraphView`.
  - **Test** (in the app, test vault): disable then enable the plugin, and the open `Graph.base` has 0 canvases.
    - `leaf.setViewState(leaf.getViewState())` does **not** help: still 0.
    - `await leaf.setViewState({ type: 'empty' }); await leaf.setViewState(saved)` for each `getLeavesOfType('bases')` leaf **restores the graph** (7 canvases).
  - **Fix:** In `onload`, if `this.app.workspace.layoutReady` is already true (the plugin was enabled after startup) and registration returned true, run that swap for each `bases` leaf. Optionally limit it to leaves whose current view type is `graph-export-graph`. It costs one flicker per open base. Bases embedded in notes are not leaves and still need reopening, so keep the README note for those.
- **P3-N2. The `css-change` listener outlives a destroyed view after the plugin is disabled.** `src/view.ts:59`. It is registered with the view's `registerEvent`, but Obsidian doesn't unload the view when the plugin is disabled (API-NOTES Implication 3). `destroy()` doesn't remove it, so the closure stays attached to the workspace until the base is closed, and each theme change calls `restyle()` on a dead view. That is harmless, because `sigma` is null, but it is a small leak. **Fix:** store the `EventRef` and call `this.app.workspace.offref(ref)` in `destroy()`, or check `destroyed` in `restyle`.
- **P3-N3. Clicking can create a note, and paths containing `#` open the wrong note.** `src/view.ts:180-184`.
  - `openLinkText(path, '')` treats `#` and `^` in a file name as a subpath. A file named `C# notes.md` opens or creates `C`.
  - Since 1.16, `openLinkText` on a missing target **creates a note** (API-NOTES §7). A neighbour deleted less than `waitMs + 100` ms ago is still drawn, and clicking it recreates it.
  - **Fix:** `const file = this.app.vault.getFileByPath(node); if (file) void this.app.workspace.getLeaf(Keymap.isModEvent(event.original)).openFile(file);`
- **P3-N4. The "too many" message is misleading when neighbours push the count over the cap.** `src/view.ts:119-124`, `view-model.ts:86`. A 1,200-entry base with neighbours that reach 3,400 says "3400 notes is too many… Filter the base to 3000 or fewer". Filtering to 2,900 entries doesn't help. **Fix:** when `entries.size ≤ max`, say that neighbours or unresolved nodes exceed the limit and suggest turning them off.
- **P3-N5. An unknown rel in the view options gives an empty-looking graph with no hint.** `src/view-model.ts:73-74`. A rel typo such as `Related` leaves only isolated nodes. **Fix:** show a short message listing the unknown rels, using the known set from `summarise(graph).edgeRels`, as the CLI does.
- **P3-N6. Edges between two neighbours are drawn.** `src/view-model.ts:99-105` loops over all shown nodes, so with "neighbours" on, links between two notes outside the filter appear. This is not a privacy problem, because excluded notes are never shown, but it goes beyond the one hop the README describes. Either document it, or only draw edges that have at least one end in the entries.

## Test gaps

- **P3-T1.** The view class (`view.ts`) has no tests:
  - the `destroy()` order and idempotence;
  - that `onDataUpdated` after `destroy` does nothing;
  - that `graphChanged('fresh')` renders with no relayout when the display is unchanged;
  - `showMessage` and the re-creation of sigma after a too-large state.

  A fake `BasesView` base plus a stubbed sigma would cover these.
- **P3-T2.** There is no test that loading the module works without `WebGL2RenderingContext` (P3-S1).
- **P3-T3.** There is no test of the build count with an open view (P3-S3), and no test that `Plugin.onunload` destroys all tracked views.
- **P3-T4.** The layout timing test has no upper bound. Asserting a generous ceiling would turn a future performance regression into a failing test.

---

# Phase 3 round 2: re-review of the fixes (2026-12-18)

## Tool state

| Check | Result |
|---|---|
| `npm run build` | passes, including `scripts/check-load.mjs` |
| Tests | 122/122 pass |
| Lint | 0 errors, 1 warning (the known one) |
| `WebGL2RenderingContext.BOOL` in `main.js` | now inside a wrapper (brace depth 1, was 0) |
| In app (1.15.1, test vault) | disable then enable the plugin, and the open `Graph.base` comes back by itself with 7 canvases. Leaf state is `{"file":"Graph.base","viewName":"Graph"}` |

## Status of the Phase 3 items

| Item | Status | Notes |
|---|---|---|
| P3-S1 WebGL2 global read at load | **Resolved** | `src/load-sigma.ts` is the only module that loads sigma at runtime. `view.ts` and `load-sigma.ts` import it with `import type` only. Nothing else imports `sigma`, and graphology and FA2 don't depend on it. So no other import path can evaluate it at load. |
| P3-S2 full relayout on every change | **Partly resolved, with a regression** | Positions are reused, new nodes start beside their links, existing nodes are held with `fixed`, and the iterations scale with size. The mobile cap is 1000. **New bug R3-S1** below. Also R3-N2. |
| P3-S3 double builds | **Resolved** | See "Is the shared build race-free?" below. One nit, R3-N1. |
| P3-N1 blank after re-enable | **Resolved** | Limited to our views (see the questions below). Verified in the app. |
| P3-N2 `css-change` listener leak | **Resolved** | `offref` in `stops`. |
| P3-N3 click via `openLinkText` | **Resolved** | `getFileByPath` then `getLeaf(mod).openFile`. A missing file does nothing. |
| P3-N4 "too many" message | **Resolved** | `tooLargeMessage` tells the two cases apart. |
| P3-N5 unknown rel | **Resolved** | Shows "No links of type: …". |
| P3-N6 edges between two neighbours | **Resolved** | An edge needs at least one entry as an end (`view-model.ts:119`). |
| P3-T1 view-class tests | **Not resolved** | Skipped by the coder. |
| P3-T2 load without WebGL2 | **Resolved** | Runs on every `npm run build`. |
| P3-T3 build count, `onunload` destroying views | **Partly resolved** | Shared-build logic is tested through `GraphCache.forView` with `Scheduler.pending`. The `onunload` test was skipped. |
| P3-T4 layout time ceiling | **Resolved** | `toBeLessThan(10_000)`. The run took 913–1771 ms depending on machine load. |

## Answers to the lead's questions

- **Does `check-load.mjs` reproduce the original failure?** Yes. I bundled a one-line entry that imports `sigma` statically, as the round 1 code did, and ran the script on it. It fails with `ReferenceError: WebGL2RenderingContext is not defined`. The current `main.js` passes. The script's `obsidian` stub also hides `BasesView`, so it covers apps older than 1.10. Any other `require` throws, so a new external would be caught too. It only evaluates the module and doesn't run `onload`, which is enough for this failure.
- **Can the lazy `require` still be pulled in at load?** No. The only runtime reference is in `loadSigma()`, which is called only from `createSigma`. That needs a drawn view, so app 1.10 or later with Bases on and a base open.
- **Is the re-enable fix limited to our Graph views?** Yes:
  - It runs only when the plugin was enabled after layout ready and the registration succeeded.
  - For each `bases` leaf, it parses the `.base` YAML and acts only if the view named by `state.viewName`, or the first view when there is no name, has `type: graph-export-graph`.
  - Bad YAML is caught for each leaf.
  - Table views are left alone.

  Bases embedded in notes are not leaves and still need reopening, which the README says.
- **Is the shared build race-free?** Yes, for the cases that matter:
  - `pending` is true while the scheduler's timer is set or a run is queued.
  - `queued--` happens at the start of the run, and `rebuild()` calls `graphs.refresh()` synchronously before its first `await`. So there is no window where `pending` is false and the cache is still stale before the scheduled build.
  - A view mounted while a build is pending draws the last graph, or nothing if there is none yet, and redraws on `fresh`.
  - With writing off, the run calls `refreshViews`, which builds only if a view is open.
  - A view mounted when nothing is pending builds on demand once. The cache is shared across views.

## New issues

### R3-S1 (should-fix, regression). Reusing positions copies all old attributes, so labels and kinds go stale and nodes can stay fixed for good
`src/view.ts:146-149`, `src/layout.ts:36-39`

- **What's wrong:** `previous(key)` returns `current.getNodeAttributes(key)`, the whole attribute object (`label`, `kind`, `x`, `y`, `size`, `fixed`), cast to `Point`. `layOut` spreads it **after** the new values: `{ label, kind, ...(at ?? seed(key)) }`. So:
  - a node keeps its **old label** after the alias changes;
  - it keeps its **old kind** when a neighbour becomes an entry, staying dimmed;
  - it keeps **`fixed: true`** from a settled run, so later full relayouts (more than 20% new nodes) never move it again.
- **Reproduced** with the bundled `layOut`:
  - Second draw with `a.md` relabelled "A renamed" and `b.md` changed from neighbour to entry: the result still has `label:"A"` and `kind:"neighbour"`.
  - After a settled run (10 nodes, then 11), a full relayout at 20 nodes leaves `n0.fixed === true` with an unchanged x.
- **Failure scenario:** The user edits a note's alias, and the graph keeps showing the old name until the base is reopened. Or they widen the base's filter so a dimmed neighbour becomes an entry, and it stays dimmed.
- **Fix:** In `view.ts`, pass only the coordinates: `(key) => current?.hasNode(key) ? { x: current.getNodeAttribute(key, 'x'), y: current.getNodeAttribute(key, 'y') } : undefined`. In `layOut`, also put `label` and `kind` after the spread, or build the object explicitly. Extend the "keeps drawn nodes in place" test to change a label and a kind, and to check that `fixed` is not carried over.

### R3-N1 (nit). If the scheduled build fails, a view can stay blank or stale with no message
`src/graph-cache.ts:29-31`, `src/view.ts:123-125`

- **What's wrong:** While `pending`, `forView` returns the last graph, or `null` before the first one, and the view waits for `fresh`. If `rebuild()` throws inside `graphs.refresh()` (for example, a build error), no `fresh` is sent.
- **Failure scenario:** On first open after enabling the plugin, the graph area stays empty until the next vault change. The scheduler's Notice reports the error, but the view doesn't.
- **Fix:** Emit an `error` event (or `fresh` with the old graph) from a failed `refresh`, and have the view fall back to `get()` or show "The graph could not be built".

### R3-N2 (nit). The iteration formula is tuned for exact FA2 and gives few iterations above 2000 nodes
`src/layout.ts:22-23`

- **What's wrong:** `1.5e8 / n²` assumes the cost per iteration is n². Above 2000 nodes, `inferSettings` turns on Barnes-Hut, which costs about n log n, so 3000 nodes get the 20-iteration floor (in round 1 it was 50). A first draw at that size may look unsettled.
- **Fix:** When `order > 2000`, use a separate budget, for example about 50 iterations. Check visually on the 5k test vault.

---

# Phase 4 review: CSV, GraphML and GEXF (2026-12-18, working tree against 1a57452)

## Tool state

| Check | Result |
|---|---|
| `npm run build` | passes, including check-load |
| Tests | 138/138 pass |
| Lint | 0 errors, 1 warning (the known one) |
| `npm run validate:formats` | `tokens.graphml`, `tokens.gexf` and `graph-export.gexf` validate against their XSDs. networkx 3.6.1 loads GraphML, GEXF, CSV and JSON with 4 nodes and 5 edges each |

The API-NOTES expectations for networkx hold. The Gephi ones are still INFERRED, since Gephi isn't installed.

**In-app test** (`graph-export-test-vault`, turned off again afterwards):
- I turned CSV, GraphML and GEXF on; all four new files were written.
- `grep -i "secret|private|hidden alias"` over all five files found nothing.
- A forced rebuild left all mtimes unchanged, so the no-op write works for each file.
- I then turned the formats off again and moved the four new files to the trash. `data.json` again shows `formatCsv/Graphml/Gexf: false`.

The Phase 3 regression R3-S1 (stale label and kind, sticky `fixed`) is **fixed** at HEAD: `layOut` now copies only `x`/`y` (`src/layout.ts:42-44`).

**Counts:** 0 blockers, 0 should-fix, 6 nits, plus test gaps.

## Verified correct

- **XML escaping** (`src/export-common.ts:62-85`):
  - `&<>"` are escaped everywhere. Attributes also get `&#9;`, `&#10;` and `&#13;`. Element content keeps a raw tab or LF and escapes CR (`&#13;`), so a CR survives parsing.
  - C0 controls other than tab, LF and CR, plus U+FFFE and U+FFFF, are removed.
  - `\p{Surrogate}` with the `u` flag matches only lone surrogates, which become U+FFFD; valid pairs, such as emoji, are kept (tested).
  - Values are only ever in double-quoted attributes or in text, so `'` needs no escape.
- **CSV:**
  - Fields are quoted when they contain `"`, `,`, CR or LF, or have a leading or trailing space, with inner quotes doubled.
  - Absent values are empty and unquoted; an empty string is `""`.
  - LF line endings, no BOM, the header first, and lone surrogates become U+FFFD.
  - `props` and `subpaths` are `JSON.stringify(sortKeys(…))` and are quoted correctly (tested).
- **Graph shape:**
  - Parallel edges stay separate in every format: each has its own GraphML and GEXF `id`, GEXF `kind=rel`, and its own CSV row distinguished by `rel`.
  - Self-loops and unresolved nodes (`unresolved=true`) are written.
  - `unresolved=false` is written explicitly. A missing `type` is left out.
- **Determinism:**
  - Rows are sorted by node and edge key, and the schema is a fixed list.
  - There are no timestamps in the XML or CSV, so `comparable` is the identity for them; JSON keeps `withoutBuiltAt`.
  - The mtime+size cache is kept per path.
  - Confirmed in the app: no rewrites when nothing changed.
- **The five files together:**
  - `writeAll` tries every file and collects failures into one error, so a foreign or unwritable file doesn't block the others.
  - `content()` is lazy, so formats that are off cost nothing.
  - Every possible output path, on or off, is filtered out of the graph (`main.ts`) and ignored by `Scheduler.changed` and `created`.
  - At least one format is always on: in `coerceSettings`, in the toggle (Notice plus switching it back on), and in `outputFiles` as a fallback.
- **Foreign-file checks:**
  - JSON: unchanged.
  - GraphML: `<!-- generator: graph-export -->` directly after the XML declaration.
  - GEXF: `<meta><creator>graph-export</creator>` as the first child.
  - CSV: the exact header row, with CRLF accepted.
  - A blank file or a leading BOM is handled (round 1 R2-N2 is now fixed).
  - None of the checks can reject our own current output; there was no older CSV, GraphML or GEXF output to stay compatible with.
  - Someone else's file would pass only if it carried our exact marker or header.
- **Privacy:** every format is written from the same `build()` graph.
  - Excluded notes, edges into or out of them, and their unresolved links can't appear.
  - `props` are the N9-scrubbed values.
  - My check with excluded links in props (quoted and unquoted YAML with an alias), `copyProps: all` and `keepSubpath` found no `private`, `secret` or `Alias` in any of the five outputs. The app check matched.
- **Performance** (5,000 notes as in the timing test, all formats on, bundled `outputFiles`):

  | Step | Time |
  |---|---|
  | Build | ~140–190 ms |
  | Generating all five strings | **~430 ms** (JSON alone ~250 ms) |

  | File | Size |
  |---|---|
  | JSON | 5.9 MB |
  | nodes.csv | 0.16 MB |
  | edges.csv | 1.66 MB |
  | GraphML | 7.3 MB |
  | GEXF | 10.4 MB |
  | **Total** | **about 25 MB** |

  That's acceptable for opt-in formats running after a 2 s debounce. See P4-N3.

## Nits

- **P4-N1. CSV formula injection: document it, don't change the data.** `src/csv.ts:8-12`.
  - **Scenario:** A label from a clipped web page's title (alias or label property), such as `=HYPERLINK("https://x/?"&A1,"click")`, goes into `nodes.csv` unchanged. Opened in Excel or LibreOffice, it becomes a live formula.
  - The intended consumers (DuckDB, Kùzu, pandas, networkx) need the exact text, and prefixing `'` would corrupt it for them.
  - **Fix:** add a README line: "The CSV files are for data tools. Spreadsheet apps may treat cells starting with `=`, `+`, `-` or `@` as formulas."
- **P4-N2. Turning a format off leaves its last file behind, looking current.**
  - **Scenario:** The user turns GEXF off. `graph-export.gexf` stays, frozen at that build, and Gephi users keep loading a stale graph without knowing. It is still filtered out of the graph and of events, so there are no side effects.
  - **Fix:** say so in the README (as for output path changes). Or, when a format is turned off, move that file to the trash if `kind.isOwn(content)`.
- **P4-N3. Rows are rebuilt for each format, and GEXF repeats data.** `src/csv.ts`, `src/graphml.ts`, `src/gexf.ts`.
  - `nodeRows` and `edgeRows`, including `JSON.stringify(sortKeys(props))`, are recomputed by each of the four writers.
  - **Fix:** compute them once per build, for example memoised per graph in `outputFiles`. That should save a large share of the ~180 ms the non-JSON formats add.
  - GEXF stores `rel` and `count` twice (`kind`/`weight` plus attvalues). That is intentional for networkx, so keep it.
- **P4-N4. The five files are not updated together.**
  - **Scenario:** A consumer watching the folder can read a new `graph-export.json` next to an old `.edges.csv` for the few ms between writes, or for longer if one file fails.
  - **Fix:** nothing needed for v1. Document that the files are written one after another, and that the JSON header's `builtAt` is the only freshness marker. A shared build id in the other formats would break their no-op check, so don't add one.
- **P4-N5. The CSV ownership check depends on the exact header.** `src/csv.ts:30-31`, `src/formats.ts:61-62`. If a later version adds a column, its own earlier CSVs would be refused as foreign. The XML markers don't have this problem.
  - **Fix:** when the header changes, keep a list of accepted older headers, or check only the stable leading part, such as `id,label,` and `source,target,`.
- **P4-N6. Characters are stripped silently, so two different ids could merge.** `src/export-common.ts:63-67`. If two paths differ only by a stripped C0 control, they become the same XML id, and consumers would merge them or reject a duplicate id. Most file systems forbid these characters in names, so this is theoretical.
  - **Fix:** replace instead of strip, for example with U+FFFD. Ids then stay distinct up to that substitution, and the substitution is visible.

## Test gaps

- **P4-T1.** No privacy test covers the four new formats. The build tests cover the graph, and nothing guards the writers against a future change that reads straight from the cache. Add one test that runs `outputFiles` with all formats on, over a graph built with `exclude` and `copyProps: all`, and asserts that no excluded name appears.
- **P4-T2.** `writeAll` with one foreign file is tested only for the rejection. Also assert that the **other** files were still written.
- **P4-T3.** There is no timing test with all formats on, and no assertion that the GraphML output (not only `tokens.graphml`) loads in networkx. The second is covered by `validate:formats`, which isn't part of `npm test`, so document running it before a release.

---

# 1.1 interaction review: graph view polish and drag physics (2026-12-18, working tree against fa068d0)

## Tool state

| Check | Result |
|---|---|
| `npm run build` | passes, including check-load. `WebGL2RenderingContext.BOOL` is still inside a lazy wrapper (brace depth 1) |
| Tests | 151/151 pass |
| Lint | 0 errors, 1 warning (the known one) |
| `main.js` | 224,648 B (was 194 KB; `sigma/rendering` was added) |

**In app** (1.15.1, test vault, 8-node `Graph.base`; no files changed):
- Through `eval` on the live view: 0 frames over 2 s idle.
- After a hover in and out, the loop stopped (`running: false`) and ran 0 more frames.
- The window was in the background, so rAF was throttled. That explains why the hover-in completed in one frame.

**Physics stress test** (bundled `layOut` + `relax` + `dragWeights`): the hub of a tree-like graph was moved 300 units, then held at alpha 1 for 600 frames, then decayed over 72 frames.

| Nodes | Weighted | Largest step per frame | Sign flips (last 100 frames) | Positions | Time per frame |
|---|---|---|---|---|---|
| 30 | 14 | 13.7 | 0 | all finite | 0.03 ms |
| 300 | 78 | 9.3 | 0 | all finite | 0.35 ms |
| 1000 | 244 | 8.2 | 0 | all finite | **3.2 ms** |

There was no explosion and no oscillation. The FA2 settings (`inferSettings`, one iteration per frame, moves scaled by alpha×weight, `fixed` honoured) are sane, and 3.2 ms per frame at the 1,000-node cap fits a 60 fps budget on desktop.

**Counts:** 0 blockers, 1 should-fix, 7 nits, plus test gaps.

## Verified correct

- **No idle CPU:**
  - `FrameLoop` asks for a frame only while `frame()` returns true: moving, appearing, fading or settling. Holding a drag still lets the settle die out after `SETTLE_MS`.
  - `destroy()` stops the loop for good, kills sigma (its captors' `document` listeners and camera rAF go with it), clears the timer, and removes the Fit listener, the `css-change` ref, the cache subscription and the `ResizeObserver`.
  - Plugin unload and re-enable go through `destroy()`.
  - `showMessage` leaves `renderer` null, so the next frame returns false.
  - sigma's own camera animations end by themselves.
- **Data update mid-animation:** `finishMoving()` snaps moves to their targets, then `endDrag()` and `release()` run, so positions carry over from the finished state. That is x/y only, as R3-S1 required.
- **A fresh mount is deterministic:** `layOut` uses hash seeds. Drags aren't persisted, by design.
- **Click versus drag:** the 4 px threshold sets `dragged`, so the `clickNode` that follows a drag is ignored.
  - Modifier-click: `Keymap.isModEvent` goes to `getLeaf(...)`, giving a tab, split or window.
  - Unresolved nodes don't open.
  - The camera doesn't pan during a drag (`preventSigmaDefault` on every move while dragging).
  - Hover is frozen while dragging and cleared on drop if the pointer is off the node.
  - Double-click on a node doesn't zoom.
- **Touch:** sigma 3 maps `touchdown` to `downNode` and `tap` to `clickNode`. The adapter forwards one-finger `touchmove` and `touchup`, so touch drag should work. **Not tested on a device.** Shipping 1.1 as "mouse tested, touch best effort" is acceptable, because pinch, pan and tap still come from sigma.
- **Lazy loading:** `sigma-adapter.ts` has only `import type` at module scope. Both `require('sigma')` and `require('sigma/rendering')` are inside `loadSigma()`, and check-load passes.
- **Guidelines:**
  - The Fit button uses `createEl('button')` with a class, `type` and `aria-label`, positioned through `styles.css`. `show()` and `hide()` are Obsidian's own helpers, which is fine.
  - Cursors use CSS classes.
  - Colours come only through swatches, including the new `background`, and are read again on `css-change`, which calls `setTheme` and `refresh`.
  - The CSS transitions are turned off under `prefers-reduced-motion`.
  - Edge widths match the decisions: 0.6 px, and 0.9 px on hover.

## Should-fix

### U-S1. With reduced motion, hover emphasis never appears, and once shown it never clears
`src/view.ts:446-449`, `src/view.ts:453-456`

- **What's wrong:**
  - `hover()` sets `emphasis.to(1, now, duration(HOVER_MS))`. With reduced motion the duration is 0, so the Tween is already `done`.
  - In the next `frame()`, `fading` is false. `restyle` is false and so is `this.restyling`, so `renderer.refresh()` is **never called**.
  - sigma itself doesn't re-run the reducers on hover: `enterNode` only calls `scheduleHighlightedNodesRender()` (`sigma.esm.js:1561`, `:2391-2401`), which draws the hover layer, and that layer is a no-op here (`defaultDrawNodeHover`).
  - The same happens on the drag-start `hover(drag.node)` and on un-hover.
- **Failure scenario:** For a user with "Reduce motion" on (macOS Accessibility, Windows animation effects off):
  - Hovering a node does nothing visible: no focus colour, no neighbour labels, no fading.
  - Any later redraw, such as a drag or a data update, can show a stale emphasis on a node that is no longer hovered, until something else refreshes.
  - With motion on it works, because the in-between frames call `refresh()`, and the extra frame after the fade (`this.restyling`) catches the final state.
- **Fix:** In `frame()`, also refresh when the emphasis target or node changed since the last frame, for example by tracking `lastEmphasis = [this.emphasised, this.emphasis.goal]`. Or call `this.renderer?.refresh()` directly in `hover()` when `duration(HOVER_MS) === 0`. Add a test with a 0 ms duration that asserts one refresh.

## Nits

- **U-N1. A drag can stick after the window loses focus or the button is released outside.** `src/view.ts:361-394`, `src/sigma-adapter.ts:125-127`.
  - sigma listens for `mouseup` on `document`. If the button is released where the document gets no `mouseup` (Cmd-Tab while holding, a system dialog, or some cases outside the window), `this.drag` stays set.
  - From then on every pointer move with no button pressed keeps dragging the node and stirring the physics, until the next click. The grab cursor stays, and hover stays frozen.
  - **PLAUSIBLE:** Chromium's implicit capture usually delivers the `mouseup`.
  - **Fix:** in `move`, end the drag if `event.original.buttons === 0`, and end any drag on the window's `blur`, registered in `stops`.
- **U-N2. A data update mid-drag turns the rest of the gesture into a camera pan.** `src/view.ts:206-208`. `draw()` calls `endDrag()`, so `drag` becomes null. sigma still has the mouse down, and because `keepCamera` is no longer called, further moves pan the camera. **Fix:** keep a `gestureActive` flag from press to `mouseup`, and call `keepCamera` while it is set, even after the drag was ended by an update.
- **U-N3. Cmd-double-click opens two new tabs.** `src/sigma-adapter.ts:135-136`. sigma sends `clickNode` for both clicks of a double-click. Without a modifier the second open reuses the leaf, which is harmless. With Cmd or Ctrl it opens a second tab. **Fix:** ignore a `clickNode` within `doubleClickTimeout` of the last one for the same node, or open from `doubleClickNode` only.
- **U-N4. Under reduced motion, sigma's 0 ms animations divide by zero.** `src/sigma-adapter.ts:93-95`.
  - `camera.animate` computes `t = (Date.now() - start) / duration` and runs the first step synchronously (`sigma.esm.js` around `:197`). With `duration: 0` and the same millisecond, `t` is `0/0 = NaN`. `NaN >= 1` is false, so `setState` gets NaN x, y and ratio, and the next frame repairs it.
  - So for reduced-motion users, each wheel zoom, inertia step or double-click zoom draws a one-frame blank flash.
  - **Fix:** pass `Math.max(1, ms)` to `zoomDuration`, `inertiaDuration` and `doubleClickZoomingDuration`, or turn inertia off (`inertiaRatio: 0`).
- **U-N5. Swatch colours are passed to sigma unparsed (pre-existing, theme-dependent).** `src/view.ts:472-478`, `src/graph-style.ts:40-46`.
  - When a theme defines graph colours with `color-mix()`, Chromium computes them as `color(srgb r g b)`. sigma's `parseColor` only knows `#hex` and `rgb()`/`rgba()` (`colors-*.esm.js:224-262`), so unhovered nodes and edges are drawn **black**.
  - `motion.parseColour` already reads `color(srgb …)`.
  - **Fix:** in `readPalette`, normalise each swatch with `parseColour` to `rgb()`/`rgba()`, keeping the raw string if it can't be parsed.
- **U-N6. `relax` asks for FA2 forces on the whole graph every frame, although only the dragged node's two-hop neighbourhood (up to 244 of 1,000 nodes in the stress test) can move.** `src/layout.ts:87-106`. That costs 3.2 ms per frame at 1,000 nodes, which is fine on desktop.
  - On mobile, at the 300-node cap, it should be about 0.35 ms on desktop hardware, so probably fine. Note it if mobile profiling shows otherwise.
  - Also, `inferSettings` is recomputed every frame. Cache it per drag.
- **U-N7. `styleNode` and `styleEdge` run `mix()` for every node and edge on every fading frame.** That is acceptable at 1,000 nodes thanks to the parse cache. Mention it only if profiling on mobile shows jank. Not measured in the app at scale. I didn't generate a large test vault, to keep the test vault unchanged.

## Test gaps (`motion.ts` and around it)

- **U-T1.** `frame()` decisions aren't covered. The reduced-motion refresh bug (U-S1) is exactly the kind a unit test would catch. Extract "needs refresh / needs another frame" into a pure function in `motion.ts` and test it with 0 and non-zero durations.
- **U-T2.** `relax` has one test (neighbours move towards a dragged node). Add the stability property above: sustained alpha 1 for N frames, positions finite, the largest step bounded, and no sign flips.
- **U-T3.** `parseColour` has no tests for:
  - `color(srgb r g b / a)` with alpha;
  - unparseable input (`oklch(…)`), where `mix` should fall back to a hard switch;
  - the cache reset after 1,000 entries.

  `labelThreshold` boundaries (50 and 300) are untested.
- **U-T4.** There are no tests for the drag state machine (press, move under or over the threshold, release, click suppression, data update mid-drag). Like T1, this needs a fake renderer. The view class is still untested (P3-T1 was skipped).

---

# 1.1 polish review: core-graph calibration (2026-12-18, code only, working tree against bb736a5)

The test vault was not used (Kim is testing live). Spec: API-NOTES "Core graph calibration".

## Tool state

| Check | Result |
|---|---|
| `npm run build` | passes; check-load: "main.js loads without WebGL2RenderingContext" |
| Tests | 184/184 pass (layout of 3,000 nodes: 1,179 ms) |
| Lint | 0 errors, 1 warning (the known `getSettingDefinitions`) |
| Lazy loading | the adapter still has only `import type` at module scope; `require('sigma')` and `require('sigma/rendering')` are inside `loadSigma()` |

**Counts:** 0 blockers, 0 should-fix, 6 nits, test gaps.

## Verified correct

- **No idle CPU**
  - `Approach` snaps to its goal once within `SETTLED` (0.002). From 1 to 0 at τ 80 ms that takes about 500 ms, then `done()` is true.
  - In `frame()`, `fading`, `appearing`, `moving` and `settle` all reach false, so the loop stops. `Redraw` fires one last refresh after fading.
  - `zoomed()` only restarts the loop when the arrow goal changes.
  - `Hover.weights()` drops layers that have faded to 0.
  - `destroy()` runs every stop:
    - the ResizeObserver;
    - the cache subscription;
    - the `css-change`, `layout-change` and `active-leaf-change` refs;
    - the Fit listener;
    - `pointerleave`, `pointercancel` and window `blur`.

    It then stops the loop and kills sigma, which drops its document listeners and camera.
- **Easing**
  - `1 − exp(−dt/τ)` composes exactly over any split of time, so it behaves the same at 60 and 120 Hz (tested).
  - A large dt (tab in the background, then refocused) gives a share of about 1, a clean snap to the goal, never past it.
  - Calls within the same frame have dt 0, so the many calls from the reducers are harmless.
  - Retargeting continues from the current value, as core does. `Tween`/`Settle` are time-based, so after a long pause they are simply done.
- **Scale heuristic** (`coreScale`)
  - One node, all nodes stacked, or no edges: the zero-length links and the zero-area room are filtered out, and the fallback is 1.
  - A straight line uses the links only.
  - NaN positions drop out, because `NaN > 0` is false.
  - The result is always finite and > 0.
- **Hit boxes match the drawn labels by construction.** Drawing and hit-testing both go through `placed()` and `labelGeometry()`:
  - the same display data (`lift`, `focus`, `opacity` from the reducer);
  - the same `framedGraphToViewport` and `scaleSize`.

  The `scale` derived in `labelGeometry`, `(unit·DPR)²`, equals `fitted/ratio`, which is `renderer.scale()`.
  - The hit rect starts at the node's edge, so a lifted label keeps its old area: no flicker on hover.
  - Hidden labels (alpha 0) can't be hit.
  - The private `displayedNodeLabels` read is guarded with `instanceof Set` and degrades to "labels not clickable". It exists as an own property in 3.0.3, and `~3.0.3` pins the patch line.
- **Hidden-open init**
  - With 0×0 at mount, `Sizing` stays unframed and `measure()` returns early.
  - The first real size (from the ResizeObserver, or the layout/leaf events) gives `'first'`, then `resize()`, `measure()`, `fit(0)` and `settleArrows()`.
  - Hiding and showing again gives `'resize'` only.
- **Spec match**
  - Labels: below the node and centred, gap `r + 5u`, font `14 + r/4`, lift `15u`.
  - `textAlpha` and `arrowAlpha` formulas.
  - Node size: 8, rising to 9.95 at 10 links.
  - Faded items go to 0.2; neighbours are unchanged; the hovered label shows at any zoom.
  - Colours are eased as floats, so core's rounding quirk is not copied.
- **Earlier items fixed**

  | Item | Fix |
  |---|---|
  | U-S1 | `Redraw` target |
  | U-N1 | `buttons === 0` plus `blur`/`pointercancel` |
  | U-N2 | `Gesture.held` keeps the camera still after a cancelled drag |
  | U-N3 | `opens(detail)` |
  | U-N4 | patched `camera.animate` for 0 ms |
  | U-N5 | `normaliseColour` paints swatches to `rgb()` |

  The R3-S1 x/y carry-over still holds.
- **Guidelines:** there are no inline DOM styles; canvas `font`/`fillStyle` are not DOM styles. Colours still come only through swatches, and are read again on `css-change`.

## Nits

- **P-N1. The swatches don't use the variables core uses.** `styles.css:31-54`, `src/graph-style.ts:49-52`.
  - Verified against core's CSS in the 1.16.1 asar:
    - hovered node: `.color-fill-focused` = `--graph-node-focused`;
    - highlighted links: `.color-line-highlight` = `--interactive-accent`;
    - unresolved: `.color-fill-unresolved` = `--graph-node-unresolved` at opacity 0.5.
  - This change switched `focused` to `--interactive-accent` and dropped the unresolved swatch, so unresolved nodes are now `--graph-node` (`--text-muted`) at 50%, not `--text-faint` at 50%. They come out lighter than core's.
  - Themes that set `--graph-node-focused` or `--graph-node-unresolved` are ignored.
  - **Fix:** restore `is-unresolved` → `--graph-node-unresolved` and mix it 0.5 towards the background. Use `--graph-node-focused` for the node and `--interactive-accent` for incident links; that is two swatches.
- **P-N2. `pointerleave` cancels a live drag on overlays.** `src/view.ts:169-172`.
  - The Fit button and a non-empty `.graph-export-message` sit above the canvas as siblings, so moving over them fires `pointerleave` on `.graph-export-canvas`.
  - So does dragging past the pane edge, although sigma's document listeners would carry the drag on.
  - The node stops, and the rest of the gesture is "held".
  - **Fix:** drop `pointerleave`. `buttons === 0` and `blur` already cover a lost release. Or `setPointerCapture` on press.
- **P-N3. `measure()` doesn't guard against sigma's stage padding.** `src/sigma-adapter.ts:224`.
  - sigma frames into `min(w, h) − 2·stagePadding` (60 px by default).
  - In a pane under about 61 px tall, `perUnit` is about 0, or negative (taken as positive by `hypot`), and `fitted` becomes tiny. Nodes are then sub-pixel until a resize.
  - Only the width is checked.
  - **Fix:** return unless `Math.min(w, h) > 2 * stagePadding`, and keep `fitted` only if `Number.isFinite(f) && f > 0`.
- **P-N4. `coreScale` has no clamp.**
  - A two-node graph in a 900 px pane at DPR 2 measures about 6.7, giving radius ≈ 21 device px and a label font ≈ 41 device px.
  - A huge graph can measure ≪ 0.1, giving sub-pixel nodes. That matches core at that zoom, but core's default view wouldn't open there.
  - Consider `clamp(f, 0.1, 3)`. This is a product call.
- **P-N5. `fitted` changes without easing.** It is re-measured after a data update, at the end of a move, and on resize, so node and label sizes jump while positions glide. Consider easing `fitted` with an `Approach`, or measuring once per mount and on resize only.
- **P-N6. The physics depends on frame rate** (carried over from U-N6). `relax` runs one FA2 iteration per frame over the time-based 1,200 ms settle, so at 120 Hz there are twice as many iterations as at 60 Hz. It is stable either way (stress test in the 1.1 interaction review). **Fix:** scale the step by `dt/16.7`, or a fixed number of iterations per settle.

## Test gaps

- **P-T1.** `coreScale` with a NaN or negative `pxPerUnit`, and with NaN positions.
- **P-T2.** `Approach` after a large dt (for example 10 s), so it lands exactly on the goal and `done` is true.
- **P-T3.** `Sizing`: hidden, then shown, then hidden, then shown should give `first`, then `none`, then `resize`.
- **P-T4.** A test pinning `labelGeometry(...).scale` equal to `fitted/ratio`, given sigma's `scaleSize`, so the label fade and the arrow alpha can't drift apart.

---

# 1.1.0 click-action review (2026-12-18, code only, bb736a5..6dcc750)

The test vault was not used. The working tree was clean, so HEAD is the released 1.1.0.

## Tool state

| Check | Result |
|---|---|
| Tests | 204/204 pass |
| Lint | 0 errors, 1 warning (the known one) |

**Counts:** 0 blockers, 0 should-fix, 6 nits, test gaps. Nothing here needs a 1.1.1 by itself; ship the nits that are cheap.

## Verified correct

- **State machine** (`selection.ts` `click`/`update`), against the spec:

  | Click | Result |
  |---|---|
  | Click A | pins A's neighbourhood |
  | Then B | path A–B |
  | Then a third node | starts over with that node pinned |
  | A again (one pin or two) | clears |
  | Modifier | opens, and leaves the pins alone |
  | Empty stage (`clickEmpty`) | clears |
  | Esc | clears |

  - **A == B** can't happen: a second click on A unpins.
  - **No path:** `{from, to, path: null}` lights only A and B (`selected()` falls back to `[from, to]`, with no edges). The view then flashes "No path between …" for 4 s.
  - **Ends:** missing notes and attachments can end a path but not carry it (`passable` is only checked for `node !== start`).
  - `steps` are sorted, so results are deterministic.
- **Paths follow the displayed graph.** `pathIn` runs on the drawn graphology graph:
  - The rel filter is applied, and excluded notes are absent (they are never in the graph). "Pinning an excluded note" therefore can't happen.
  - Shown neighbour nodes count as passable. That matches the spec's "within the displayed graph".
- **Data updates**
  - A rel-filter change, a mode change from the dropdown, or the path's middle node disappearing all go through `draw()`, then `selecting.update(...)` and `pathIn` on the new drawing.
  - Stale `lit` entries whose nodes are gone are deleted.
  - `selected()` rebuilds the edge set from the current graph, so the regenerated edge keys are picked up.
  - A mode switch, from the toggle or the option, goes through `showMode()`, which clears pins when the mode changes.
- **Double-click handling** (checked against sigma's `handleClick`):
  - The second click of a pair emits only a `doubleClick`.
  - `Clicks.double` turns "another node" into a click, with count 1.
  - The same node, or the stage, zooms in highlight mode. On a node in Open mode, the zoom is blocked.
- **CLI `path` behaves exactly as before.** `breadthFirst` is a straight extraction:
  - The same skip rule (`node !== start && (unresolved || attachment)`), the same visiting order and the same `cameFrom` early exit.
  - Edges are rebuilt from `step.edge`. `from == to` still gives `nodes [a]`, `edges []`.
  - The privacy guarantees are unchanged: `findNode` still rejects excluded notes, and the graph never holds them.
  - All existing `path` and `neighbours` CLI tests pass unchanged, including dir/rel/private/self.
- **Leaks**
  - The document `keydown` uses `root.doc`, so it works in popouts, and is removed in `stops`.
  - The root `keydown` is registered with `registerDomEvent`, on an element that is removed anyway.
  - The toggle click listener is removed in `stops`.
  - The notice timer is cleared in `endNotice()` from `destroy()`, `showMessage()`, `draw()` and `flash()`.
  - Toggling quickly only calls `config.set` and `showMode`. `draw()` returns at the `shown` check, so there is no relayout, and no timers or listeners are added.
- **Esc doesn't fire twice.** When the root has focus, only the root handler acts; the document handler skips when `root.contains(activeElement)`. `preventDefault` happens only when there was something to clear. A modal or menu covers the root, so `:hover` is false and modal Esc is unaffected.
- **Guidelines**
  - `createEl` button with `type="button"`, `setIcon`, `setTooltip` and `aria-label`.
  - State is a CSS class (`.is-active`, using theme variables); there are no inline styles.
  - Text is in sentence case ("Click action", "Open note", "Highlight").
  - It is a native `<button>`, so it is keyboard-focusable and Enter/Space toggle it.

## Nits

- **C-N1. `lit` grows without bound.** `src/view.ts:498-516`.
  - Every distinct pair selected adds an entry (a `Set` of the path's nodes and edges). Entries are only removed when their nodes leave the graph, or by `showMessage`.
  - In a long session of clicking around a large base, they pile up. It is small, but it is a leak.
  - **Fix:** in `select()`, delete `lit` ids that are neither the current selection's id nor a live hover layer, or prune in `frame()` when `Hover` drops a layer.
- **C-N2. With focus elsewhere, Esc acts twice.** `src/view.ts:194-199`.
  - When focus is in another pane (an editor, a search field, a suggestion popup) and the pointer rests over the graph, one Esc both does its usual job there *and* clears the pins.
  - Harmless, but surprising with Vim mode. This is acceptable per the spec ("document-level Esc OK").
  - **Option:** skip when `event.defaultPrevented`, or when `doc.activeElement` is an editable element.
- **C-N3. The toggle doesn't announce its state** (`src/view.ts:726-735`). The label changes text, but there is no `aria-pressed`. **Fix:** `this.mode.setAttribute('aria-pressed', String(active))`.
  - The labels "Click highlights. Switch to opening notes" are long for a tooltip. Consider "Highlight mode: on/off" or "Click action: highlight".
- **C-N4. A fast third click on a very close node is dropped (PLAUSIBLE).**
  - Sigma resets its click count after a double, but the browser's `event.detail` keeps counting, to 3, when the clicks are close in time and space.
  - The third click arrives as a sigma `click` with `count = 3`, and `opens(3)` rejects it.
  - Example: overlapping labels, clicking A, B, C fast.
  - **Fix:** pass `count = 1` from `click()` when the node differs from `clicks.last`, or decide from `Clicks` alone and ignore `detail`.
- **C-N5. With a pair pinned, clicking A and clicking B do different things.** A clears everything; B starts over with B pinned.
  - This matches the README ("Click the first note again … to clear"), but the spec's "clicking the pinned node unpins it" could be read either way.
  - Confirm it is intended, or make both ends clear.
- **C-N6. Small text issues.**
  - The README line " Drag a note…" (`README.md:65`) has a stray leading space from the merge.
  - The no-path flash is skipped when a data update turns a path into no path (`update` is silent). Only A and B stay lit, with no message. Probably fine; consider flashing there too.

## Test gaps

- **C-T1.** A test for `Clicks`: double on the same node or the stage (zoom) versus another node (a click). There is one; extend it for the third-click case (C-N4) once that is decided.
- **C-T2.** `update` with the middle node removed, so the path is recomputed around it or becomes null. Also a rel-filter change that removes the only link between A and B.
- **C-T3.** `pathIn` on a graph where a `neighbour`-kind node is the only bridge, to pin down the "displayed graph" rule.
- **C-T4.** The view wiring has no tests:
  - `showMode` clearing pins;
  - Esc on the root versus the document;
  - the notice timer being cleared on destroy.

  As before, this needs a fake renderer (P3-T1).
- **C-T5.** A regression test for CLI `path` that pins the exact output for a fixed fixture: a snapshot of nodes and edges, including `dir: 'both'` with parallel edges, so future `breadthFirst` refactors can't change the chosen route quietly.

---

# 1.2.0 groups review (2026-12-18, code only, working tree against b3a26ea)

The test vault was not used. The parser was probed in isolation by bundling `src/groups.ts` (`/tmp/ge-check/g.ts`).

## Tool state

| Check | Result |
|---|---|
| Build and check-load | pass |
| Tests | 230/230 pass |
| Lint | 0 errors, 1 warning (the known one) |

**Counts:** 0 blockers, 3 should-fix, 6 nits, test gaps.

## Verified correct

- **Skip detection is conservative.** The sticky tokeniser has no rule for bare words, quoted phrases, lowercase `or`, upper-case operator names (`Path:`), `/re/` operator values, empty `path:`, `- path:x` (a stray `-`), `[prop]` with no value, values with `OR` or `null` inside brackets, or unknown operators (`content:`, `line:`, `section:`). Any of these returns null, and the whole group is skipped and shown greyed.
- **Grammar:** OR (upper case only) is looser than the implicit AND, which is looser than `-`.
  - Probed: `-(path:x OR tag:proj)`.
  - Leading or trailing `OR`, `()`, a stray `)` and an unclosed `(` all give null.
- **Semantics match API-NOTES:**
  - `path:` and `file:` are case-insensitive substrings.
  - `tag:` is whole-segment and nested (`tag:proj` matches `proj/alpha`, `tag:pro` doesn't), with `#` optional.
  - `[p:v]` matches any item of a list.
  - The first matching group wins.
  - Unresolved nodes are never coloured.
  - Core colours take priority over Bases groups.
  - The NullValue group and an ungrouped base get no tint.
  - A list key is one group.
  - The alpha `a` is ignored, as observed in core.
- **`graph.json` access is read-only:** only `adapter.stat` and `adapter.read` on `normalizePath(configDir + '/graph.json')`.
  - Missing file: `stat` gives null, so mtime is 0, the text is `''` and there are no groups. It isn't re-read until it appears.
  - Malformed file: `JSON.parse` fails and gives `[]`.
  - Bad entries are dropped. `rgb` is masked to 24 bits.
  - A huge file is read only when its mtime changes.
  - A read still in flight after the view closes or the option is switched off is dropped (the `corePoll === null` check).
- **Leaks**
  - The interval exists only while the option is on, and is cleared by `pollCore(false)` in `destroy()`. Switching the option off clears it on the next render.
  - Legend rows and their listeners go with `legendRows.empty()`.
  - Swatches are DOM children of the root, removed with it.
  - `recolour` only calls `refresh()`, so the loop still stops by itself.
- **Hover, pin and path:**
  - `lit` gained a `focus` set. A path still focuses its nodes.
  - A legend group fades the rest and focuses nothing.
  - The focus mix and the fade run on top of the group tint.
  - A recolour drops a stale legend hover (`\t` ids).
- **Guidelines:**
  - `createEl('details' / 'summary')`.
  - `setCssProps` sets the dot's CSS variable, which is allowed; there are no `style` assignments.
  - Palette colours go through swatches (`--color-*`), are normalised and are read again on `css-change`.
  - Text is in sentence case ("Use core graph colour groups", "Legend", "No value").
  - Legend rows are focusable, and focus does the same as hover.

## Should-fix

### G-S1. Excluded notes are coloured by core groups, which reveals their metadata
`src/view.ts` `facts()`/`recolour()`, `src/groups.ts:239-242`.

- An excluded note that the base lists is drawn on purpose as a bare node with no links (`displayGraph`: `known = false`).
- `facts()` still reads its tags and frontmatter from `metadataCache`, and core queries colour it. The legend lists it as a member, and hovering the row lights it.
- **Failure scenario:** `Private/Secret.md` with `tags: [salary]`, and a core group `tag:#salary`. The excluded note turns that group's colour, showing a fact that exclusion otherwise hides everywhere (exports, CLI, links in the view).
- The Bases group colour is fine to keep, because the base itself already shows that grouping.
- **Fix:** pass whether each node is in the plugin graph (`host.graphs` knows), and skip the core match for unknown nodes, as for unresolved ones.

### G-S2. `path:/Projects` matches nothing, although core matches it
`src/groups.ts:45`.

- API-NOTES records that `path:/Projects` matches `Projects/Alpha.md` in core.
- Probed: our matcher returns **false**, because `"projects/alpha.md"` has no `"/projects"`.
- The group counts as supported, so it silently colours nothing (or lets a later group win).
- **Fix:** match against `'/' + path`, and add the test case.

### G-S3. A regex inside a property is treated as a substring
`src/groups.ts:59-64`.

- `[type:/h.b/]` is accepted. Probed: it returns false for `type: hub`, which core's regex would match.
- That breaks the "any unsupported token skips the group" rule.
- **Fix:** return null when the bracket value matches `/^\/.*\/$/`, as `operator()` already does.

## Nits

- **G-N1. A deeply nested query throws `RangeError`** (`src/groups.ts:105-143`).
  - Probed: about 20k `(` or 50k `-` makes `coreGroups` throw.
  - `readCore`'s try/catch contains it, but only after `coreMtime` is set. So **all** groups keep their previous state, and one bad group disables the file until it changes.
  - **Fix:** wrap `parseQuery` in `coreGroups` (a throw counts as unsupported), or cap the nesting depth or the query length (e.g. 1,000 characters).
- **G-N2. The property regex backtracks quadratically.**
  - `^\s*([^:"]+?)\s*:\s*(?:…|([^"()[\]]+?))\s*$` has the lazy value and `\s*$` competing for spaces.
  - Probed: an 8,000-space bracket value takes 101 ms (2,000 spaces: 6 ms). It isn't catastrophic, and only happens with a hostile `graph.json`.
  - **Fix:** `.trim()` the parts in code instead of `\s*` around a lazy group, or add the length cap from G-N1.
- **G-N3. PLAUSIBLE divergences in `[p:v]`** (not checked against core):
  - `[rating:5]` matches `rating: 15` (substring). Core may compare numbers exactly.
  - `[type:""]` matches every note with a `type` value.
  - Either skip these cases or verify them against core before 1.2.0.
- **G-N4. The palette order is poor for colour-blind readers.**
  - The first four groups are red, orange, yellow and green, which deuteranopia and protanopia confuse most.
  - In light themes `--color-yellow` and `--color-cyan` are under 3:1 against white, too faint for small circles.
  - The legend's hover highlight is an adequate fallback, since a reader can find a group without telling colours apart.
  - **Fix:** a cheap reorder that interleaves hues, e.g. blue, orange, purple, green, red, cyan, pink, yellow.
- **G-N5. The unsupported tooltip says "uses full-text search" for every skipped group.** That includes regexes, `Path:` and malformed queries. Use "Not supported here: needs note content or unsupported syntax".
- **G-N6. Core groups don't follow metadata changes.** They only update on a render: a Bases data update, a graph-cache event or an mtime poll. A tag edit on an out-of-filter neighbour may not recolour until the next graph-cache event. PLAUSIBLE: the graph cache probably fires on metadata changes. A test to confirm it would be cheap.

## Test gaps

- **G-T1.** Add parser cases: `path:/Projects` (G-S2), `[p:/re/]` (G-S3), `Path:` in upper case, `- path:x`, `[prop]` with no value, deep nesting and over-long input (no throw).
- **G-T2.** `colouring` with an excluded (unknown) node and a matching core group: it should stay uncoloured once G-S1 is fixed.
- **G-T3.** `nodeLook` with `group` on a `neighbour` node (dimmed by `dimShare`), and `dimShare` with unparseable colours (0.5).
- **G-T4.** The view's `pollCore`/`readCore` lifecycle is untested (it needs a fake adapter):
  - the option toggled on, then off, then on;
  - a read still in flight after `destroy()`;
  - the file missing, then appearing.

---

# 1.3.0 forces review (2026-12-18, code first, working tree against 6a6ba18)

The test vault was not used. Benchmarks were bundled from `src/` in Node (`/tmp/ge-check/f.ts`), on random tree-plus-chords graphs with about 2.5 links per node.

To build HEAD for a size comparison, I briefly stashed the tracked changes. The stash was popped straight away and `git status` is identical afterwards. The HEAD build failed (graphology-layout-forceatlas2 is no longer installed), so I have no before/after bundle figure.

## Tool state

| Check | Result |
|---|---|
| Build and check-load | pass |
| Tests | 247/247 pass (layout of 3,000 nodes: 1,663 ms) |
| Lint | 0 errors, 1 warning (the known one) |
| `main.js` | 254,023 B |

**Counts:** 0 blockers, 3 should-fix, 5 nits, test gaps.

## Measured

| Nodes | Fresh layout | Update that adds 1 node | Live tick | Positions finite |
|---|---|---|---|---|
| 300 | 293 ms | 304 ms | 1.06 ms | yes |
| 1000 | **1,164 ms** | **1,146 ms** | 3.85 ms | yes |
| 2000 | 1,317 ms | 1,300 ms | – | yes |
| 3000 | 1,471 ms | 1,499 ms | – | yes |

**The same nodes in reverse input order give a different picture.** Node `n5` moved by 535 units at 300 nodes and by 3,799 at 1,000. The live tick at 1,000 nodes fits in a frame, and with `MAX_STEPS` 4 the worst catch-up is about 15 ms per frame.

## Verified correct

- **Mapping matches the calibration:**
  - `forceX(0)` and `forceY(0)` with strength `curve(s) = (0.01^(1−s) − 0.01)/0.99`.
  - `forceManyBody` strength `−max(s³, 1)`, with `distanceMin(30)`.
  - `forceLink` with `.id(key)`, `distance(s)` and strength `curve(s) × 1/min(deg)`. The degree counts both ends, as d3's default does.
  - `forceCollide(60).strength(0.5)`.
  - alphaMin 0.001, and alphaDecay `1 − 0.001^(1/300)`.
- **Sliders:** the ranges, steps (`any`, or `1` for link distance), defaults (0.5187, 10, 1, 250) and readout precision match core. `readForces` clamps the saved values and turns non-numbers into defaults.
- **No idle CPU:**
  - `frame()` keeps going only while `physics.running`, meaning alpha ≥ alphaMin or a non-zero alphaTarget.
  - A reheat to 0.3 stops after 248 ticks (tested).
  - `hold` sets alphaTarget 0.3 only for the drag. `drop()`, which every drag end calls (release, blur, pointer cancel, data update via `endDrag`), sets it back to 0.
  - A slider drag only reheats, with no alphaTarget, so it stops once the slider rests.
  - Closing the panel has no effect on the loop.
  - d3's own timer is `.stop()`ped at construction; there is no worker.
  - The debounce timer `reshaping` is cleared in `destroy()`.
  - The panel's capture-phase `pointerdown` listener on `root.doc`, and its button listeners, are removed in `panel.destroy()`.
  - `Ticks` limits catch-up to 4 ticks a frame and drops the backlog, so a tab returning from the background doesn't run a burst.
- **Data update mid-motion:** `draw()` notes whether the simulation was running, drops it, lays out again, and reheats if it was moving. A held drag is released through `endDrag`.
- **Seeding:** each `Physics` builds a new `forceSimulation`, which has its own LCG with seed 1. Positions stay finite at 300–3,000 nodes.
- **FA2 removal is clean:**
  - No references to `forceAtlas2`, `relax`, `Settle`, `dragWeights`, `SETTLE_MS` or `CORE_*` remain in `src`, `tests` or `scripts`.
  - The dependency is gone from `package.json` and the lockfile.
  - d3-force/d3-timer only read `window.requestAnimationFrame` and `performance` at module scope, with nothing WebGL-related, so check-load passes.
- **Panel**
  - The button has `aria-expanded`, `aria-label` and a tooltip. Each slider has an `aria-label`. The panel is `role="group"` and labelled.
  - Esc closes the panel before it clears pins. On close, focus goes back to the button if it was inside the panel.
  - Pressing outside closes it.
  - There are no inline styles; `.slider-value` is hidden only inside our rows.
  - Text is in sentence case.
- **No regressions found** in hover, pin/path, groups, label hit-testing or the drag gesture.
  - The scale is now `pxPerUnit × DPR`, clamped, with 1 for a single node.
  - Above the cap, a drag moves only the node, as before.

## Should-fix

### F-S1. The layout depends on input order, which follows the base's sort
`src/layout.ts:49-66`.

- `layOut` passes `nodes` in display order, which is Bases' row order, to `Physics`. d3's spiral start positions and its tick order depend on that order.
- Measured: reversing the order moves nodes by thousands of units.
- **Failure scenario:** changing the base's sort, or a note's title changing its place in the sort, lays out a fresh mount differently. API-NOTES says to sort by key; the live `simulation()` already does, but `layOut` doesn't.
- **Fix:** sort `bodies` (and `edges`) by key before `new Physics`, and add a test that a reversed input gives the same positions.

### F-S2. A small data update costs as much as a fresh layout
`src/layout.ts:66-70`, `src/forces.ts:96-97`.

- When ≤ 20% of the nodes are new, the old ones are fixed, but `settle(settleTicks(order))` still runs **300 full ticks**: n-body and collision over every node.
- Measured: adding one note to a 1,000-node graph blocks the main thread for **1.15 s**.
- So creating or renaming a note in a big base stalls Obsidian for about a second, on every such edit. On mobile (1,000-node cap) expect several seconds.
- **Fix:** for settled updates, use far fewer ticks (e.g. 30–60, with decay adjusted as `settle` already does), or skip the layout when the new nodes have neighbours and let the live simulation place them.

### F-S3. A fresh mount at 1,000–3,000 nodes freezes the UI for 1.2–1.5 s, and the same again for each slider rest above the cap
`src/layout.ts`, `src/view.ts` `reshape()`.

- `settle()` runs all its ticks at once, on the main thread.
- Above the live cap, each time the slider rests for 200 ms, `reshape` runs another full `settle`, about 1.3–1.5 s. Under reduced motion, `finish()` runs 248 ticks, about 1 s at 1,000 nodes.
- A user nudging a slider on a 2,000-node graph gets repeated stalls of more than a second.
- **Fix:** run the ticks across frames: about 8 ms of ticks per frame, then draw the final positions (or show the progress, for the slider case). Or move `settle` into a Worker, as core does, since d3-force is pure JS. At minimum, cap the slider-rest reshape at fewer ticks from the current positions; it doesn't need to restart from alpha 1.

## Nits

- **F-N1. Every slider `input` event writes all four keys with `config.set`** (`src/view.ts:214-218`).
  - With `setInstant(true)` that is many writes a second while dragging. Each fires `onDataUpdated` and a render pass, and probably saves the `.base` file (PLAUSIBLE: Bases may debounce saving).
  - **Fix:** keep live movement on `input`, but write config only on the slider's `change` (release), and only the key that changed.
- **F-N2. Keyboard steps on `step: 'any'` sliders (PLAUSIBLE).**
  - Chromium's arrow-key step for `step="any"` ranges may not be useful: one press could be the whole 0–1 range, or 1/100 of it. Not tested.
  - **Fix:** give the keyboard an explicit fine step (0.01 for centre/link, 0.1 for repel) while keeping the stored values continuous, or check in the app.
- **F-N3.** The button has no `aria-controls` pointing to the panel, and opening the panel doesn't move focus into it.
  - It is acceptable as a non-modal popover; add `aria-controls` and an id for screen readers.
- **F-N4. A reshape holds the camera frame without releasing it** (`renderer.holdFrame()` in `reshape`).
  - That is the decision (the camera holds still while the graph spreads). But after strong repel the graph can leave the view until the user presses Fit.
  - Consider making Fit more noticeable, for example pulsing it once, or note it in the README.
- **F-N5. Live reheats after a data update unpin the old nodes.**
  - `layOut` fixes them for the static settle, but `simulation()` builds a fresh `Physics` without `fx`/`fy`. So if the layout was moving when the data changed, the whole graph moves again.
  - This is consistent with core's "new data re-runs the simulation" and is minor; mention it if the "old nodes stay pinned" decision should also cover this case.

## Test gaps

- **F-T1.** Order independence of `layOut` (F-S1).
- **F-T2.** A time budget, or a tick-count assertion, for the settled-update path (F-S2), so a regression to 300 ticks is caught.
- **F-T3.** `Ticks`: a large gap gives at most `MAX_STEPS` and drops the backlog.
- **F-T4.** `ForcesPanel`, with a DOM stub:
  - `show()` doesn't call `changed`;
  - reset;
  - an outside `pointerdown` closes the panel;
  - `destroy()` removes the document listener;
  - `aria-expanded` is toggled.
- **F-T5.** View-level checks: the loop stops after a reheat with no hold, and `drop` after a data update leaves alphaTarget at 0. These need the fake renderer (P3-T1).

---

# 1.3.0 forces round 2 (2026-12-18, code only)

Build and check-load pass. 264/264 tests pass. Lint: 0 errors, 1 warning (the known one).

| Item | Status | Notes |
|---|---|---|
| F-S1 order dependence | **Resolved** | `planLayout` sorts nodes by key, and edges by source then target. Tested ("does not depend on the order of the input") |
| F-S2 small-update cost | **Resolved** | Settled updates are capped at `UPDATE_TICKS` 60, with matching decay. Tested |
| F-S3 main-thread freeze | **Resolved** | `Chunks` runs `Work` in 8 ms slices, one per rAF; the first slice runs at once. The above-cap slider reshape still re-settles from alpha 1, but now in slices. The sigma first draw is an accepted exception |
| F-N1 config writes | **Resolved** | `Saver` writes only the changed keys, debounced by `SAVE_MS`. `draw()` reads with `saver.over()`, so values waiting to be written still count. Tested |
| F-N2 keyboard step | **Not resolved** | Still `step: 'any'` with no keyboard handling, and still unchecked in the app. Low priority |
| F-N3 aria-controls | **Resolved** | The panel has an id, and `aria-controls` is set on the button |
| F-N4 frame held | **No change** (decision) | The camera holds |
| F-N5 live reheat unpins old nodes | **Not resolved** | `present()` still reheats a fresh `Physics` without pins when the layout was running. Minor, and consistent with core |
| F-T1 order independence test | **Resolved** | |
| F-T2 settled-update tick test | **Resolved** | |
| F-T3 `Ticks` | **Resolved** | Already covered by `describe('Ticks')` |
| F-T4 `ForcesPanel` | **Resolved** | `tests/forces-panel.test.ts`: aria-expanded, `show` without `changed`, reset, outside press, `closed` callback, destroy |
| F-T5 view-level checks | **Resolved** | `tests/view-layout.test.ts`: the loop stops after a reheat; rest after a drop |

## The specific checks

- **Chunked layout equals the unchunked one.**
  - `settling()` and `cooling()` keep their state (`left`, the simulation) between slices.
  - The `over()` check only decides where to break, after a full tick, so the tick sequence is the same however it is cut.
  - Tested ("gives what one go gives, however it is cut up").
  - The layout stays deterministic: sorted input, and a fresh LCG for each `Physics`.
- **Cancellation**
  - `Chunks.run` cancels any earlier job before it starts.
  - A new data update goes through `draw()`, then `chunks.run`.
  - Unload goes through `destroy()`, then `abandon()`, which cancels the rAF and the `reshaping` timeout and clears `job`.
  - A slider change goes through `reshape()`, then `interrupt()` during a layout or `abandon()` otherwise.
  - `showMessage()` also calls `abandon()`.
  - Tested ("leaves nothing running when cancelled or replaced").
- **Saver**
  - It is flushed on panel close (the `closed` callback) and in `destroy()`.
  - `flush()` cancels the timer, so nothing fires after unload.
  - The flush's own `config.set` may trigger `onDataUpdated`. `schedule()` returns because `destroyed` is already set.
- **Pins:** `settling()` sets `fx`/`fy` to null when it finishes. `finish()` takes the held nodes' positions from the *current* graph, so a drag made during a layout is kept.
- **"Laying out…" is cleared on every path but one:**
  - normal completion: `present()` → `notice.stand(message)`;
  - an error inside `present`: its own try/catch → `failed()` → `showMessage()`;
  - too large: `showMessage()`;
  - superseded: a new `draw()` and `present()`;
  - destroy: the root is removed.

  The exception is R2-N1 below.

## New nits

- **R2-N1. A throw inside a later slice escapes** (`src/forces.ts:161-169`).
  - Slices after the first run in a rAF callback, outside `render()`'s try/catch. Only `done` (`present`) has its own.
  - If `work` threw there, the error would be uncaught, `job` would stay `'layout'`, and "Laying out…" would stay up until the next data update.
  - Unlikely, because d3 only throws on unknown link ends and `planLayout` builds both from the same display.
  - **Fix:** wrap the slice body in `Chunks` (or `work` in the view) and route errors to `failed()`.
- **R2-N2. Above the cap, a slider rest still costs a full settle from alpha 1** (about 1.3–1.5 s of work at 2,000–3,000 nodes), now spread over frames. Resuming from `REHEAT` would be faster and closer to what the user just saw. This is optional.

No regressions found in drag, hover, pin/path, groups or label hit-testing.

---

# 1.4.0 sigma v4 review (2026-12-18, code only, working tree against 17b25ad)

The test vault was not used. `Slots` was probed in isolation (`/tmp/ge-check/s.ts`), and sigma 4.1.2's `dist` was read for the shader headers, blending, context loss and `kill`.

## Tool state

| Check | Result |
|---|---|
| Build and check-load | pass ("main.js loads without WebGL2RenderingContext") |
| Tests | 270/270 pass |
| Lint | 0 errors, 1 warning (the known one) |
| `main.js` | 545,679 B raw, 148,540 B with gzip -9 |
| Composition | sigma 379 KB, our code 73 KB, graphology 60 KB, d3 15 KB |
| Production build | minified, no source map |

**Counts:** 0 blockers, 2 should-fix, 3 nits, test gaps.

## Verified correct

- **Shaders**
  - Every sigma 4 program declares `precision highp float`, and WebGL2 (ES 3.0) guarantees highp in fragment shaders. The 16-bit `lit` mask (8 member bits and 8 focus bits, up to 65,535) is exact in a float attribute, and `int(bits + 0.5)` with shifts is safe. **mediump is not a concern.**
  - Premultiplied alpha is right. sigma blends with `(ONE, ONE_MINUS_SRC_ALPHA)`, and the layer output passes through `blendOver(vec4(0), fg)`, giving `rgb·a, a`, then through `mix(0, color, alpha)`. Our edge layer returns straight alpha, as sigma expects.
  - Nodes stay opaque (mixed toward the background), so links don't show through.
  - `uniforms` uses getters declared on the layer, which avoids the "uniform set before useProgram" trap described in API-NOTES.
- **Context loss:** sigma 4 handles `webglcontextlost` (`preventDefault`, cancels its frame) and `webglcontextrestored`. It rebuilds the data textures and the programs from `internals.primitives`, which include our layers and their getter uniforms. The 2D names canvas is unaffected. See U4-N1 for the case where the context is never restored.
- **Failures:** the sigma constructor (shader compile) runs inside a `Chunks` task, which now has a `failed` path to `failed()` → `showMessage`; that also fixes R2-N1. `NoWebGL2` shows its own message.
- **Lazy loading:** `sigma-adapter.ts` has only type imports from sigma. `require('./sigma-parts')` sits inside `loadSigma()`, after the WebGL2 check, and check-load passes. `litAttribute` reads `WebGL2RenderingContext.FLOAT` only at renderer creation.
- **Lifecycle**
  - The split first draw (layout, then warming the renderer, then present) runs in `Chunks`.
  - A new update cancels it through `chunks.run`, and unload through `abandon()`.
  - `destroy()` and `showMessage()` both kill `warmed` and the renderer.
  - `sigma.kill()` kills every program, the frame passes, the picking read-back (fence, buffers) and both captors.
  - The pop-out `pointermove`/`pointerup` forwarders are removed in `kill`. The `mousedown` count listener goes with sigma's mouse layer.
  - There is no idle loop: `highlight()` is called only from the view's `frame()`, which stops as before.
- **No regressions found in the code paths:**
  - **Hover and label slide:** `placed()` takes `focus`/`faded` from `Slots.stance`, the same formula as the shader, and `lift` only when motion is allowed.
  - **Label hit, click and drag:** `labels()` uses the `shown` order of the last draw, with the raised layer last, and the same `nameOf` geometry.
  - **Click modes:** the count comes from `mousedown.detail`; touch counts as 1.
  - **Path, pins and groups:** these are `lit` layers.
  - **Forces and drag:** unchanged.
  - **Reduced motion:** `moves`.
  - **Hidden tab:** `allowInvalidContainer`, plus `resize` in `setGraph`.
  - **Determinism:** the layout is unchanged.
- **Bundle:** 149 KB gzip is acceptable for a community plugin; there's no size limit, and many popular plugins are several MB. It costs download only, since evaluation stays lazy.
  - Nothing easy is left to trim. `sigma-parts` already narrows the re-exports, and the remaining 379 KB is sigma core (label and edge-label programs that the constructor instantiates).
  - sigma is pinned exactly (`4.1.2`), which is right, since this relies on layer and uniform internals.

## Should-fix

### U4-S1. Beyond 8 fades, the **newest** layer is dropped, not the faintest
`src/highlight.ts:40-52`.

- `update()` frees a slot only when its layer is gone or its `lit` changed. New layers take only *free* slots. The sort by weight decides only which of the new layers gets a free slot first, and never evicts a weaker held one.
- Probed: after 8 hovered nodes still fading, hovering a 9th gives that node **bits 0**: stance `{focus 0, member 0, faded 1}`.
  - The node under the pointer is drawn **fully faded into the background**.
  - Its label is at 0.2 opacity, with no slide, and hidden when zoomed out.
  - This lasts until an old layer drains, about 0.5 s after it was left (τ 80 ms down to 0.002).
- **Visible in normal use:** sweeping across 9 nodes in under about 0.5 s on a dense graph, then resting on a node, shows that node dark for up to half a second. That is exactly the "fast pointer sweep" case.
- API-NOTES and the README say "the faintest only dim", which the code doesn't do.
- The existing test ("keeps the strongest…") only starts from empty slots.
- **Fix:** when a layer has no slot and no slot is free, evict the held slot with the lowest weight if it is lower than the newcomer's. Always reserve a slot for `Hover.current` and for the pinned selection. Add a test that fills 8 slots first, then adds a heavier 9th.

### U4-S2. Each renderer creation leaves an extra WebGL2 context behind
`src/sigma-adapter.ts:114`.

- `loadSigma()` probes with `createEl('canvas').getContext('webgl2')` on **every** `createRenderer`: mount, warm-up and every remount after a message. It never releases the probe.
- Chromium allows about 16 live WebGL contexts per renderer process and **force-loses the oldest** beyond that ("Too many active WebGL contexts").
- With several graph views, pop-outs and the core graph (PIXI), leaked probes speed up the loss of a real graph's context. Until GC collects them, they count.
- **Fix:** probe once per session and cache the result, then call `getExtension('WEBGL_lose_context')?.loseContext()` on the probe. `typeof WebGL2RenderingContext` alone is not enough, as the test notes; keep the context check.

## Nits

- **U4-N1. A lost context that never comes back leaves a blank pane.** Restores can fail after a GPU reset or when the tab is hidden for a long time. **Fix:** listen to sigma's `webglContextLost`, and if no restore arrives within a few seconds, `showMessage` and remount on the next update.
- **U4-N2. Names are measured for every node on every `afterRender`.** `drawNames` runs `nameOf` (`graphToViewport`, `placed`) over all nodes on each frame of a hover, fade or drag.
  - That is within the measured budget (p95 9 ms at 2,000 nodes), but it is the main per-frame cost left.
  - The early alpha return helps when zoomed out. Caching per camera state is possible later.
- **U4-N3. `window.devicePixelRatio` comes from the main window** (pre-existing). A pop-out on a monitor with a different DPR gets wrong line widths and label sizes. Use `container.win.devicePixelRatio`, which sigma 4 may read itself; check.
## Test gaps

- **U4-T1.** `Slots` with 8 held layers and a heavier newcomer (U4-S1); `Hover.current` always lit.
- **U4-T2.** The renderer probe runs once and releases its context (U4-S2).
- **U4-T3.** The GLSL `lit_share` against `Slots.stance` can't run in Node. Add a test that compares the shader source's bit layout constants (`SLOTS`, `FOCUS`) with `highlight.ts`, so the two can't drift.
- **U4-T4.** The view: `failed()` on a `Chunks` task throw (shader compile), and the warm renderer killed when `showMessage` interrupts.
- **U4-T5.** A manual check: touch on a real device, and the WebGL1-only message (for example Chrome with `--disable-es3-gl-context`).

---

# Phase 5 skill review (2026-12-18, code only, working tree against 3675fe0)

The vault was not used. `query.py` was run with the system `/usr/bin/python3` (3.9.6) against crafted files in a temporary folder whose name has a space and a non-ASCII letter; the folder was deleted afterwards.

## Tool state

| Check | Result |
|---|---|
| `python3 -m unittest discover tests/skill` (3.9.6) | 10/10 OK |
| Parity test | 4/4 pass |
| Full vitest suite | 281/281 pass |
| Build and check-load | pass |
| Lint | 0 errors, 1 warning (the known one) |
| `claude plugin validate .` | **passed** (with only the expected note that the folder also holds a marketplace) |

**Counts:** 0 blockers, 1 should-fix, 7 nits, test gaps.

## Verified correct

- **SKILL.md**
  - **Length:** about 540 words, and `references/format.md` is loaded only on demand.
  - **Description:** it triggers on how notes connect (links to and from, neighbours, paths, schema) in a Graph Export vault, and not on general Obsidian writing or editing.
  - **Results are pointers:** the model must open the notes before saying anything about their content, and `unresolved: true` means there is no file.
  - **Prompt injection:** labels, properties and note text are treated as data.
  - **Read-only:** never edit the export, and never edit notes from the graph alone.
  - **Excluded notes:** don't guess at them, and don't go looking for them.
  - **CLI first:** it says to check `ok`, because the exit code is always 0.
  - **Live CLI syntax matches `src/cli.ts`:** `graph-export:schema|neighbours|path` with `path=`, `from=`, `to=`, `rel=` and `dir=`, and defaults `both`/`out`. Undeclared flags are rejected by the CLI itself.
  - **Script paths:** `${CLAUDE_SKILL_DIR}` is used in text only, as API-NOTES says; `$Q` is explained as text to write out, not a shell variable. There's a fallback ("`scripts/query.py` next to this file") and a Windows `py` hint.
  - **Quoting:** shell quoting of note names is spelled out.
  - **`check`:** it reports `pluginEnabled`/`matchesSettings` and says outright that `builtAt` means "last changed" and that "Write on this device" can't be checked. There's no mtime staleness check, as specified.
- **Parity with the CLI contract**
  - The envelope (`{"ok", "data"|"error"}`, compact) matches.
  - The errors match the CLI's text: `Unknown note`, `Unknown rel … Known rels`, `rel needs a value`, `dir must be one of`.
  - Resolution: an exact key, then case- and NFC-folded with `.md` optional, then a unique non-unresolved file name.
  - Sorting is by UTF-16 code units, and object keys follow JS order (integer keys first).
  - `path` doesn't pass through unresolved notes or attachments; the start is exempt.
  - The exit code is 1 on error (documented as a difference).
- **The parity test is meaningful.**
  - It builds a real graph with `build(fakeSource(…))` and `serialise`, and runs the real `cliCommands` against the real script through `execFileSync`.
  - Inputs: duplicate names, an attachment, missing notes, an emoji (outside the basic plane), a full-width letter, `İstanbul`, a decomposed `é`, integer-like rels (`10`, `2`) and `true.md`.
  - It covers every name crossed with every direction, rel lists including bad ones, and bad `dir` values. It also checks the committed fixture.
  - **The one gap:** it runs the CLI without `resolve`, so Obsidian's link resolution isn't compared. That is a documented difference.
- **Python 3.9:** `from __future__ import annotations`, no `match`, no runtime `X | Y`, and `str.isascii` (3.7+). The tests pass on 3.9.6.
- **Safety**
  - Only `read_text` on the export, `data.json` and `community-plugins.json`. There's no write and no network call.
  - `outputPath` from `data.json` must be relative, end in `.json` and contain no `..`.
  - Following symlinks can only reach files that parse as a Graph Export header. Error messages carry the JSON decoder's position, never file content.
  - The UTF-8 output survives any console encoding.
  - A path with a space and `å` worked.
  - Malformed JSON gives a clear `{"ok":false,"error":"Could not read …"}`.
- **Packaging**
  - `plugin.json` has `name`, `version`, `description`, `author`, `homepage`, `repository` and `license`, as API-NOTES describes.
  - `marketplace.json` has `name`, `owner`, `description` and `plugins:[{name, source:"./"}]`, with no duplicate version, so `plugin.json` wins.
  - The skill folder `query` gives `graph-export:query`.
  - `version-bump.mjs` updates `plugin.json`, and `npm version` stages it. The versions are in sync: manifest, package and plugin.json are all 1.4.0.
  - The README install commands match API-NOTES.
- **Obsidian side**
  - The settings link is `createEl('p')` plus `createEl('a', {href})`, with no network until clicked.
  - `release.yml` is unchanged, so the release assets are still `main.js`, `manifest.json` and `styles.css`.

## Should-fix

### P5-S1. A damaged but parseable export gives a traceback, not the JSON envelope
`skills/query/scripts/query.py:210-213, 66-82, 322-328`.

- `load()` only guards building `Graph`. Later accesses throw outside `Failure`, and `run()` catches only `Failure`.
- Probed with 3.9.6:
  - a node with `"attributes": null` and `schema`: `TypeError: argument of type 'NoneType' is not iterable`;
  - an edge without `rel`: `KeyError: 'rel'`;
  - deeply nested JSON (`[` ×100k): `RecursionError` from `json.loads`.

  Each prints a traceback to stderr and no JSON on stdout. The skill tells the agent to read `ok`, so it gets nothing parseable.
- **Fix:** in `run()`, catch `Exception` (and `RecursionError`) after `Failure`, and reply `{"ok": false, "error": "Damaged export: …"}`. Or validate the shapes in `Graph.__init__`: attributes are dicts, and each edge has a string `rel`.

## Nits

- **P5-N1. `output_path` doesn't apply the plugin's validation** (`query.py:166-179` versus `src/options.ts:55-62`).
  - The plugin trims, normalises, accepts `.JSON` in any case and **rejects hidden segments** (`.foo/x.json`), falling back to the default.
  - Python is case-sensitive about `.json` and allows hidden segments. A hand-edited `data.json` can therefore make the script read a different file from the one the plugin writes, and `matchesSettings` agrees with the wrong one.
  - **Fix:** mirror `validOutputPath`: trim, then `lower().endswith('.json')`, and no segment starting with `.`.
- **P5-N2. `.obsidian` is hard-coded** (`vault_above`, `output_path`, `plugin_enabled`). Obsidian's `configDir` can differ, for example a separate mobile config folder. Mention it in `check`'s warning, or accept `--config-dir`. Rare.
- **P5-N3. The live CLI may launch Obsidian (PLAUSIBLE, not tested).**
  - SKILL.md says "If Obsidian is already running…", but gives the agent no way to tell, so it will try `obsidian …` regardless.
  - If the `obsidian` CLI opens the app when it isn't running, the agent opens a GUI app as a side effect.
  - Check this; if it does, add "do not start Obsidian to answer" and a cheap running check.
- **P5-N4. The description's trigger depends on knowing the plugin is used.** Add "…or a vault folder that has a `graph-export.json`", so it also fires when the user doesn't name the plugin.
- **P5-N5. The README script commands are relative to the repo** (`python3 skills/query/scripts/query.py`). They don't work for someone who installed through the marketplace, where the script is in Claude's plugin cache. Say "from a clone of this repository", or point to `${CLAUDE_SKILL_DIR}`.
- **P5-N6. CI doesn't test the minimum Python.** `npm run test:skill` uses the runner's `python3` (3.12 on ubuntu-latest). Add `actions/setup-python` with `3.9` for that step, since 3.9 is the promise.
- **P5-N7. `.gitignore` was rewritten from mixed CRLF/LF to LF,** so the whole file shows as changed when only `__pycache__/` was added. That is unrelated churn; keep the original line endings or note it in the commit.

## Test gaps

- **P5-T1.** Damaged-export cases in `tests/skill/test_query.py`: null attributes, a missing `rel`, an edge to an unknown node, a non-list `nodes`, deep nesting. Each should give `ok:false` and exit 1, with no traceback (P5-S1).
- **P5-T2.** `output_path` cases: `.JSON`, a hidden segment, surrounding spaces, `..` and an absolute path, against the TS `validOutputPath` (P5-N1). They could be added to the parity test.
- **P5-T3.** `check` with community-plugins.json missing, not a list or malformed, and with a vault found from `--file`.
- **P5-T4.** A `claude plugin validate .` step in CI, plus an optional `claude plugin eval` case or two ("what links to X", "path from A to B") to check that the skill triggers.
