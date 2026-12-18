# API notes: Link Graph, Phase 1

> Carried over from obsidian-graph-export 1.0.0–1.4.2; names in older entries may refer to Graph Export.

Checked 2026-12-18 against `obsidian` npm **1.16.0** `obsidian.d.ts` (cited as `d.ts:<line>`)
and docs.obsidian.md. The installed app is **1.15.1**. Nothing below needs a version later than 1.8.7.

Labels: **CONFIRMED** means the typings or docs say it. **INFERRED** means it is reasoned or remembered but not stated there. **UNKNOWN** means it has to be checked in the test vault.

## Implications for the coder

1. **`minAppVersion` = `1.8.7`.** `App.loadLocalStorage`/`saveLocalStorage` set this floor. Everything else is ≤ 1.5.7.
2. **There is no public "cache is resolved" flag.** PLAN §5 step 5 ("if the cache is already resolved when the layout is ready") cannot be implemented with the public API. Instead, always schedule a debounced initial build inside `onLayoutReady`, and also rebuild on `resolved` when the graph is dirty. Rebuilding is idempotent and the hash check suppresses duplicate writes, so a second build costs nothing.
3. **The `FrontmatterLinkCache.key` format for list properties is UNKNOWN.** Normalise `rel` with `key.replace(/(\.\d+)+$/, '')` so both `related` and `related.0` become `related`. Add a test for each form, and log the real form once in the test vault.
4. **Writes:** look the file up with `vault.getFileByPath(path)`. If it is missing, `createFolder` the parent (when it does not exist) and then `vault.create`. If it exists, use `vault.process(file, () => content)`; the guidelines prefer `process` over `modify`. Never use `vault.adapter`.
5. **Event names:** `'resolved'` (no args) is the vault-wide event. `'resolve'` (one file) is a different event, so don't mix them up. `changed` does **not** fire on rename, so also hook `vault.on('rename')`.
6. **Debounce:** use `window.setTimeout`/`window.clearTimeout`, not `activeWindow.*` (1.15.1 changelog). Clear the timer in `onunload`.
7. **Settings headings:** use `new Setting(el).setName('Output').setHeading()` (`Setting.setHeading()` since 0.9.16). Don't use `SettingGroup.setHeading(text)`, which is 1.11.0 and would raise `minAppVersion`.
8. **The "Open graph export file" command:** there is no public API that reveals a file in the file explorer or opens it in the default app. The recommended behaviour is in §7.
9. `getLinkpath` drops the `#heading`/`#^block` part. Use `parseLinktext(link).subpath` for the optional "keep heading or block" attribute.
10. 1.14.4 added `TExternalFile extends TFile` for files outside the vault. `getMarkdownFiles()` is expected to return vault files only (INFERRED). Keys come from `file.path`, so this is harmless either way.

---

## 1. `FrontmatterLinkCache`

- `d.ts:4888`: `interface FrontmatterLinkCache extends Reference { key: string }`. **CONFIRMED**
- From `Reference` (`d.ts:7697`): `link: string` (the linktext, may contain `#subpath`), `original: string` (the text as written), and `displayText?: string`. **CONFIRMED**
- It has **no `position`**. It extends `Reference`, not `ReferenceCache`/`CacheItem`. **CONFIRMED**
- `key` format: the typings' only example is a scalar property (`key1`, `key2`). The docs pages (`/Reference/TypeScript+API/FrontmatterLinkCache/key`) show only `key: string;`. For list properties the format is **UNKNOWN**. Community reports say `related.0`, `related.1`, but that is unverified. Use the defensive parse that strips trailing `.<digits>` segments (implication 3). A key without a list index is left as it is.

## 2. `CachedMetadata` (`d.ts:2368`)

| field | type | @since | status |
|---|---|---|---|
| `links?` | `LinkCache[]` (`LinkCache extends ReferenceCache` = Reference + `position`) | no tag (old; `LinkCache` itself is 0.9.7, `d.ts:5553`) | CONFIRMED |
| `embeds?` | `EmbedCache[]` | no tag (old) | CONFIRMED |
| `frontmatterLinks?` | `FrontmatterLinkCache[]` | **1.4.0** | CONFIRMED |
| `frontmatter?` | `FrontMatterCache` | no tag (old) | CONFIRMED |
| `frontmatterPosition?` | `Pos` | 1.4.0 | CONFIRMED |

Every field is optional, so treat `undefined` as `[]`. `getFileCache` can return `null` (§3).

## 3. `MetadataCache` (`d.ts:6458`)

- `getFileCache(file: TFile): CachedMetadata | null`, @since 0.9.21. **CONFIRMED.** It returns null for a file that is not indexed yet. Skip that file's edges but keep its node; a later `changed`/`resolved` triggers a rebuild.
- `getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null`, @since 0.12.5. **CONFIRMED**
- `resolvedLinks` / `unresolvedLinks: Record<string, Record<string, number>>`, no @since. **CONFIRMED.** Neither the typings nor the docs page say whether they include frontmatter links. INFERRED: they do (since 1.4 the graph view and backlinks count property links), but that is not documented. The plan doesn't use these maps, and it shouldn't, because they lose the `rel` information.
- Events (`d.ts:6522-6545`), **CONFIRMED**:
  - `on('changed', (file: TFile, data: string, cache: CachedMetadata) => any)`. The doc comment says it is *not* called on rename.
  - `on('deleted', (file: TFile, prevCache: CachedMetadata | null) => any)`
  - `on('resolve', (file: TFile) => any)`: per file.
  - `on('resolved', () => any)`: "Called when all files have been resolved. This will be fired each time files get modified after the initial load."
- Is the cache already resolved at layout-ready time? There is **no public property**. The `resolved` flag on `MetadataCache` is internal and not in the typings. `Workspace.layoutReady: boolean` (@since 0.9.7) exists, but it is about the layout, not the cache. Recommendation: in `onLayoutReady`, register the listeners, set `dirty = true`, and call `scheduleBuild()`. If indexing is still running, later `resolved` events trigger another build, and the hash check suppresses an identical write.

## 4. Free functions (all exported from `'obsidian'`) **CONFIRMED**

- `getLinkpath(linktext: string): string`, `d.ts:5094` (`'foo#bar'` → `'foo'`).
- `parseLinktext(linktext: string): { path: string; subpath: string }`, `d.ts:7048`. The subpath keeps its leading `#` (`'#bar'`; a block is `'#^id'`).
- `normalizePath(path: string): string`, `d.ts:6756`. It strips leading and trailing slashes, collapses `//`, turns `\` into `/`, and replaces NBSP.
- None of the three has an @since tag; they are old. They are runtime imports, so call them in `main.ts`/`writer.ts`, or inject them into `build.ts` to keep it free of `obsidian` at runtime.

## 5. `Vault` (`d.ts:10247`) **CONFIRMED**

| member | signature | @since |
|---|---|---|
| `getFileByPath` | `(path: string): TFile \| null` | 1.5.7 |
| `getAbstractFileByPath` | `(path: string): TAbstractFile \| null` | 0.11.11 |
| `getFolderByPath` | `(path: string): TFolder \| null` | 1.5.7 |
| `create` | `(path, data: string, options?: DataWriteOptions): Promise<TFile>` | 0.9.7 |
| `modify` | `(file: TFile, data: string, options?): Promise<void>` | 0.9.7 |
| `process` | `(file: TFile, fn: (data: string) => string, options?): Promise<string>` | 1.1.0 |
| `createFolder` | `(path: string): Promise<TFolder>` (rejects if the folder exists, INFERRED, so check first with `getFolderByPath`) | 1.4.0 |
| `getMarkdownFiles` | `(): TFile[]` | 0.9.7 |
| `getFiles` | `(): TFile[]` | 0.9.7 |
| `on('rename')` | `(file: TAbstractFile, oldPath: string) => any` | 0.9.7 |

`createFolder` does not create parent folders recursively (INFERRED). Create each missing folder segment in order, from the top down.

## 6. Per-device storage **CONFIRMED**

- `App.loadLocalStorage(key: string): any | null`, @since **1.8.7** (`d.ts:1375`).
- `App.saveLocalStorage(key: string, data: unknown | null): void`, @since **1.8.7** (`d.ts:1383`). Passing `null` clears the entry.
- They are vault-scoped: "Retrieve value from `localStorage` for this vault." / "Save vault-specific value". The values are not in `data.json`, so sync tools don't copy them. Use a key prefixed with the plugin id, e.g. `link-graph:write-on-this-device`. A missing value (`null`) means the default (`true`).

## 7. Plugin, Setting and Workspace **CONFIRMED** unless marked

- `Plugin.registerEvent(eventRef: EventRef): void`, 0.9.7. `addCommand(command: Command): Command`, 0.9.7. The command id and name are prefixed automatically with the plugin id and name, so don't repeat them. `addSettingTab(tab: PluginSettingTab): void`, 0.9.7.
- `Setting.setHeading(): this`, 0.9.16 (`d.ts:8370`). (`SettingGroup.setHeading(text)` is 1.11.0; don't use it.)
- `Workspace.onLayoutReady(callback: () => any): void`, 0.11.0. It runs immediately if the layout is already ready.
- `Workspace.openLinkText(linktext, sourcePath, newLeaf?, openViewState?): Promise<void>`, 0.16.0. Since 1.16.0 it creates a missing target through `FileManager.createNewNote`, so if the output file doesn't exist yet it would create a **note**. Don't call it on a path that may be missing.
- `Workspace.getLeaf(newLeaf?)` → `WorkspaceLeaf.openFile(file: TFile, openState?)`.
- **The "Open graph export file" command:** Obsidian has no built-in view for `.json`. Opening one gives an "unsupported file" or empty pane (INFERRED, not verified in 1.15.1). "Reveal in file explorer" and "open in default app" exist only as private APIs (`app.showInFolder`, `app.openWithDefaultApp`, and the file explorer's `revealInFolder`), none of which are in the typings. **Recommendation, using public API only:** if the file exists, show a `Notice` with its vault path and copy the path to the clipboard (`navigator.clipboard.writeText`). If it doesn't exist, show a Notice saying it hasn't been written yet. If Kim wants it opened, a fallback is `getLeaf(true).openFile(file)`, after testing what 1.15.1 shows for `.json`. Another option is to drop the command from Phase 1.

## 8. Minimum `minAppVersion`

The highest @since among the APIs used is `loadLocalStorage`/`saveLocalStorage` at **1.8.7**. Next come `getFileByPath` at 1.5.7, `frontmatterLinks`/`createFolder` at 1.4.0, and `process` at 1.1.0. → **`"minAppVersion": "1.8.7"`**. To go lower, you would have to replace local storage with `window.localStorage` under a key that includes the vault, which is not worth it.

## 9. Guidelines and submission

From https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines (**CONFIRMED**):
- Settings tab: no top-level heading (not "General", "Settings", or the plugin name). Use `new Setting(...).setHeading()`, not `<h2>`. Don't put "settings" in headings. Use sentence case for all UI text.
- Console: show only errors by default, with no debug logging.
- Prefer the Vault API to `vault.adapter`. Prefer `Vault.process` to `Vault.modify` for files that are not open.
- Run every user-supplied or constructed path through `normalizePath()`.
- Use `this.app`, never the global `app`.
- Don't set default hotkeys.
- Use `callback` for unconditional commands and `checkCallback` for conditional ones.
- Don't use `innerHTML`/`outerHTML`/`insertAdjacentHTML`; use `createEl`/`createDiv`/`createSpan` and `el.empty()`.
- Don't use inline styles; use CSS classes and Obsidian CSS variables.
- Clean up on unload: `registerEvent` and `addCommand` clean up automatically. Clear your own timers. Don't detach leaves in `onunload`.
- Look files up with `getFileByPath`/`getAbstractFileByPath`; don't iterate `getFiles()` to find one path.
- Rename the sample placeholders (`MyPlugin`, `SampleSettingTab`, …).
- Mobile: no Node or Electron APIs if `isDesktopOnly: false`, and avoid regex lookbehind (older iOS). The plan uses neither.

From https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin (**CONFIRMED**):
- The repo root needs `README.md`, `LICENSE` and `manifest.json`. `id` must be unique and can't contain `obsidian`. `version` is `x.y.z`, and the release tag equals the version. Release assets are `main.js` and `manifest.json` (and `styles.css` if used).

The "Submission requirements for plugins" page returned "Not Found" at the expected URL. These rules are remembered from it (**INFERRED**, re-check before release): no "Obsidian" in the plugin name; description under 250 characters, ending with a period, not starting with "This plugin"; command ids and names without the plugin id or name; `fundingUrl` only for funding links; set `isDesktopOnly` if Node or Electron is used.

## Observed in app (Obsidian 1.15.1, 2026-12-18)

- `FrontmatterLinkCache.key` for list properties is `<prop>.<index>` (e.g. `related.0`, `related.1`); scalar properties are the bare name (`owner`, `up`). CONFIRMED in graph-export-test-vault.
- Phase 1 done-when checks passed in the test vault: initial build on load; edit, new note (resolves an unresolved node), rename (with auto link update), delete (links become unresolved); excluded `Private/` never appears; manual rebuild with no changes leaves the file byte-identical with the same mtime.
- Settings: uncommitted edits are ignored by builds; `hide()` commits and triggers a rebuild. Not checked: that closing the settings modal by hand calls `hide()` (expected Obsidian behaviour).
- `saveLocalStorage` removes the key for any falsy value (`false`, `0`, `""` read back as `null`), so store a truthy value such as `"off"`.

---

# Phase 2: CLI queries (checked 2026-12-18)

Sources: `obsidian.d.ts` 1.16.0 (`d.ts:<line>`), `CHANGELOG.md` in the `obsidian` package, `obsidian help`, and probes in **graph-export-test-vault only** on app 1.15.1. For the probes I registered a temporary `graph-export:probe` handler on the loaded plugin through `obsidian vault=graph-export-test-vault eval`. A plugin disable/enable removed it again.

## Implications for the coder (Phase 2)

1. API: `this.registerCliHandler('link-graph:<action>', description, flags, handler)`. The **id is not prefixed automatically**, so write `link-graph:` yourself. It needs app **1.12.2**, so `minAppVersion` goes from 1.8.7 to **1.12.2**. That doesn't conflict with anything (§P5).
2. The handler receives `Record<string, string | 'true'>` and **must return a string** (or `Promise<string>`). If it returns an object, the CLI fails with a Node "chunk must be a string" error.
3. **Every outcome exits with code 0.** That covers unknown commands, missing required flags and a thrown handler, and errors are printed to **stdout** as `Error: <message>`. Consumers can't rely on the exit code or stderr. For a machine-readable format, return an explicit envelope, e.g. `{"ok":false,"error":"..."}` when `format=json`. In text mode, start errors with `Error: ` to match the CLI's own errors.
4. Declare flags (`CliFlags`). `obsidian help` lists them, and the CLI enforces `required` before calling the handler.
5. The handler must work while a build is pending or when this device doesn't write. Recommended approach: keep the graph from the last build in memory. If the scheduler is dirty or no graph exists yet, build synchronously in the handler, but don't write the file (§P3).
6. Write the `path` search as an inline BFS (~40 lines) rather than adding `graphology-shortest-path` (§P4).

## P1. `Plugin.registerCliHandler`

- `registerCliHandler(command: string, description: string, flags: CliFlags | null, handler: CliHandler): void`, **@since 1.12.2** (`d.ts:7375`). **CONFIRMED**
- Types (`d.ts:2687-2730`), all @since 1.12.2: `CliData { [key: string]: string | 'true' }`, `CliFlag { value?: string; description: string; required?: boolean }`, `CliFlags = Record<string, CliFlag>`, `CliHandler = (params: CliData) => string | Promise<string>`. **CONFIRMED**
- Naming: "Use the format `<plugin-id>` for your default command, and `<plugin-id>:<action>` for sub-commands." Ids are global, and "Attempting to register a command that is already registered will throw an Error." **CONFIRMED** by typings, changelog and probe (error text: `Command "graph-export:probe" is already registered as a handler.`, recorded under the old name). **No automatic prefix.** Use `link-graph:path`, `link-graph:neighbours` and so on.
- Cleanup: the handler is removed when the plugin unloads. **CONFIRMED** by probe: after disable/enable the command was "not found".
- Argument passing. **CONFIRMED** by probe, input → `params`:
  - `from="A note.md" both extra=1` → `{"from":"A note.md","both":"true","extra":"1"}`
  - A bare word, or a quoted bare phrase, becomes a boolean flag: `pos1 "two words"` → `{"pos1":"true","two words":"true"}`. **There are no positional arguments.**
  - `from=` → `""`. `q="a=b"` → `"a=b"`, because the value is split on the first `=` only.
  - Undeclared flags are passed through (`extra`), not rejected, so validate them yourself.
  - `vault=` is consumed by the CLI and doesn't appear in `params`.
  - A boolean flag's value is the string `'true'`, never a boolean, and an absent flag is `undefined`.
- Required flags: if one is missing, the CLI prints `Error: Missing required parameter: from=<path>` plus a `Usage:` line and **doesn't call the handler**. **CONFIRMED**
- Output: the returned string is printed as it is, with no streaming. Async handlers work (a 50 ms await was fine). For JSON output, return `JSON.stringify(...)`. **CONFIRMED**
- Errors: a thrown `Error` is printed as `Error: <message>`. Probes with `2>/dev/null` still showed it, so it goes to **stdout**, and the **exit code is 0**. Unknown commands also exit 0. **CONFIRMED** on 1.15.1. Don't promise exit codes in the README.
- Mobile: the CLI is a desktop feature. It talks to the running desktop app, and the typings don't say anything about mobile. On mobile the call should be harmless (INFERRED, not verified). Don't guard it with `Platform.isDesktop` unless testing shows it throws. `isDesktopOnly` stays `false`.

## P2. Declarative help

Yes: the `flags` argument is the declaration. `obsidian help graph-export:probe` printed:
```
  graph-export:probe    [Graph Export]: Probe handler (temporary)
    from=<path>         - Start note (required)
    both                - Ignore direction
```
`value` becomes the `=<placeholder>`. Leaving `value` out makes the flag boolean. `required` adds "(required)" and is enforced. The plugin name in brackets is added automatically to help (CONFIRMED). There's no way to give enum choices except inside the placeholder text, e.g. `value: 'json|tsv'`, which is how the built-in commands do it (`format=json|tsv|csv`).

## P3. Giving the handler a graph

| Option | Pros | Cons |
|---|---|---|
| Read `link-graph.json` | Same view as external consumers | Stale while a build is pending (up to `waitMs`); **missing or another device's copy when "Write on this device" is off**; parse cost; disk I/O |
| Graph from the last build | Instant | Stale while dirty; doesn't exist before the first build or when writes are off (Phase 1 builds only to write) |
| Rebuild on demand | Always current | Costs a full build per call (milliseconds for thousands of notes, per Phase 1 timing) |

**Recommendation:** keep the last built `graph` in memory and record whether the scheduler is dirty. In the handler:
1. If `!app.workspace.layoutReady`, return an `Error: Link Graph is not ready yet` message.
2. If there's no graph, or the scheduler is dirty, call `build()` synchronously and use the result. **Don't write the file** and don't reset the scheduler's dirty state, so the pending debounced write still runs.
3. Otherwise reuse the cached graph.

This means the build step has to work when writing is turned off (scheduler `writesHere` false). Split "build graph" from "serialise and write" in `rebuild()`, and keep the graph (it's immutable once built). Exclusions apply automatically, because the handler uses the same `build()` and settings. Settings edits that haven't been saved yet are ignored, as in Phase 1. Optionally include `builtAt` in JSON output.

## P4. Path search: `graphology-shortest-path` vs inline BFS

- `graphology-shortest-path` 2.1.0 `unweighted.bidirectional(graph, source, target)` returns a node path (`string[] | null`). It walks `outboundNeighbors` from the source and `inboundNeighbors` from the target (`unweighted.js:53-54`). **CONFIRMED** in the package source.
  - **No edge filter.** It works on neighbours, not edges, so it can't filter by `rel`. You'd have to build a filtered `subgraph` copy first.
  - **No option to ignore direction.** You'd have to convert to an undirected graph first (`graphology-operators` `toUndirected`, another dependency) or copy the graph.
  - It returns nodes, not the edges/`rel`s used, so a second lookup is needed to report which link type connects each step.
  - It works on a `MultiDirectedGraph` (it only uses the neighbour iterators). Parallel edges don't matter.
  - Dependencies: `graphology-utils`, `graphology-indices`, `mnemonist`, `@yomguithereal/helpers`.
- Bundle size (esbuild, minified, measured): graphology alone 67.5 KB; + `unweighted` **+5.9 KB** (+1.8 KB gzip); + whole package **+18.6 KB**. The current `main.js` is 81 KB (unminified dev build).
- **Recommendation: an inline BFS** over `graph.forEachOutEdge` (plus `forEachInEdge` when `both` is set), skipping edges whose `rel` isn't in the allowed set, with a predecessor map that stores the **edge key**. That gives filtering, ignoring direction and the `rel` of each step in about 40 testable lines, with no runtime dependency and no `obsidian` import. A plain BFS from the source is enough at vault scale; a bidirectional search isn't needed.

## P5. `minAppVersion`

- Phase 1 floor: 1.8.7 (`loadLocalStorage`). `registerCliHandler` and the `Cli*` types: **1.12.2** (public in 1.12.4). Max = **1.12.2**. That isn't a conflict: 1.12.2 > 1.8.7, so the per-device APIs are still available. Installed app: 1.15.1.
- Alternative, if Kim wants to keep 1.8.7: feature-detect with `if (typeof this.registerCliHandler === 'function')` and skip CLI commands on older apps. That works because the typings declare the method unconditionally. **Recommendation: just set `minAppVersion` to 1.12.2** (in `manifest.json` and `versions.json`). 1.12 has been public since 2026-02-27.

---

# Phase 3: graph view in Bases (checked 2026-12-18)

Sources: `obsidian.d.ts` 1.16.0 (the repo's `node_modules`, `d.ts:<line>`), the package `CHANGELOG.md`, https://docs.obsidian.md/plugins/guides/bases-view, https://docs.obsidian.md/Reference/TypeScript+API/Plugin/registerBasesView, and probes in **graph-export-test-vault only** on app 1.15.1. For the probes I registered a throwaway `graph-export-probe` view on the loaded plugin, opened a temporary `_probe.base`, then trashed the file and reloaded the plugin. The test edits to `Home.md` were reverted, so it is byte-identical.

PLAN.md has no Phase 3 section beyond the one line in §7. These notes only cover what the API allows.

## Implications for the coder (Phase 3)

1. **Feature detection must also keep the class definition lazy.** `class GraphView extends BasesView` at module top level evaluates `require('obsidian').BasesView` when `main.js` loads. On apps older than 1.10 that is `undefined`, so the whole plugin fails with "Class extends value undefined". Put the class inside a function, e.g. `createGraphViewClass()`, and call it only after `typeof this.registerBasesView === 'function'`. Also check the boolean the call returns (§P3-1).
2. **Option defaults are not applied by `config.get`.** In the probe, `config.get('showUnresolved')` returned `undefined` although the option declared `default: true`. Apply your own defaults and coerce types, as `options.ts` does for settings.
3. **Disabling the plugin does NOT unload open views of its type** (probe: after `disablePlugin`, the view instance stayed with `_loaded=true` and got no `onunload`). Track live views in a `Set` and kill their sigma instances in `Plugin.onunload`. Also kill in the view's own `onunload`, which does run when the user switches view or closes the base.
4. **Use a `ResizeObserver`** on the container (registered with `this.register(() => ro.disconnect())`) and call `sigma.resize()`/`refresh()`. In the probe, splitting the pane did **not** call the view's `onResize`. That method exists on the base class but isn't in the typings, so don't override it.
5. **`onDataUpdated` fires often:** on file edits (roughly once per change, sometimes coalesced), on `config.set`, on view-options changes, on filter changes and on active-leaf changes. Make it cheap. Diff the entry set (sorted path list plus option values) against the last render, and skip re-layout when nothing relevant changed.
6. **Colours:** don't read CSS variables raw (§P4-theming). Resolve them through a hidden swatch element styled with **CSS classes** (`styles.css`) and read `getComputedStyle(el).color`, which always gives `rgb(...)`. Re-read on `workspace.on('css-change')`.
7. **Use sigma 3 (`sigma@~3.0.3`), not 4.x.** Version 4 is WebGL2-only and adds about 4× the bundle size (§P4).
8. **Layout:** seed positions deterministically, then run synchronous `forceAtlas2.assign` for a fixed number of iterations, capped by node count. Don't use the worker in v1 (§P4-layout).

## P1. Registration and what a view receives

**Registration.** **CONFIRMED** by `d.ts:7329`, the docs page and the probe.
```ts
registerBasesView(viewId: string, registration: BasesViewRegistration): boolean; // @since 1.10.0
// returns false if Bases (core plugin) is disabled in this vault  (probe: true when enabled)

interface BasesViewRegistration {                 // d.ts:2180, @since 1.10.0
  name: string;                                   // shown in the view picker
  icon: IconName;                                 // e.g. 'lucide-git-fork'
  factory: BasesViewFactory;                      // (controller: QueryController, containerEl: HTMLElement) => BasesView
  options?: (config: BasesViewConfig) => BasesAllOptions[];
}
```
- `viewId` is the `type:` written to the `.base` file (probe, recorded under the old name: `type: graph-export-probe`). Prefix it with the plugin id, e.g. `link-graph`. Changing it later breaks users' saved bases.
- If Bases is off when the plugin loads, `registerBasesView` returns `false`, and there's no event for Bases being turned on later. The user has to reload the plugin. Say so in the README, and don't log it as an error.
- On plugin unload the registration is removed. A base that still references the type then shows an empty view (probe: `view` null, blank container).

**The view class** (`d.ts:2031`, abstract, `extends Component`, @since 1.10.0). **CONFIRMED**
```ts
abstract class BasesView extends Component {
  abstract type: string;            // set to the viewId
  app: App;
  config: BasesViewConfig;
  allProperties: BasesPropertyId[]; // every property in the dataset
  data: BasesQueryResult;           // replaced on every update, so never keep a reference to it or its entries
  protected constructor(controller: QueryController);
  abstract onDataUpdated(): void;
  createFileForView(baseFileName?: string, fm?: (frontmatter: any, file: TFile) => void): Promise<void>; // 1.10.2
}
class BasesQueryResult {            // d.ts:1897
  data: BasesEntry[];               // filtered, sorted, limited
  get groupedData(): BasesEntryGroup[];  // one group with empty key if no groupBy
  get properties(): BasesPropertyId[];   // visible properties (user's order)
  getSummaryValue(qc: QueryController, entries: BasesEntry[], prop: BasesPropertyId, summaryKey: string): Value;
}
class BasesEntry { file: TFile; getValue(propertyId: BasesPropertyId): Value | null; }
class BasesEntryGroup { key?: Value; entries: BasesEntry[]; hasKey(): boolean; }
type BasesPropertyId = `${'note'|'formula'|'file'}.${string}`;  // e.g. 'note.type', 'file.name'
parsePropertyId(id): { type, name }                              // exported function, d.ts:7064
```
- **What the probe received**, for a base filtered to `file.ext == "md"` over 5 notes: in the constructor, `containerEl` had class `bases-view`, was already connected, and measured 680×682. Then `onload()` ran, then the first `onDataUpdated()` about 140 ms later, with `data.data.length=5`, `groupedData.length=1`, `properties=["file.name"]` and `allProperties.length=19`. **CONFIRMED**
- **For the graph:** the node set is `new Set(this.data.data.map(e => e.file.path))`. Draw the edges from `GraphCache.get()` filtered to that set. Use `groupedData` if you want to colour nodes by group. Use `entry.getValue('note.x')` for property values; it returns a `Value` object, not a primitive (`.toString()`, or `Value.renderTo` for rich rendering).
- **Lifecycle:** `onload`/`onunload` come from `Component`, so `this.register`, `registerEvent` and `registerDomEvent` all work and clean up on unload. **CONFIRMED** by typings. In the probe, `onunload` ran when the user switched to another view of the same base. It did **not** run when the plugin was disabled (Implication 3).

**Per-view options.** **CONFIRMED** by typings and probe.
- Read: `this.config.get(key): unknown`. Values come from the view's entry in the `.base` YAML (probe: `depth: 3` → `3`, `rels: [related]` → `["related"]`). **`default` is not applied by `get()`** (Implication 2). Also available: `getAsPropertyId(key)`, `getOrder()`, `getSort()`, `getDisplayName(propId)`, and `getEvaluatedFormula(view, key)` (1.10.2).
- Write: `this.config.set(key, value | null)`. It **persists to the `.base` file** (probe: `depth: 4` written into the YAML) and triggers `onDataUpdated`. Use it for things like a saved camera position only sparingly, because every `set` rewrites the user's `.base` file. Prefer view options.
- Declaring the UI: `options(config)` returns `BasesAllOptions[]` = option | `{ type: 'group', displayName, items, shouldHide? }`. The `BasesOption` base is `{ key, type, displayName, shouldHide?: () => boolean }`.

| type | extra fields | @since |
|---|---|---|
| `'toggle'` | `default?: boolean` | 1.10.0 |
| `'dropdown'` | `options: Record<string,string>` (value → label), `default?: string` | 1.10.0 |
| `'multitext'` (multi-select-ish free list) | `default?: string[]` | 1.10.0 |
| `'slider'` | `min?, max?, step?, default?: number, instant?: boolean` | 1.10.0 |
| `'text'` | `default?, placeholder?` | 1.10.0 |
| `'property'` (property picker) | `default?, placeholder?, filter?: (BasesPropertyId) => boolean` | 1.10.0 |
| `'file'` / `'folder'` / `'formula'` | `default?, placeholder?, filter?` | 1.10.2 |
| `'group'` | `displayName, items` | 1.10.0 |

There's no true multi-select from a fixed list. For "which rels", use `multitext` (free strings) or several `toggle`s.

## P2. Notifications

- There is a single callback, `onDataUpdated()`, and no separate "filters changed" event. **CONFIRMED** by typings and guide: "called by Obsidian whenever there is a configuration or data change in the vault which may affect your view". There's no documented debounce.
- Observed on 1.15.1 (probe):
  - 3 edits to a note within ~100 ms gave 2 calls (partly coalesced). A single edit gave 1 call, about 0.5–2.5 s after the write.
  - `config.set('depth', 4)` gave 1 call.
  - A filter edit in the `.base` file gave 1 call, with the new result set (5 → 1 entries, and `allProperties` 19 → 17).
  - Splitting the pane and closing the split gave 3 calls, with no data change (probably active-leaf/current-file context changes). There was **no** `onResize` call.
- `onDataUpdated` also needs to react to graph changes outside the base's result set: links can change while the entry list stays the same. Subscribe the view to the plugin's own "graph rebuilt" signal, e.g. a small `Events` emitter fired after `GraphCache` refreshes, registered with `this.registerEvent` in the view.

## P3. Desktop vs mobile

- Nothing in the Bases view API is marked desktop-only in the typings or docs. **CONFIRMED** (absence). Bases itself is a core plugin on mobile too (INFERRED, not tested on a device).
- The view's own risk is WebGL in the mobile WebView. iOS WKWebView (iOS 15+) and current Android System WebView support WebGL2 (INFERRED from platform support, not tested in Obsidian mobile). sigma 3 tries `webgl2` and **falls back to `webgl`** (confirmed in `sigma.esm.js`). sigma 4 calls only `getContext("webgl2")`. On desktop 1.15.1, `canvas.getContext('webgl2')` is truthy (probe).
- If `getContext` fails, sigma throws in its constructor. Wrap construction in try/catch and render a plain text message (`createEl`) instead of crashing the base.

## P4. sigma.js + graphology

Measured with esbuild `--bundle --minify`, gzip -9. The baseline is graphology 0.26 alone (already a dependency): 67.5 KB raw / 13.5 KB gz.

| added on top of graphology | raw | gzip |
|---|---|---|
| **sigma 3.0.3** | **+91.5 KB** | **+24.3 KB** |
| sigma 4.1.2 (latest, released 2026-10/12) | +387 KB | +102 KB |
| graphology-layout-forceatlas2 0.10.1 (sync) | +10.7 KB | +3.0 KB |
| …plus its `/worker` supervisor | +7.7 KB | +2.0 KB |
| graphology-layout 0.6.1 (circular/random) | +8.0 KB | +2.9 KB |

- **Licences:** sigma (3 and 4), graphology, graphology-layout and graphology-layout-forceatlas2 are all **MIT**. sigma's runtime deps are `events` and `graphology-utils` (both MIT). **CONFIRMED** from package.json.
- **Mounting:** `new Sigma(graph, containerEl, settings)`. It appends its own canvases to the container. It throws if the container has zero width or height unless `allowInvalidContainer: true`, so set it, because a base in a background tab may be 0×0. Give the container a CSS class with `height: 100%` (in `styles.css`, not inline).
- **Resize:** sigma 3 listens only to `window` `resize` (`sigma.esm.js:1540`). Pane resizes don't fire that, so use a `ResizeObserver` → `sigma.resize(); sigma.refresh()` (Implication 4).
- **Cleanup:** `sigma.kill()` removes canvases, listeners and WebGL contexts. Call it in the view's `onunload` and from `Plugin.onunload` for every live view (Implication 3). Also `ro.disconnect()`. Browsers cap live WebGL contexts at about 16, so leaked instances do matter.
- **Inline styles:** sigma sets inline positioning on the canvases it creates. That's library-internal DOM; our own code should only use CSS classes (guideline). That's INFERRED to be acceptable, since the guideline concerns plugin-authored styling.
- **Theming:**
  - Colours are strings passed as settings (`defaultNodeColor`, `defaultEdgeColor`, `labelColor: { color }`) or per-node/edge `color` attributes.
  - Obsidian exposes graph variables: `--graph-node`, `--graph-line`, `--graph-text`, `--graph-node-unresolved`, `--graph-node-focused` and `--graph-node-attachment`.
  - Raw `getPropertyValue` can return **unparseable expressions** (probe: `--graph-node-focused` = `hsl(calc(258 - 3), calc(88% * 1.02), calc(66% * 1.15))`), which sigma's colour parser won't handle.
  - Resolving through a swatch element (`color: var(--graph-node)` via a class) gives `rgb(179, 179, 179)` etc. for all of them (probe). **CONFIRMED**
  - `labelFont` should be read from `--font-interface` (resolved font-family string). Re-apply with `sigma.setSettings(...)` on `workspace.on('css-change')` (`d.ts:11133`).
- **Layout:**
  - The plugin doesn't store positions, so layout runs on open.
  - Seed with a deterministic position. `graphology-layout`'s `random` takes an `rng`; or use a hash-based seed from the node key, so the same base opens the same way each time.
  - Then call `forceAtlas2.assign(graph, { iterations: N, settings: forceAtlas2.inferSettings(graph) })` synchronously, with N ≈ 100 for under 1,000 nodes and fewer above that.
  - The worker variant (`FA2Layout` from `graphology-layout-forceatlas2/worker`) builds a Blob-URL Web Worker. It's untested under Obsidian mobile's CSP, so defer it unless sync layout is too slow on the 5,000-note test.
  - Don't re-run layout on `onDataUpdated` when the node set is unchanged; reuse positions.

## P5. Feature detection and `minAppVersion`

- Yes, but detection alone isn't enough: the `BasesView` subclass must also be defined lazily (Implication 1). Pattern:
  - In `onload` (or in `onLayoutReady`), `if (typeof this.registerBasesView === 'function') { const ViewClass = createGraphViewClass(); const ok = this.registerBasesView(...); }`.
  - With esbuild CJS output and `obsidian` as an external, a named import such as `import { BasesView } from 'obsidian'` compiles to a property access `import_obsidian.BasesView` at the point of use. Referencing it **only inside the function body** is therefore safe on old apps (INFERRED from esbuild's CJS interop; verify by grepping the built `main.js` that `extends import_obsidian.BasesView` sits inside a function).
- Keep sigma's import side-effect-free at load. Importing it is fine (no WebGL until `new Sigma`), but all users pay the ~24 KB gz either way. Lazy-loading via a dynamic `import()` isn't available in a single-file `main.js` bundle without extra work, so accept the size.
- `minAppVersion` stays **1.8.7**. Bases-view features need 1.10.0. Using `shouldHide` or `file`/`folder`/`formula` options needs 1.10.2, and §P6 says avoid `shouldHide`.

## P6. Bases API history, 1.10 → 1.16 (from the package CHANGELOG)

- **1.10.0** (public with 1.10.3, 2025-11-11): Bases API introduced: `BasesView`, `registerBasesView`, `BasesViewConfig`, `BasesQueryResult`, `BasesEntry`, and option types then named `ViewOption`/`DropdownOption`/….
- **1.10.2:** `BasesView.createFileForView`, `BasesViewConfig.getEvaluatedFormula`, the `file`/`folder`/`formula` option types, and `shouldHide` on options and groups.
- **1.12.0** (public with 1.12.4, 2026-02-27):
  - **Breaking:** `shouldHide` no longer receives the config. `options(config)` now receives it, so close over it.
  - The option types were renamed with a `Bases` prefix (`ViewOption` → `BasesAllOptions`, etc.). The rename is **type-only**; nothing changes at runtime.
- **1.13–1.16:** the changelog lists no Bases view API changes. 1.16.0 adds `Plugin#registerPropertyType` and the `property-menu` event, neither of which the graph view needs.
- **Guards:**
  1. Don't use `shouldHide`, because its signature differs before and after 1.12. If you must, write `shouldHide: () => …` closing over `config` from `options(config)`, and treat a missing `config` as "show".
  2. Use only option types from 1.10.0 if you want the view on 1.10.0–1.10.1.
  3. Never keep `this.data` or `BasesEntry` objects across `onDataUpdated` calls.
  4. Don't rely on undocumented members seen in the probe (`onResize`, `controller.selectView`, `queryController`).

---

# Phase 4: extra output formats (checked 2026-12-18)

Formats: CSV, GraphML and GEXF alongside graphology JSON.

Sources:
- the npm packages, installed in `/tmp/fmt`;
- XSDs fetched to `/tmp/xsd`;
- a throwaway venv at **`/tmp/fmt-venv`** (Python 3.11; networkx 3.6.1, duckdb 2.0.1, kuzu 0.11.3, lxml). Nothing was installed system-wide.

All sample files are in `/tmp/fmt/samples`.

## Implications for the coder (Phase 4)

1. **Write all three formats by hand.** No dependencies.
   - `graphology-graphml` can't write at all.
   - `graphology-gexf` writes, but it turns object attributes into `"[object Object]"`, emits elements in insertion order, and infers column types from the data.
   - Each writer is about 60–120 lines. Each should be a pure function `(graph, header) => string`, sit beside `serialise.ts`, and be tested byte-for-byte.
2. **Use one sort order everywhere.** Nodes sort by key and edges by key (the same `compare` as JSON). Attribute declarations come in a **fixed list in code**, not inferred from the data, so the schema stays the same between builds.
3. **Encode `props` (object) and `subpaths` (array) as compact JSON strings** in every format. Use `JSON.stringify(sortKeys(v))` so the output is deterministic. The string type is declared, and consumers parse it with `json.loads` / `::JSON`.
4. **Write every declared value explicitly, including `unresolved=false`.** networkx doesn't apply GraphML `<default>` values: the probe showed that node `a.md` came back without `unresolved`. Leave a value out only when it is truly absent (`type` with no type property, edges without `subpaths`).
5. **Add no timestamps to XML or CSV.** Leave out GEXF `lastmodifieddate`. Then the "unchanged → don't write" check works on the whole string, with no `withoutBuiltAt` step.
6. **Escape XML properly in one shared helper:**
   - `&`, `<`, `>`, `"`, and in attributes also `\t`, `\n` and `\r` as `&#9;`, `&#10;` and `&#13;` (GEXF keeps values in attributes, and parsers normalise raw newlines there to spaces);
   - strip C0 controls other than tab/LF/CR, because they are illegal in XML 1.0;
   - replace lone surrogates with U+FFFD.
7. **Output conventions:** UTF-8, **no BOM**, **LF** line endings, and a trailing newline. CSV follows RFC 4180 quoting with LF (§P4-4).
8. **One CSV layout, two files:** `<base>.nodes.csv` and `<base>.edges.csv`. Leave out a Neo4j-header variant (§P4-4).

## P4-1. Libraries

| | `graphology-gexf` | `graphology-graphml` |
|---|---|---|
| Version / licence | 0.13.2 (2024-09) / MIT | 0.5.2 (2022-10) / MIT |
| Writes? | **Yes** (`common/writer.js`) | **No.** Parse only. The README says "parser & writer", but `browser/index.js` and `node/index.js` export only `parse`. CONFIRMED |
| Size (writer only, esbuild minified) | +14.3 KB raw / +4.6 KB gz (incl. `xml-writer`) | n/a |
| DOM/Node | The writer is pure JS (`xml-writer`), with no DOM and no Node. The package entry points also load the parser: `browser/` needs a global `DOMParser` (fine in Obsidian), and the root `index.js` pulls in `@xmldom/xmldom`. Import `graphology-gexf/common/writer.js` directly if you use it. | the parser needs DOMParser/xmldom |
| Deterministic? | Same input gives the same output. But nodes, edges and attribute declarations come in **graph insertion order**, not sorted. Column **types are inferred from the values**, so `count` became `double` when one value was 1.5. The schema can therefore change between builds. | n/a |
| Typed attrs / arrays / objects | Booleans and numbers are typed. Arrays become `liststring` (1.3 output `[#h1, #^b]`: unquoted, so ambiguous if an item contains `, `). **Objects become `"[object Object]"`** (CONFIRMED by running it on our sample). It has `formatNode`/`formatEdge` hooks to pre-stringify. | n/a |
| Other | In 1.2 mode it writes a malformed viz namespace (`http:///www.gexf.net/1.1draft/viz`). | n/a |

Other maintained graphology writers: none for GraphML or CSV. The graphology ecosystem only has `graphology-gexf` (writer) and `graphology-svg`. Hand-written writers give us sorted, fixed-schema output for about 200 lines in total, with no new dependency. **Recommendation: write GraphML, GEXF and CSV by hand.**

## P4-2. GraphML

This structure validated against the GraphML 1.0 XSD with `xmllint --schema`, and networkx 3.6.1 `read_graphml` loaded it as a `MultiDiGraph` with 3 nodes and 3 edges, the edge ids as keys, and typed values. CONFIRMED.
```xml
<?xml version="1.0" encoding="UTF-8"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">
  <key id="label"      for="node" attr.name="label"      attr.type="string"/>
  <key id="type"       for="node" attr.name="type"       attr.type="string"/>
  <key id="unresolved" for="node" attr.name="unresolved" attr.type="boolean"/>
  <key id="props"      for="node" attr.name="props"      attr.type="string"/>  <!-- JSON object -->
  <key id="rel"        for="edge" attr.name="rel"        attr.type="string"/>
  <key id="count"      for="edge" attr.name="count"      attr.type="int"/>
  <key id="subpaths"   for="edge" attr.name="subpaths"   attr.type="string"/>  <!-- JSON array -->
  <graph id="G" edgedefault="directed">
    <node id="b.md"><data key="label">B</data><data key="type">person</data>
      <data key="unresolved">false</data><data key="props">{"status":"done"}</data></node>
    <edge id="<edge key>" source="a.md" target="b.md"><data key="rel">related</data>
      <data key="count">2</data><data key="subpaths">["#h1","#^b"]</data></edge>
  </graph>
</graphml>
```
- **Key ids:** use readable ids equal to `attr.name`. They're unique across node and edge keys here. networkx and Gephi both use `attr.name`. Gephi maps a node key named `label` to its Label column (INFERRED from Gephi's importer conventions; Gephi wasn't available to test).
- **Multigraph:** GraphML has no "multi" flag. Parallel edges are simply allowed. Give **every edge an `id`** (our stable edge key). networkx uses it as the multigraph key and returns a `MultiDiGraph` when it sees parallel edges (CONFIRMED). The optional `parse.*` attributes aren't needed.
- **Values:** `attr.type` is one of `boolean|int|long|float|double|string`. `count` is `int`. Arrays and objects are JSON strings, since GraphML has no list type.
- **Omit `<default>`.** networkx ignores it (Implication 4).
- **Optional for Gephi:** Gephi uses a numeric edge `weight`. GraphML has no native weight, so Gephi users can map `count` themselves. Don't add a duplicate key.
- The official XSD host `graphml.graphdrawing.org` was **down** ("Service not available"). I validated with a copy of `graphml.xsd` + `graphml-structure.xsd` from github.com/YaccConstructor/QuickGraph plus W3C `xlink.xsd`, with schemaLocations rewritten to local files (`/tmp/xsd/gml`).

## P4-3. GEXF

**Use GEXF 1.3.** The 1.3 XSD is complete on gexf.net and on github.com/gephi/gexf `specs/1.3`. networkx 3.6.1 supports `1.1draft`, `1.2draft` and `1.3` (`GEXF.versions`). Gephi 0.9+ reads 1.3 (INFERRED). This structure validated against the 1.3 XSD, and networkx `read_gexf` loaded it as a `MultiDiGraph` with 3 nodes and 3 edges, typed values, and `weight` as a float (CONFIRMED):
```xml
<?xml version="1.0" encoding="UTF-8"?>
<gexf xmlns="http://gexf.net/1.3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://gexf.net/1.3 http://gexf.net/1.3/gexf.xsd" version="1.3">
  <meta><creator>link-graph</creator></meta>            <!-- no lastmodifieddate -->
  <graph defaultedgetype="directed" mode="static">
    <attributes class="node">
      <attribute id="type" title="type" type="string"/>
      <attribute id="unresolved" title="unresolved" type="boolean"/>
      <attribute id="props" title="props" type="string"/>   <!-- JSON object -->
    </attributes>
    <attributes class="edge">
      <attribute id="rel" title="rel" type="string"/>
      <attribute id="count" title="count" type="integer"/>
      <attribute id="subpaths" title="subpaths" type="string"/>  <!-- JSON array -->
    </attributes>
    <nodes>
      <node id="b.md" label="B"><attvalues>
        <attvalue for="type" value="person"/><attvalue for="unresolved" value="false"/>
        <attvalue for="props" value="{&quot;status&quot;:&quot;done&quot;}"/></attvalues></node>
    </nodes>
    <edges>
      <edge id="<edge key>" source="a.md" target="b.md" kind="related" weight="2"><attvalues>
        <attvalue for="rel" value="related"/><attvalue for="count" value="2"/>
        <attvalue for="subpaths" value="[&quot;#h1&quot;,&quot;#^b&quot;]"/></attvalues></edge>
    </edges>
  </graph>
</gexf>
```
- **Label:** `label` is a native node attribute in GEXF. Don't declare it as a column.
- **Types:** GEXF 1.3 types are `integer|long|double|float|boolean|liststring|…|string`. Use `integer` for `count`.
- **Parallel edges:** set `kind="<rel>"`, which the XSD accepts.
  - Gephi (0.9.3+) keeps parallel edges only when they differ in `kind`/type; otherwise it merges them (INFERRED from Gephi docs and behaviour; not tested).
  - Our parallel edges always differ by `rel`, because identical links are already merged into `count`, so `kind=rel` loses nothing.
  - networkx ignores `kind` (its reader never reads it), so **also** keep `rel` as an attvalue.
- **Weight:** set `weight="<count>"` (native GEXF edge weight, used by Gephi's layout and metrics; networkx exposes it as `weight`).
- **Lists:** use JSON strings, not `liststring`. The 1.3 liststring syntax `[a, b]` has no escaping rule for commas, and the 1.2 syntax is `a|b`. JSON is unambiguous and the same as in GraphML and CSV.
- **XSD sources:** the gexf.net 1.3 `data.xsd`/`hierarchy.xsd` URLs return HTML, but 1.3's `gexf.xsd` only includes `viz.xsd` and `dynamics.xsd`, which are available. Copies are in `/tmp/xsd/g13`, from gephi/gexf `specs/1.3`.

## P4-4. CSV

Neutral layout. Tested and CONFIRMED in DuckDB `read_csv` (auto-detect) and in Kùzu `COPY … (header=true)`:
```
<base>.nodes.csv:  id,label,type,unresolved,props
<base>.edges.csv:  source,target,rel,count,subpaths
```
- **RFC 4180 quoting:**
  - Separator `,`.
  - Quote a field if it contains `,`, `"`, CR or LF, or has leading or trailing spaces. Double the inner quotes (`""`). Never use a backslash escape.
  - The header row comes first.
  - Booleans are `true`/`false`. `count` is a decimal integer.
  - A field that is absent or null is **empty, unquoted**: DuckDB and Kùzu both read it as NULL (CONFIRMED). Write an empty string, if one ever occurs, as `""`. DuckDB treats `""` as an empty string only with `allow_quoted_nulls=false`, so avoid relying on that distinction.
  - Deterministic: rows sorted by `id` / edge key, and a fixed column order.
- **Line endings:** **LF.** RFC 4180 says CRLF, but DuckDB, Kùzu, Neo4j, pandas and networkx all accept LF, and LF avoids churn in git and sync tools. **No BOM**: DuckDB reads a BOM as part of the first column name unless handled, and Kùzu/Neo4j don't expect one.
- **Edge `id` column?** Leave it out. Kùzu's REL `COPY` needs FROM and TO as the first two columns. The edge key is a hash, and consumers who need it can use the JSON or XML output.
- **What each tool prefers:**
  - **DuckDB `read_csv`:** any header. It auto-detects types: `unresolved` came back as BOOLEAN, `count` as BIGINT and `props` as VARCHAR, and `props::JSON->>'status'` works. CONFIRMED. Document `types={'type':'VARCHAR'}` for robustness, because the sniffer could guess wrong for a column that's all empty or all numeric.
  - **Kùzu `COPY FROM`:** columns are matched **by position** to a table created beforehand. For a REL table, the first two columns must be the FROM and TO primary keys. With `header=true` the header is skipped. Tested: `CREATE NODE TABLE Note(id STRING, label STRING, type STRING, unresolved BOOLEAN, props STRING, PRIMARY KEY(id))` and `CREATE REL TABLE Link(FROM Note TO Note, rel STRING, count INT64, subpaths STRING)` loaded both files. CONFIRMED.
  - **Neo4j `neo4j-admin database import`** (2026.02.2, local Homebrew; needed `JAVA_OPTS=--add-opens=java.base/java.nio=ALL-UNNAMED` under JDK 25):
    - It needs typed headers: `id:ID,label,type,unresolved:boolean,props` and `:START_ID,:END_ID,:TYPE,count:long,subpaths`.
    - Separate header files plus `--auto-skip-subsequent-headers=true` imported, but **the neutral header row was imported as an extra node** (4 nodes instead of 3), because it isn't identical to the typed header. CONFIRMED.
    - So neo4j-admin needs Neo4j-specific headers inside the data files.
    - Neo4j's Cypher `LOAD CSV WITH HEADERS` works with the neutral layout (INFERRED; no running server to test).
- **Recommendation:** ship only the neutral layout. Put two copy-paste snippets in the README, one Kùzu DDL + COPY and one Neo4j `LOAD CSV` (`MERGE (:Note {id: row.id}) …`). **Leave out a Neo4j-header variant.** It would be a second schema to keep byte-stable, and `:TYPE` would turn `rel` into relationship types, which is a modelling decision for the user.

## P4-5. Validation tools on this Mac

| Tool | Status |
|---|---|
| `xmllint` | `/Users/kim/miniconda3/bin/xmllint` (libxml 2.10.4). Works with `--schema`. |
| GraphML XSD | Official host down. Local copy at `/tmp/xsd/gml/graphml.xsd` (QuickGraph mirror + W3C xlink.xsd, schemaLocations localised). Sample **validates**. |
| GEXF 1.3 XSD | `/tmp/xsd/g13/gexf.xsd` (+ viz, dynamics; from gephi/gexf). Sample **validates**. A RelaxNG `gexf.rng` is also in that repo. |
| GEXF 1.2draft XSD | `/tmp/xsd/g12/` (complete from gexf.net). |
| networkx | **Not** in the system python3 (miniconda 3.11.5). Available in throwaway venv `/tmp/fmt-venv` (networkx 3.6.1). |
| DuckDB / Kùzu | No CLIs. The Python packages are in `/tmp/fmt-venv`. |
| Neo4j | `/opt/homebrew/bin/neo4j-admin` 2026.02.2 (needs the `--add-opens` JAVA_OPTS above under JDK 25). |
| Gephi | Not installed. Gephi behaviour above is INFERRED. |

For CI or repeatable checks, add a dev-only script, e.g. `scripts/validate-formats.sh`. It would run xmllint against vendored XSDs in `tests/fixtures/xsd/` and use a networkx/duckdb round-trip in a temp venv. Vendor the XSDs, because the GraphML host is unreliable.

---

# Release readiness: 1.0.0 (checked 2026-12-18, HEAD 5ccfe4c)

> These checks were made for Graph Export 1.0.0. For Link Graph 0.0.1, the id `link-graph` and
> the name "Link Graph" were re-checked as unique on 2026-12-18.

## Where the rules live now

- **`validate-plugin-entry.yml` no longer exists.** It was removed from obsidianmd/obsidian-releases on **2026-05-15** in commit `d4f0694` ("remove PR templates & validation actions"), together with the PR templates. I read its last version (`791be02`, 2025-10-17) from git history, because the store's automated review very likely carries the same checks forward. **CONFIRMED** (git history).
- **Submission has moved to the community directory.** Source: https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin, **CONFIRMED**:
  1. Sign in at **community.obsidian.md** with an Obsidian account and link GitHub. This verifies repo ownership.
  2. "Add your plugin". The directory reads `manifest.json` at **HEAD of the default branch**.
  3. Review is **automatic** and its feedback appears in the directory. Fixes go out as a new release with a higher version. The plugin isn't installable until the automated-review errors are resolved.
- The community.obsidian.md homepage doesn't describe the automated checks. I found no public description of the review bot.
- The obsidianmd team publishes `eslint-plugin-obsidianmd`, and the review very likely runs it (INFERRED). I ran **0.6.0 (latest)** on a scratch copy; results are below.
- https://docs.obsidian.md/Developer+policies and …/Submission+requirements+for+plugins both return "Not Found" now. Policy items below marked INFERRED come from earlier versions of those pages.
- From https://docs.obsidian.md/Reference/Manifest, **CONFIRMED**:
  - Required: `id`, `name`, `version` (x.y.z), `minAppVersion`, `description`, `author`, `isDesktopOnly`. Optional: `authorUrl`, `fundingUrl`.
  - `id`: lowercase letters and hyphens, not ending in `plugin`, not containing `obsidian`.
  - `name`: Basic Latin. Only `-`, `+` and `()` as punctuation. No emoji. No "Obsidian", "Obsi-" or "-sidian". Not a core plugin or feature name (examples given: "Live Preview", "Bases"). No "Plugin". Must be unique.

## Rules from the last validator (`791be02`), checked against the repo

| Rule | Repo | OK? |
|---|---|---|
| id `^[a-z0-9-_]+$`, no `obsidian`, not ending in `plugin`, unique, not a removed id | `graph-export`. Not in `community-plugins.json` (11,834 entries) or `community-plugins-removed.json` | ✅ |
| name: no `obsidian`, not ending in `plugin`, not starting `Obsi` or ending `dian`, unique | `Graph Export`. Unique; the closest is `Export Graph View` (`export-graph-view`) | ✅ |
| name is not a core feature name (Manifest page) | "Graph Export" contains "Graph" (core "Graph view"), but 38 listed plugins start with "Graph" | ✅ (low risk, INFERRED) |
| description: no `obsidian`, no "this plugin", ends in `.?!)`, ≤ 250 chars | "Keeps a file with the link graph of your vault, with each link typed by where it came from." (94 chars, ends in `.`) | ✅ |
| author is not an email address | `Kim Gunnarsson` | ✅ |
| manifest keys ⊆ {id, name, description, author, version, minAppVersion, isDesktopOnly, authorUrl, fundingUrl, helpUrl}, all required present | yes; no `authorUrl`/`fundingUrl` | ✅ |
| `authorUrl` not obsidian.md and not the plugin repo | absent (optional) | ✅ |
| `fundingUrl` only for donation services | absent | ✅ |
| version `^[0-9.]+$`; a release tagged exactly `version` contains `main.js` and `manifest.json` | `1.0.0`; `release.yml` triggers on any tag and uploads `main.js`, `manifest.json` and `styles.css` under the tag name, with no `v` prefix | ✅ (once tagged `1.0.0` and the draft published) |
| repo has a LICENSE | MIT, `LICENSE` at the root; GitHub detects `mit` | ✅ |
| issues enabled (warning) | enabled | ✅ |
| **repo is public** (needed for the directory to read HEAD and download releases) | **`PRIVATE`** | ❌ |

## Manifest, versions and build

- **`minAppVersion` 1.8.7.** It matches the highest *unconditional* API (`loadLocalStorage`/`saveLocalStorage`, 1.8.7). Bases (1.10.0) and the CLI (1.12.2) are feature-detected (`register-view.ts`, `cli.ts`). `npm run build` runs `scripts/check-load.mjs`: "main.js loads without WebGL2RenderingContext". ✅
- **`versions.json`** is `{"1.0.0": "1.8.7"}`, consistent with the manifest. `npm version` (via `version-bump.mjs`) keeps both in sync. ✅
- **`isDesktopOnly: false`.** The bundle's only `require` is `require("obsidian")` (×3), with no Node or Electron modules, and `src/sigma-adapter.ts` requires sigma lazily, inside the bundle. ✅
- **Release workflow:**
  - It creates a **draft** release, which Kim must **publish** by hand. The directory and the app can't see drafts (INFERRED: drafts aren't public).
  - It attests build provenance for `main.js`/`styles.css`. ✅
  - Assets: `main.js` 202 KB (52.7 KB gzipped) and `styles.css` 0.9 KB.
- `main.js` is git-ignored and not committed. ✅ `package.json` `name` is `obsidian-graph-export`, which isn't used by the store. ✅
- The `README.md` exists and its first line is the title "Graph Export". The directory shows a README excerpt, so the opening paragraph matters. ✅

## Code against the guidelines and policies

Scanned `src/` and the built `main.js`:
- **Network:** no `fetch`, `requestUrl`, XHR, WebSocket or `sendBeacon` in `src/` or `main.js`. The only URLs in the bundle are XML namespace and schema identifiers (GraphML, GEXF, XSI), written as text into the output files and never fetched. `scripts/validate-formats.mjs` downloads XSDs, but it is dev-only and not shipped. ✅ The README says "No network calls". ✅
- **Telemetry, ads, accounts, payments:** none. ✅ Files outside the vault: none (Vault API only). ✅
- **DOM:** no `innerHTML`, `outerHTML` or `insertAdjacentHTML`. No `.style.`, `setCssStyles` or `setCssProps` in `src/`. Theme colours are resolved through `.graph-export-swatch.*` classes in `styles.css` (`var(--graph-*)` used only in CSS). ✅ sigma's own canvas styling is library-internal.
- **Console:** only `console.error` (5 calls, all on failures). ✅
- **Commands:** a single command, `id: 'rebuild'`, `name: 'Rebuild export file'`. It has no plugin-name prefix (Obsidian adds that) and **no default hotkeys**. ✅
- **Other:** no global `app`, no `vault.adapter`, no `workspace.activeLeaf`. ✅
- **Lint:**
  - With the repo's `eslint-plugin-obsidianmd@^0.4.0`: 0 errors, 1 warning.
  - With **0.6.0 (latest)**: **1 error**, `src/load-sigma.ts:8`: "Unused eslint-disable directive (no problems were reported from '@typescript-eslint/no-require-imports' or 'no-undef')". The 0.6.0 recommended config no longer flags that `require`, so the disable comment is now reported as unused.
  - Plus the same **warning** in `src/settings.ts:13`: `obsidianmd/settings-tab/prefer-setting-definitions` (no `getSettingDefinitions()`, so settings won't appear in Obsidian's settings search on 1.13+).

## Must change before tagging 1.0.0

1. **Make the GitHub repo public** (`gh repo edit kimgunnarsson/obsidian-graph-export --visibility public --accept-visibility-change-consequences`). Without this, the directory can't read the manifest at HEAD or download the release.
2. **Upgrade `eslint-plugin-obsidianmd` to `^0.6.0`** and fix the error it reports. The automated review probably runs the current rules. The fix is to delete the eslint-disable comment on `src/load-sigma.ts:8`, if it is unused under the project's lint config with 0.6.0. Check that `npm run lint` passes with 0.6.0 before you delete it.
3. **After pushing the tag `1.0.0`, publish the draft release** that `release.yml` creates. Then add the plugin at community.obsidian.md.

Nothing in `manifest.json`, `versions.json`, the description, LICENSE or the tag format needs to change. **Keep the current description:** "Keeps a file with the link graph of your vault, with each link typed by where it came from."

## Optional

- **`authorUrl`:** add `"authorUrl": "https://github.com/kimgunnarsson"`. It is allowed as long as it isn't the plugin repo.
- **`fundingUrl`:** add it only if Kim has a donation link. Otherwise leave it out, as now.
- **Settings search:** implement `getSettingDefinitions()` (declarative settings API, 1.13+) to clear the lint warning. Feature-detect it, because `minAppVersion` is 1.8.7. Skipping it is fine for 1.0.0, since it's a warning.
- **Repo description:** set the GitHub repo "About" text (currently empty), e.g. the manifest description.
- **README:** a one-line "Requirements" note: Obsidian 1.8.7+, graph view 1.10+, CLI 1.12.2+. The README already mentions the version for each feature.
- **Release workflow:** add `--verify-tag` to `gh release create`, and a check that the tag equals `manifest.json` `version` (fail fast on a `v1.0.0` tag).
- **`version-bump.mjs`** writes `manifest.json` without a trailing newline (sample-plugin behaviour), which is cosmetic.

---

# sigma v4: what the migration found (2026-12-18, sigma 3.0.3 → 4.1.2)

4.1.2 (2026-12-17) was the latest release, and `main` held no later library changes. Everything sigma-specific is in `src/sigma-adapter.ts` and `src/sigma-parts.ts`.

## Workarounds removed

| v3 workaround | v4 |
|---|---|
| Private `displayedNodeLabels`, to know which labels can be hit | Gone. The view draws names on its own canvas (`sigma.createCanvas`), so it knows which it drew |
| `defaultDrawNodeLabel` override, `forceLabel`, `labelRenderedSizeThreshold: 0` | `renderLabels: false` plus that canvas, drawn on `afterRender` |
| Empty `defaultDrawNodeHover` | `styles` given in full, with no hover backdrop |
| Patched `camera.animate` (0 duration divided 0 by 0) | Not needed: v4 handles a duration of 0 |
| Compound arrow program with an overridden `processVisibleItem`, for the head colour | `extremityArrow` plus our edge layer, which colours the head by `ctx.distanceToTarget` |
| Edge colours blended toward the background, and premultiplied head colours | Real alpha, from the edge layer. Nodes are still blended into the background, so links do not show through them |

**Not** v4's label system: its label margin is one value for all nodes, so a single name cannot slide down on hover.

## Traps

- **Line width:** `antiAliasingFeather` has no effect on edges. A line asked for at 1.8 device px carries the same ink as v3's (measured 0.97–0.99 of it), but spread a little softer.
- **Arrow sizes** (`lengthRatio`, `widthRatio`) are in **half** line widths.
- **`getNodeDisplayData` returns a copy.** Calling it for 2,000 nodes on each render cost about 9 ms.
- **Reducers:** `data` is the styled display data; graph attributes are the third argument. `opacity` is now a built-in display field.
- **Picking is asynchronous** (GPU read-back), so `enterNode` comes after the `mousemove` that caused it, and again when nodes move under a still pointer.
- **Pointer events:** moves and releases are taken from the global `document`, and **clicks are made from `pointerup`**, so pop-out windows need them forwarded (`captor.handleMove` / `handleUp`). `event.original.detail` is 0; the click count comes from `mousedown`.
- **Synthetic tests** must dispatch `PointerEvent`s; `MouseEvent` `mousemove` does nothing.
- `itemSizesReference` defaults to `"positions"`; we set `"screen"`.
- `require('sigma')` still reads `WebGL2RenderingContext` at load, so the lazy load and `check-load.mjs` stay. There is no WebGL1 fallback; the adapter throws `NoWebGL2` first.

## Making it fast

A full `refresh()` is about 30 ms at 2,000 nodes and 5,000 edges, nearly all inside sigma. Restyling every item on each frame of a hover fade cost that much per frame.

- **Highlighting is in the shaders.** Each node and edge carries a `lit` attribute: one bit per thing hovered or pinned that it belongs to (`src/highlight.ts`, eight slots). With all eight taken, the weakest one that is neither hovered nor pinned makes way; what goes without is no longer lit. The fade is eight weights in two `vec4` uniforms. A frame of a fade is `refresh({ partialGraph: {}, skipIndexation: true })`; only items whose bits change are restyled.
- **Not v4's states, styles or depth layers:** they pick a style per item, with no shared fade factor to animate.
- **Edge layer hooks run before `useProgram`**, so uniforms set in an edge layer's `lifecycle.beforeRender` go to the previous program and the edges silently vanish. Declare them in `layer.uniforms` (with getters) instead. Node layers get them as arguments, after the attributes.
- **`scheduleRefresh` still runs the reducers at once;** only the drawing is deferred.
- **Contexts:** `kill` loses sigma's own context. Our support probe runs once and loses its own. A context that is not restored within 3 s brings up a message.
- **Pixel ratio:** sigma reads the main window's `devicePixelRatio` for its canvases and offers no setting. Our widths, sizes and names use the ratio of the graph's own window.
- **First draw:** above 500 nodes the last layout slice, the renderer (shader compile, on an empty graph) and the first graph are separate tasks. All programs are compiled by the constructor.
- **Bundle:** esbuild keeps every export of a module asked for with `require`, so the lazy load goes through `src/sigma-parts.ts`, which re-exports only what is used. The rest is sigma's core, including its label and shader generators, which the constructor needs.

## Cost (desktop, DPR 2, 120 Hz, 2,000 notes)

| | v3 | v4, first pass | v4 |
|---|---|---|---|
| `main.js` raw / gzip -9 | 257 / 72 KB | 589 / 159 KB | 546 / 149 KB |
| Longest first-draw task | 114–137 ms | 246–327 ms | 122–141 ms |
| Frame while a hover fades (median / p95) | 17 / – ms | 33 / – ms | 8 / 9 ms |
| Pointer sweeping the graph (median / p95) | 17 / 26 ms | 10 / 60 ms | 8 / 17 ms |
| Drag (median / p95) | 8 / 17 ms | 8 / 33 ms | 8 / 10 ms |

## Licence

**MIT** for 4.1.2 (`package.json` `license`).

---

# Core graph calibration (measured 2026-12-18)

> **Re-verified after interference.** coder was using graph-export-test-vault during the first pass: it switched tabs, reloaded the plugin, sent synthetic mouse moves, took screenshots, and set and cleared CDP media emulation. So every measurement was **redone** once the vault was quiet, in a fresh, visible, active core-graph tab.
>
> Checks before the redo:
> - no `prefers-reduced-motion`;
> - `prefers-color-scheme: dark`, and the body has `theme-dark`;
> - DPR 2, canvas 3424 px for 1712 CSS px, `antialias: true`.
>
> Results of the redo:
> - **Hover:** 273 frames at a median of 8.3 ms. Every easing ratio was 0.9000 ± 0.0002 for the label shift, the non-neighbour alpha, the other-link alpha and the hover-out. The end states and the A→B retarget matched the first pass exactly.
> - **Zoom and text fade:** all 52 samples matched `nodeScale = 1/√scale`, circle scale `0.08·nodeScale`, line height `1/scale`, label offset `13·nodeScale` and the text-fade formula, with 0 mismatches.
> - **Arrows:** the first pass had read arrow alpha mid-fade, so that row below is corrected.
> - **Restore:** `.obsidian/graph.json` is byte-identical before and after.

Measured on Obsidian 1.15.1 desktop, graph-export-test-vault, dark theme, a DPR 2 display at 120 Hz (8.3 ms frames). These are behaviour numbers only, read through `eval` from the core graph leaf's `view.renderer` (PIXI objects: `node.circle`, `node.text`, `link.line`, `link.arrow`, `renderer.scale`, `nodeScale`, `textAlpha`). No Obsidian code was copied.

Method:
- **Hover:** set `highlightNode` and held it (the synthetic pointer isn't really over the node, so the app's own hit test would clear it after one frame), then read values on each `requestAnimationFrame`.
- **Zoom:** set `scale`/`targetScale` and stepped the renderer's `renderCallback` synchronously, in a pop-out leaf, so I didn't disturb the coder's main-window screenshots.
- **Restored:** all graph leaves closed, and `.obsidian/graph.json` diffed identical to a backup taken first. Text-fade and arrow values were changed only in memory and then reset.

**Units.** Positions are in the renderer's world units. At `scale = 1` one world unit is one **device pixel**: the canvas backing store is CSS size × DPR (900 CSS px → 1800 px), `renderer.resolution = 1`, and the hover hit test runs on device-px positions. **At DPR 2, divide by 2 to get CSS px.** Not checked on a DPR 1 screen.

## Constants (use these)

| Thing | Core graph value |
|---|---|
| Label position | **Below** the node, **centred** horizontally (anchor x 0.5, y 0 = top-centre) |
| Label top offset from node centre | **`(nodeRadius + 5)` world units** (radius 8 → 13; radius 9.95 → 14.95) |
| Label font size | **16** world units at radius 8; 16.49 at radius 9.95 (consistent with `14 + radius/4`, but only two data points). Interface font. Text resolution 2 |
| Node radius | 8 minimum. A node with 10 links had radius 9.95; the formula is not determined (too few nodes) |
| Zoom scaling of nodes, labels, offsets and hover shift | world size × `nodeScale`, where **`nodeScale = 1/√scale`**, so the **on-screen size ∝ √scale** (nodes and labels grow only with the square root of the zoom) |
| Link thickness | **1 device px on screen at every zoom** (world `1/scale`, `lineSizeMultiplier` 1). **Unchanged when highlighted** |
| Arrows (off by default) | **8 device px on screen at every zoom** (world `8/scale`). Tip at `targetRadius·nodeScale + 1` world units from the target centre (9 at 1×, 6.657 at 2×, 12.314 at 0.5×). Colour `--graph-text` (#dadada here). **Alpha `= clamp(scale − 0.3, 0, 0.5)`**: 0 at ≤ 0.3×, 0.2 at 0.5×, 0.5 at ≥ 0.8×. It doesn't depend on the text-fade setting, and it eases with the same 0.1-per-frame approach |
| Text fade by zoom | **`textAlpha = clamp(1 + log2(scale) − textFadeMultiplier, 0, 1)`**: a linear ramp across one octave of zoom, and the label is hidden when the value is 0. Default multiplier 0 → invisible at ≤ 0.5×, fully visible at ≥ 1×. Fits all 52 samples (multiplier −1, 0, 1, 2) to 3 decimals |
| Unresolved nodes at rest | circle alpha **0.5** |
| Rendering | WebGL `antialias: true`; canvas at device-pixel resolution (DPR used) |

## Hover

| Item | On hover |
|---|---|
| Hovered node | **No size change**. Colour animates to the accent: observed asymptote `#8a5cec`, with `--interactive-accent` = `#8a5cf5` in this theme; the last channel stops a few units short, see the note below. Label **moves down 15 world units** (label top 13 → 28 at radius 8); alpha, scale and font size unchanged |
| Neighbour nodes and labels | **Unchanged**: alpha 1, no shift, no colour change |
| Non-neighbour nodes **and their labels** | alpha **1 → 0.2** |
| Links touching the hovered node | alpha stays 1; colour `--graph-line` `#3f3f3f` → accent (observed asymptote `#8153ec`); thickness unchanged |
| Other links | alpha **1 → 0.2** |
| Hovered label when zoomed out (`textAlpha` 0) | **shown** at alpha 1, moved down 15. Neighbour labels stay hidden |

**Timing.** Every animated property uses the same curve: a **per-frame exponential approach, `v += (target − v) × 0.1` each frame**. CONFIRMED by exact ratios: label shift 1.5, 2.85, 4.065, 5.159…; non-neighbour alpha 0.92, 0.848, 0.7832…
- It is **frame-based, not time-based**: the ratios stay exactly 0.9 although frame gaps varied between 7.5 and 9.3 ms. So the wall-clock speed depends on the refresh rate.
  - At **120 Hz** (what Kim sees on this Mac): 50% after 6.6 frames ≈ **55 ms**, 90% ≈ **182 ms**, 99% ≈ **364 ms**. Time constant τ ≈ **79 ms**.
  - At **60 Hz**, the same curve is twice as slow: τ ≈ 158 ms, 90% ≈ 365 ms.
- **Hover-out** uses the same rate back to rest; it is symmetric.
- **Retargeting A → B:** nothing resets. Each node and link eases independently from its current value toward its new target, at the same 0.1 per frame. A's label eases up while B's eases down; an item that is a non-neighbour of both stays at 0.2; links to A fade 1 → 0.2 while their colour eases back.
- **Colour easing caveat:** colour is eased per channel with integer rounding. After hover-out the node settled at `#aaaab3`, not its original `#b3b3b3`, and the accent targets stop just short. This is a quirk in core, so don't copy it. Ease colours as floats.

**For our view:**
- Use a time-based exponential `1 − exp(−dt/τ)` with **τ ≈ 80 ms**. That matches what core looks like at 120 Hz and stays consistent at 60 Hz.
- Hover shift: label down by `15·nodeScale` world units, i.e. 15·√scale device px on screen.
- Fade non-neighbours (nodes, labels, links) to alpha 0.2.
- Colour the hovered node and its links with the accent; don't change sizes.
- Always show the hovered label regardless of zoom fade.

## Not measured

- Node radius formula beyond the two observed points.
- Tag, attachment and colour-group nodes.
- Behaviour on a DPR 1 or 60 Hz display; the 60 Hz figures above are derived from the per-frame rate, not measured.
- Light theme colours.
- Drag behaviour and physics.
- Touch.
- Arrow alpha during hover (only the zoom-dependent value at rest was measured).

---

# Groups: colouring nodes (checked 2026-12-18, plugin 1.1.1)

Probed in graph-export-test-vault on Obsidian 1.15.1.

Setup:
- `.obsidian/graph.json` was backed up first.
- Temporary notes went in `_probe/` (with tags, a list property, an empty property and "zebra" text), plus a probe base and a throwaway Bases view registered on the loaded plugin.
- Core group queries were tested one at a time by writing a single-group `graph.json` with the graph closed, opening the core graph, reading `node.color` from its renderer, and comparing with `obsidian search query=… format=json`.

Restore: `_probe/` deleted, probe leaves closed, the plugin reloaded (which drops the probe view), and `graph.json` byte-identical to the backup.

## Recommendation

1. **v1: colour by the base's own Group (Bases `groupedData`).** It's public, needs no parsing, and updates through `onDataUpdated`. Bases supplies **no colours**, so assign them ourselves: a fixed palette in a stable order, e.g. sorted group key → palette index. Optionally use a per-view option to map key → colour. Give "no value" (`hasKey() === false`) the neutral node colour.
2. **Core graph colour groups: offer them only as an opt-in subset, or not at all.**
   - The queries are evaluated by the **full search engine**: content, regex, `line:`, `section:`, properties. There is **no public API** to run a query.
   - A subset that only uses the metadata cache (`path:`, `file:`, `tag:`, `[prop:value]`, `OR`, `-`, parentheses, quoted phrases matched against the file name) is about 150 lines and reproduces core for those operators.
   - Plain words in core also match **file content**. A metadata-only subset will diverge there, so treat groups containing plain text or unsupported operators as unsupported. Say so in the settings and skip them; don't approximate. Reading every file's content to imitate core is not worth it.
   - Don't use the private search plugin internals.

## 1. Bases grouping, as received by a `BasesView`

Typings (`d.ts`): `BasesQueryResult.groupedData: BasesEntryGroup[]`; `BasesEntryGroup { key?: Value; entries: BasesEntry[]; hasKey(): boolean }`. `groupBy` in `BasesConfigFileView` is typed as an empty object, so its shape isn't documented. There's no colour anywhere in the Bases types. **CONFIRMED**

Observed (probe), **CONFIRMED**:
- **File format:** the toolbar writes `groupBy: { property: <id>, direction: ASC|DESC }` into the view's entry in the `.base` file. Note properties are written with the **bare name** (`property: type`); Obsidian rewrote `note.type` to `type` in another view. File properties keep the prefix (`file.folder`).
- **Changing grouping:** editing the `.base` file, which is what the toolbar does, gave **exactly one `onDataUpdated`** per change, with regrouped `groupedData`. `this.config.set('groupBy', …)` from the view **fired `onDataUpdated` but did not regroup**, so don't set grouping from code.
- **Keys** are `Value` objects; use `key.toString()` for a label and `Value.equals` to compare.
  - String property → a `StringValue`-like key (`"hub"`).
  - **Empty string** `""` is a real group (`hasKey() === true`, `isTruthy()` false).
  - **Missing property** → a `NullValue` key with `hasKey() === false`, and that group is **always last** (in ASC and in DESC).
- **List properties are NOT exploded.** A note with `type: [hub, person]` forms its own group with a `ListValue` key, `toString()` = `"hub, person"`; it isn't added to the "hub" and "person" groups. The same goes for `note.tags`: `[proj/alpha, Mixed]` → one group `"#proj/alpha, #Mixed"`. If we want per-tag colours we must explode `entry.getValue(...)` ourselves and choose a rule (e.g. first element).
- **Order:** groups are sorted by key string, ASC (empty string first) or DESC, with null last either way. Entries within a group keep the base's sort.
- **`file.folder`:** keys like `"_probe"`, `"People"`; the root folder is `"/"`.
- **No grouping:** a single group whose key is null or empty and `hasKey() === false`, holding all entries.

## 2. Core graph groups (`graph.json`)

- **Format (CONFIRMED):** `"colorGroups": [{ "query": "<search query>", "color": { "a": <0..1>, "rgb": <int 0xRRGGBB> } }]`. For example `{"query":"path:Projects","color":{"a":1,"rgb":16711680}}` colours Projects notes red.
- **Precedence:** the **first matching group wins**. Alpha matched both `path:Projects` (1st, red) and `Lovelace` (2nd, green) and was red.
- **Alpha:** a group with `a: 0.5` still gave nodes `color.a = 1` and circle alpha 1, so core ignores `a` for node fill (observed once).
- **Unresolved nodes are never coloured** by these queries (`path:Sub` didn't match the unresolved `Projects/Sub/Deep/Leaf`).
- **Non-Markdown files:** core colours them too (e.g. `.base` files matched `-path:_probe`). CLI `search` returns Markdown only.
- **Local graph has its own groups:** they're stored in the leaf's view state (`options.colorGroups`, so in `workspace.json`), not in `graph.json`. A local graph opened while `graph.json` had a group showed `colorGroups: []`, so it **doesn't inherit** global groups.
- **Opening the core graph writes `graph.json`** (a `raw` event fired on open), so any edit we test must use a backup.

## 3. Evaluating group queries

**Public options: none that run a query.**
- `prepareSimpleSearch` / `prepareFuzzySearch` only match one string; they don't parse operators.
- The CLI `search` command (`obsidian search query=… format=json`) runs the real engine and matched core's colouring on every Markdown file in 40 test queries. It's a terminal command, though, not something a plugin can call.

**Private only:** the global-search core plugin internals (`app.internalPlugins…`) and the graph's own matcher. These are undocumented and can change, so don't use them.

**How core interprets queries** (each one checked: core colouring and CLI `search` agree):

| Syntax | Behaviour |
|---|---|
| `path:x` | Case-insensitive **substring of the full vault path** (`path:jects`, `path:projects`, `path:Projects/` and `path:/Projects` all match `Projects/Alpha.md`) |
| `file:x` | Case-insensitive substring of the **file name with extension** (`file:pha`, `file:Alpha.md`) |
| `tag:x` / `tag:#x` | `#` optional; case-insensitive (`#mixed` matches `Mixed`). Matches the tag **and nested children** (`tag:proj` matches `proj/alpha`), but only whole segments (`tag:#pro` matches nothing). Frontmatter and inline tags both count |
| `[prop:value]` | Property match. A list property matches if any element matches (`[type:hub]` matched `type: [hub, person]`) |
| plain word | Case-insensitive. Matches the **file name OR the content, frontmatter included**: `Yet` matched `Not Written Yet.md` by name only; `countess` matched Home by content only |
| `"a b"` | Exact phrase, order-sensitive (`"zebra and"` matches, `"and zebra"` doesn't) |
| space | AND (`path:Projects path:Alpha`) |
| `OR` | Alternatives; **uppercase only**. Lowercase `or` is a plain word, so `path:Projects or path:People` matched nothing |
| `-term` | Negation (`-path:_probe`; `path:_probe -tag:#proj`) |
| `( … )` | Grouping (`(path:Projects OR path:People) Lovelace`) |
| `/re/` | Regex against name and content |
| `content:`, `line:( … )`, `section:` | Content-only operators |

**Minimal metadata-only parser (subset):**
1. **Tokenise:** quoted strings, parentheses, `OR`, a leading `-`, `op:value`, `[prop:value]`, bare words.
2. **Parse precedence:** OR is lowest, then the implicit AND of adjacent terms, then unary `-`.
3. **Evaluate per file, without reading content:**
   - `path:` → `file.path.toLowerCase().includes(v)`.
   - `file:` → `file.name.toLowerCase().includes(v)`.
   - `tag:` → for each tag from `getAllTags(cache)` (lower-cased, `#` stripped): `t === v || t.startsWith(v + '/')`.
   - `[p:v]` → frontmatter value, or any element of a list, case-insensitive substring.
4. **Plain words and quoted phrases** match only against the file name, which **diverges from core**. Regex, `content:`, `line:` and `section:` are unsupported. A group using any unsupported or diverging term is reported as unsupported and skipped.
5. **Unresolved nodes:** never coloured. First matching group wins.

### Observed core query semantics

Checked 2026-12-18 with CLI `search` in graph-export-test-vault. These correct or refine the table and subset above.

- A leading `/` starts a **regex** (case-insensitive), which runs to a closing slash or, if there is none, to the end of the query: `path:/Projects path:Alpha` matches nothing, and `(path:/Projects)` is a parse error.
- So the plugin reads `path:/Projects` (or `file:/…`) as plain text only when it is a single word that is closed by a second slash or ends the query.
- `[p:v]`: the property **name** matches by substring, in any case (`[itle:x]` matches `title`). A bare value matches by substring, numbers included (`[rating:5]` matches `15`).
- A **quoted** value matches as whole words (`[title:"hub"]` matches `the hub-page` and `snake_hub_case`, not `hubbub`); `[p:""]` matches nothing.
- `[p:null]`, quoted or not, matches empty values. In a value, a leading `-` negates and `<`/`>` compare. Several bare words are matched separately.

Quoted property names, which Obsidian's search UI inserts, checked the same way for 0.0.3:

| Query | Core matches |
|---|---|
| `["type":"person"]`, `["type": "person"]`, `["type" :"person"]`, `[ "type" : "person" ]`, `["TYPE":"PERSON"]` | the property named exactly `type`, any case, holding `person` as a whole word (`the person here`, `the-person-x`, an item of a list; not `superperson`) |
| `["type":person]`, `[ "type":person]`, `["type":person ]` | the same property, `person` as part of the value |
| `["typ":person]`, `["ype":person]`, `["y ty":person]`, `["type ":person]` | nothing: a quoted name is **exact**, and its spaces count |
| `[" type ":person]`, `["my type":person]`, `["a:b":person]` | only the property of exactly that name, space or colon included |
| `[type: person]`, `[ type :person ]`, `[typ:person]` | every property whose name contains it (`typename`, `my type`) |
| `[a:b:person]`, `["":person]`, `["type":""]` | nothing |
| `["type"]`, `[type]` | the property exists (exact and substring name in turn) |
| `["type":null]`, `["type":"null"]` | an empty value or the text `null` |
| `["say \"hi\"":person]` | the property `say "hi"`: quoted names take backslash escapes |
| `["type":"-person"]` / `["type":-person]` | whole word `-person` / negation |

The plugin skips `[p]`, `null`, a quoted name that is blank or holds a backslash, bracket or control
character, and a bare value holding `:` (the last four of these not all checked in core).

**Skipped by the plugin** (the whole group): anything outside `path:`, `file:`, `tag:`, `[p:v]`, `OR`, `-` and parentheses; regexes, including `[p:/re/]` and a regex name; other leading-slash forms (`/a/b`, `/a.b`); `[p]` without a value; `null`; bare values of several words; values starting with `-`, `<`, `>` or `=`; quoted `tag:` (core rejects it); queries over 1000 characters or nested over 50 deep.

## 4. Reading `graph.json`

- **Path:** `normalizePath(`${app.vault.configDir}/graph.json`)` (`configDir` @since 0.11.1; it isn't always `.obsidian`).
- **Read:** `app.vault.adapter.read(path)`. `vault.read` can't be used, because config files aren't in the vault index. Observed: the read works.
- **Guidelines:** "Prefer the Vault API over the Adapter API". That is a preference for vault files, and config files are only reachable through the adapter. The typings' own example uses the adapter on `configDir` (`adapter.list(`${vault.configDir}/snippets`)`). Read-only use for `graph.json` is reasonable (INFERRED; there's no explicit rule for config files).
  - Parse defensively: try/catch, `Array.isArray(colorGroups)`, validate `query` is a string and `color.rgb` is a number.
  - Never write the file.
- **Detecting changes:**
  - `vault.on('raw', path)` fires at runtime for config files (observed for `.obsidian/graph.json` and a probe file). But **`'raw'` is not in the public typings**, so it's private.
  - **Public approach:** poll `adapter.stat(path)` with `registerInterval(window.setInterval(…, 2000–5000))`, only while a graph view is open, and re-read when `mtime` changes. Also re-read on the view's `onDataUpdated` / `active-leaf-change`.
  - Sync can update the file too, so polling covers that.

---

# Forces calibration (measured 2026-12-18, Obsidian 1.16.1, plugin 1.2.0)

Sources:
- the core Graph view in graph-export-test-vault, through `eval` on the renderer and its worker messages;
- the controls DOM;
- the app bundle `obsidian-1.16.1.asar`, read **for behaviour and constants only, nothing copied**;
- d3-force measured in `/tmp/d3f`.

Restore: `.obsidian/graph.json` was backed up first and is byte-identical afterwards. A temporary 300-note folder `_forces300/` was created and deleted, and the export no longer contains it.

## Constants and mappings (use these)

| Slider (core label, en-GB UI) | `graph.json` key | Range / step | Default stored | Force parameter |
|---|---|---|---|---|
| **Centre force** | `centerStrength` | 0–1, step `any` | `0.518713248970312` (= slider position of force 0.1) | `forceX(0)` **and** `forceY(0)`, each `.strength(f)`, where **`f = (0.01^(1−s) − 0.01) / 0.99`** (log-like curve: s 0 → 0, 0.5187 → 0.1, 1 → 1) |
| **Repel force** | `repelStrength` | 0–20, step `any` | `10` | `forceManyBody().strength(−s³)`, with \|strength\| floored at 1 (so s 10 → −1000, s 20 → −8000, s < 1 → −1). `distanceMin(30)`; theta and distanceMax are d3 defaults |
| **Link force** | `linkStrength` | 0–1, step `any` | `1` | `forceLink` strength = `f × d3default(link)`, with `f` from the same curve as centre (`d3default = 1/min(degree(source), degree(target))`) |
| **Link distance** | `linkDistance` | 30–500, step `1` | `250` | `forceLink.distance(s)` (world units) |

- **Always on, no slider:** `forceCollide().radius(60).strength(0.5)`.
- **Inverse of the curve** (force → stored slider value): `s = 1 − ln(f·0.99 + 0.01) / ln(0.01)`.
- **Storage:** plain numbers in `graph.json`, which holds the **slider positions, not the forces**. `collapse-forces` (boolean) stores whether the section is collapsed.
- **Value display:** next to each slider, with 2 decimals (`0.52`, `10.00`, `1.00`); link distance is an integer (`250`).

**Simulation model** (CONFIRMED from the worker code and the measured tick counts):
- **Model:** d3-force semantics. A WebAssembly implementation is the primary path, and the worker logs "Using fallback d3 simulator" when it falls back to d3. It runs in a **Web Worker** (`new Worker("/sim.js", {name: "Graph Worker"})`), which posts positions in a (Shared)ArrayBuffer once per tick.
- **Alpha:** starts at 1. `alphaMin 0.001`, `alphaDecay = 1 − 0.001^(1/300)` (≈ 0.0228), `alphaTarget 0`; **velocity × 0.6 per tick** (d3 `velocityDecay 0.4`). These are exactly d3-force's defaults.
- **Ticks:** a `setTimeout` of 1000/60 ms in the worker, about 50 ticks/s observed.
- **Initial placement and jitter:** d3's LCG (`1664525·s + 1013904223 mod 2³²`, seed 1), so layouts are deterministic.

## Measured effects

Each run reheats from the previous layout (alpha → 0.3) and runs until the worker stops. That is **248 ticks every time**, matching `ln(0.001/0.3)/ln(1−alphaDecay)`. Values are world units, measured from the worker's own positions.

| Change from defaults | Small graph (10 nodes, 14 links): mean link / mean radius from centroid | 300-note graph (310 nodes, 884 links): mean link / mean radius |
|---|---|---|
| defaults | 246–254 / 172 | 587–612 / 813–848 |
| link distance 30 | 135 / 149 | 535 / 785 |
| link distance 500 | 434 / 323 | 698 / 927 |
| repel slider 0 (strength −1) | 204 / 153 | 543 / 700 |
| repel slider 5 (−125) | 210 / 154 | 546 / 709 |
| repel slider 20 (−8000) | 315 / 395 | 1444 / 2214 |
| centre slider 0 | 254 / 349 | 752 / 1269 |
| centre slider 1 (f = 1) | 225 / 132 | 592 / 640 |
| link slider 0 | 325 / 202 | 1073 / 1171 |
| link slider 0.5 (f ≈ 0.091) | 297 / 184 | 906 / 1094 |

What the numbers show:
- On a dense graph, repel dominates the spread, because the cube makes the top of the slider very strong.
- Link distance matters mostly on sparse graphs.
- The centre force mainly compresses the overall radius.
- One reheat doesn't always reach full equilibrium, so these are "what the user sees after the motion stops", not true equilibria.

## Live behaviour (CONFIRMED)

- **Dragging a slider:** every `onChange` (`setInstant(true)`) sends `{forces, alpha: 0.3, run: true}`, and alpha becomes `max(alpha, 0.3)`. So the layout keeps moving while the slider moves. After the last change it runs **248 ticks**: **4.7–4.9 s wall time** measured in a visible window (≈ 4.1 s at an ideal 60 Hz). In a hidden window the worker was throttled to about 5 ticks/s, so 52 s.
- **Dragging a node:** on drag start it sends `alpha 0.3, alphaTarget 0.3` and pins `fx/fy`. The simulation runs continuously while dragging (136 ticks in 3 s). On release it sends `alphaTarget 0` and unpins; it then decays over **248 ticks (≈ 5.5 s)**.
- **Stops completely:** once alpha < 0.001 the worker stops scheduling ticks, with **0 worker messages in 5 s idle**. Renderer idleness wasn't conclusively measured: my wrapper on `renderCallback` saw 0 calls, but the ticker may hold its own reference.
- **New data** (notes added or removed) also re-runs the simulation.

## d3-force for us (measured)

- **Licence and dependencies:** `d3-force` **3.0.1** (published 2026-11), **ISC**. Dependencies: `d3-quadtree`, `d3-dispatch`, `d3-timer` (all 3.0.2, ISC, `sideEffects: false`).
- **Bundle size** (esbuild, our config: cjs, es2021, treeShaking, minify):

  | Imports | raw | gzip |
  |---|---|---|
  | `forceSimulation, forceManyBody, forceLink, forceCenter` | 13.3 KB | **5.3 KB** |
  | **core's set:** `forceSimulation, forceManyBody, forceLink, forceX, forceY, forceCollide` | 15.0 KB | **5.8 KB** |
  | everything | 16.2 KB | 6.1 KB |

  Tree-shaking works but saves little. The quadtree (5 KB raw) is needed by manyBody and collide.
- **Mobile and WebView:** pure JS, no DOM and no Node. `d3-timer` uses `requestAnimationFrame` if present, else `setTimeout(17)`. Safe in Obsidian mobile. Recommendation: `simulation.stop()` and drive `tick()` from our own frame loop, or keep its timer and call `stop()` in `onunload`.
- **Determinism:**
  - Defaults are identical to core's (`alphaMin 0.001`, the same `alphaDecay`, `velocityDecay 0.4` with an internal factor of 0.6).
  - The default `randomSource` is the same LCG with seed 1, and `simulation.randomSource(fn)` can set our own.
  - Nodes without x/y get deterministic phyllotaxis positions.
  - So the same nodes in the same order with the same settings give the same picture. Sort nodes by key before `simulation.nodes()`.
- **Matching core:** use `forceX(0)` + `forceY(0)` (not `forceCenter`), `forceManyBody().strength(−s³).distanceMin(30)`, `forceLink().id(key).distance(d).strength(l => f·1/min(deg))`, and `forceCollide(60).strength(0.5)`, with the slider curves above.

## UI to match

- **Panel:** core shows a floating panel `.graph-controls` (top-right of the view) with collapsible sections (`.tree-item.graph-control-section`, `.mod-forces`, header `.graph-control-section-header`, collapse triangle).
- **Section order:** **Filters, Groups, Display, Forces**, all collapsed by default (`collapse-*` keys).
- **Forces rows:** `Setting` rows with class `mod-slider` (name, plus a `span.slider-value` showing the value, plus `input.slider`), with no descriptions. They appear in this order:
  1. **Centre force**: in this en-GB app. The en-US string isn't measured; presumably "Center force" (INFERRED).
  2. **Repel force**
  3. **Link force**
  4. **Link distance**
- The Display section has "Text fade threshold" (−3 to 3, step 0.1), "Node size" (0.1–5) and "Link thickness" (0.1–5). Its "Animate" button isn't part of Forces.
- **Wording for our panel:** section "Forces", sliders "Center force" (or "Centre force" to follow Obsidian's English variant), "Repel force", "Link force", "Link distance". All are already sentence case.

---

# Phase 5: skill packaging (checked 2026-12-18, repo at 1.4.0 / 3675fe0)

Sources:
- Claude Code docs: [manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference.md), [marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md), [install](https://code.claude.com/docs/en/plugins/install.md), [CLI reference](https://code.claude.com/docs/en/plugins/cli-reference.md), [loading/versions](https://code.claude.com/docs/en/plugins/loading.md#versions-and-updates), [skills](https://code.claude.com/docs/en/skills.md), [plugin evals](https://code.claude.com/docs/en/plugin-evals.md);
- [Agent Skills spec](https://agentskills.io/specification);
- [Gemini CLI extensions](https://geminicli.com/docs/extensions/reference/);
- `obsidianmd/obsidian-skills` (read via `gh api`);
- a scratch test with local Claude Code 2.1.352, `claude plugin validate`, in `/tmp/skilltest`.

## Recommendation

- **Ship Claude Code only for now**, with the plugin at the **repo root** as in PLAN §6: `.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` with `"source": "./"` + `skills/graph-export/…`.
  - This was validated in a scratch copy: "Provides: skills: `graph-export:graph-export`". It passes apart from a missing README, which our repo already has, and a missing icon, which is a warning only.
  - An Obsidian `manifest.json` at the root doesn't disturb it.
- **Leave out Cursor and Gemini for now:**
  - Cursor: I couldn't verify the format, because the Cursor docs now redirect off-domain.
  - Gemini: the Gemini docs state Gemini CLI was replaced by Antigravity CLI on 2026-06-18.
- We don't have to copy obsidian-skills exactly; it ships several plugins under `plugins/` for many hosts. Its shape (marketplace at the root, plugin in a sub-folder) is the one to move to later if we ever ship for several hosts.

## 1. Claude Code (CONFIRMED from the docs unless marked)

- **`.claude-plugin/plugin.json`:**
  - The file is optional, and **only `name` is required**. Use kebab-case; no spaces, `@`, `:` or slashes. Names starting with `claude-` or `anthropic-` are errors.
  - Optional fields: `version`, `description`, `author{name,email?,url?}`, `homepage`, `repository`, `license` (SPDX), `keywords`, `icon`, `displayName`, `documentationUrl` and others.
  - Path overrides such as `skills` must start with `./`; `skills` adds to the default `skills/` scan.
  - Every other plugin file lives at the plugin root, not inside `.claude-plugin/`.
- **Skills:** `skills/<name>/SKILL.md`, invoked and namespaced as **`/<plugin>:<skill>`**. Ours would be **`graph-export:graph-export`** (verified by `validate`). Naming the skill something like `query` would give `graph-export:query` instead.
- **`.claude-plugin/marketplace.json`:**
  - Required: `name` (letters, digits, `.`, `_` and `-`), `owner{name}` and `plugins[]`.
  - Each entry needs `name` and `source`; optional fields include `description`, `version`, `category` and `tags`.
  - **`"source": "./"` (the plugin is the marketplace root) is supported.** The reference says so, and `validate` accepted it. A marketplace `description` is recommended (warning otherwise).
- **Install** (in a session, then the shell equivalents):
  - `/plugin marketplace add <owner>/obsidian-link-graph`, then `/plugin install link-graph@<marketplace-name>`. `<marketplace-name>` is marketplace.json's `name`, e.g. `obsidian-link-graph`; it is not the repo name.
  - `claude plugin marketplace add <owner>/obsidian-link-graph` and `claude plugin install link-graph@obsidian-link-graph`.
  - Update: `claude plugin update link-graph@obsidian-link-graph`.
- **Versions:** the `version` in plugin.json wins. If it is set, users stay on it until it changes. That fits PLAN §9 ("released from the same tag"), so bump `plugin.json` `version` with `manifest.json` in `version-bump.mjs`. If no version is set, the 12-character commit SHA is used.
- **SKILL.md frontmatter:**
  - Claude Code: `name` is optional (defaults to the folder name) and `description` is recommended. `description` + `when_to_use` is truncated at **1,536 characters** in the listing.
  - Optional fields: `allowed-tools`, `license`, `metadata`, `compatibility` and others.
  - Agent Skills spec (stricter, so follow it for portability): `name` ≤ 64 characters, lowercase letters, digits and hyphens, **equal to the folder name**; `description` 1–1024 characters.
  - The obsidian-skills SKILL.md files use only `name` + `description`.
- **Folders:** `scripts/` is documented ("executed, not loaded"). `references/` is a convention from the Agent Skills spec and obsidian-skills, not a Claude Code rule. Reference each supporting file from SKILL.md and say when to load it.
- **Paths to scripts:**
  - Use **`${CLAUDE_SKILL_DIR}`** (the folder that holds SKILL.md), which is substituted in the SKILL.md text and in `allowed-tools` Bash rules, e.g. `python3 "${CLAUDE_SKILL_DIR}/scripts/query.py" schema`.
  - `${CLAUDE_PLUGIN_ROOT}` is also substituted in plugin skills. **Neither is an environment variable inside Bash commands**; they are replaced in the text before the model sees it.
  - Other agents don't substitute these. Add a sentence like "the scripts are in `scripts/` next to this file" as a fallback.
- **Tooling:**
  - `claude plugin validate . [--strict] [--json] [--profile directory]` checks the manifests, the skills and the directory-submission rules (README ≥ 40 words, icon). Run it in CI; add `--profile directory` only if we submit to the Claude plugin directory.
  - `claude plugin eval` (2.1.269+) runs `evals/<case>/prompt.md` with `graders/*.md`, with and without the plugin. It's optional; a few cases ("what links to X", "path from A to B") would test that the skill triggers.

## 2. `obsidianmd/obsidian-skills` (MIT, pushed 2026-12-14)

- **Layout:**
  - At the root: `.claude-plugin/marketplace.json`, `.cursor-plugin/marketplace.json` and `.agents/plugins/marketplace.json` (Codex/ChatGPT format, `source: {source: "local", path}`), all pointing at **`./plugins/obsidian`**.
  - That folder holds `.claude-plugin/plugin.json`, `.cursor-plugin/plugin.json` (`skills: "./skills/"`, `logo`), `.antigravity-plugin/plugin.json`, a generic `plugin.json` (agent-plugins.org schema, with `extensions.com.openai`), `gemini-extension.json` (`name`, `version`, `description` only), `LICENSE`, `README.md`, `assets/icon.png` and `skills/<name>/SKILL.md` (+ `references/*.md`).
  - Plus `scripts/package-gemini.sh` and a `gemini-release.yml` that packs a tarball on release and checks that the tag equals the manifest version.
- **Its Claude plugin.json** has `name`, `version`, `description`, `author{name,url}`, `homepage`, `repository`, `license`, `keywords` and `icon`, plus directory URLs.
- **Its marketplace.json** has `name: "obsidian-skills"`, `owner{name,url}`, `description`, and `plugins: [{name: "obsidian", source: "./plugins/obsidian", description, version}]`.
- **Its install:** `/plugin marketplace add obsidianmd/obsidian-skills`, then `/plugin install obsidian@obsidian-skills`.
- **Not binding:** it's a reference shape, not a requirement. Its sub-folder layout suits a repo that is *only* skills. Our root layout is valid and simpler, because the Obsidian plugin's `manifest.json`/`src/` already sit at the root and don't interfere.

## 3. Cursor and Gemini

- **Cursor:** NOT VERIFIED. The official docs URLs (`cursor.com/docs/plugins`, `docs.cursor.com`) redirect to another domain. The obsidian-skills `.cursor-plugin/plugin.json` uses the same fields as Claude's plus `skills: "./skills/"` and `logo`. **Skip for now.**
- **Gemini:**
  - `gemini-extension.json` needs `name` (equal to the folder name) and `version`; `description` and `contextFileName` are optional. `skills/<name>/SKILL.md` is supported.
  - Install with `gemini extensions install <github-url>`, which copies the folder, so obsidian-skills ships a tarball without symlinks.
  - The docs say **Gemini CLI was replaced by Antigravity CLI (2026-06-18)**. **Skip for now**; revisit Antigravity if asked.

## 4. Effect on Obsidian's community review

- **Downloads:** Obsidian only downloads `main.js`, `manifest.json` and `styles.css` from the release (obsidian-releases README, §Release readiness), so `skills/` and `.claude-plugin/` never reach Obsidian users.
- **Review scope:** the automated review checks each version against the developer policies, best practices and known vulnerabilities ([obsidian.md/blog/future-of-plugins](https://obsidian.md/blog/future-of-plugins/)). **No official page says whether it scans the whole repo or only the release.** (UNKNOWN)
  - If it does scan the repo, a Python script and Markdown files are inert for an Obsidian plugin. No rule found prohibits them, and the obsidianmd ESLint rules only cover TS/JS.
  - Mitigation: keep `skills/` out of `tsconfig`/ESLint inputs, and mention the skill and the Python script in the README (the review reads the README).
- `scripts/query.py` makes no network calls, which matches "No network calls" in the README.

## 5. Python

- **Standard library is enough:** `json` (graphology JSON is plain JSON), `argparse`, `collections.deque` (BFS), `pathlib`, `datetime` and `sys`.
- **Minimum version: Python 3.11** (raised from 3.9 after 1.4.1), the oldest still supported. CI could not install 3.9: `actions/setup-python` has none for Ubuntu 26.04.
  - macOS ships `/usr/bin/python3` **3.9.6** (checked on this Mac, macOS 27.2.1), which is **not enough**. The script says so in its JSON envelope.
  - That check only runs if the old interpreter can parse the whole file, so **the script must not use syntax newer than 3.9**.
  - Invoke it as `python3`; Windows users may only have `py`/`python`, so mention that in SKILL.md. `uv run` downloads a missing Python unless given `--no-python-downloads`.
- **Output and exit codes:** JSON to stdout, errors to stderr with a non-zero exit code. Make the script executable (`#!/usr/bin/env python3`), but always call it through `python3` in SKILL.md.

---

# Phase 7: linked-data output (checked 2026-12-18)

Tested with a throwaway venv and npm folder in `/tmp/ld-check`: **rdflib 7.6.0**, **PyLD 3.3.0**, **rfc3987 1.3.8** (Python 3.11.5) and **jsonld.js 9.0.0** (Node 24.21.0). A scratch JS prototype of the writers (`/tmp/ld-check/gen.js`, not plugin code) produced N-Triples and JSON-LD from two graphs:
- a **torture graph** with paths containing spaces, NFD `é`, `#`, `?`, `%`, `[]()`, `\`, `:`, `"<>{}|^`` ` ``&+=;@,$!*'`, CJK, emoji, U+202E, NBSP and U+FDD0; rels `has part`, `Ägare`, `x:y`, `a/b`, `foo#bar`, `@id` and `1st`; awkward props; a self-loop; and two rels mapped onto one IRI;
- the **small samples** below.

For each output I checked that:
- every IRI passes RFC 3987 (`rfc3987.match(…, rule="IRI")`);
- rdflib reads the `.nt` file as N-Triples and as Turtle;
- the `.jsonld` file, converted to N-Quads by **PyLD**, by **rdflib's JSON-LD parser** and by **jsonld.js with `safe: true`**, gives the same number of triples, none in a named graph, and is **isomorphic** to the `.nt` file (`rdflib.compare.isomorphic`);
- a second run is byte-identical.

All of this is CONFIRMED for the rules below unless a rule is marked otherwise.

## Implications for the coder (Phase 7)

1. **Write N-Triples (`.nt`) and JSON-LD (`.jsonld`) by hand**, as pure `(graph, options) => string` functions beside `graphml.ts`, with byte-for-byte tests. Use no dependency; `jsonld` is a dev-only checker at most. **Leave Turtle out.** Every Turtle reader accepts N-Triples, because N-Triples is a subset of Turtle (CONFIRMED with rdflib).
2. **IRIs:**
   - note: `base + path.split('/').map(segment).join('/')`;
   - unresolved note: `base + 'unresolved#' + name.split('/').map(segment).join('/')`;
   - rel: `base + 'rel#' + segment(rel)`;
   - type: `base + 'type#' + segment(type)`;
   - copied prop: `base + 'prop#' + segment(name)`.

   Note IRIs never contain a raw `#`, so they cannot collide with the vocabulary IRIs or the unresolved IRIs.
3. **Default base `https://vault.invalid/`.** A user base must be an absolute IRI that ends in `/`, with no `?` or `#`, and must pass the same character check as everything else.
4. **Copied props are literals in their own `prop#` namespace**, never under a rel's term (see the coercion trap in §P7-3). Map strings to plain literals, safe integers to `xsd:integer`, other finite numbers to `xsd:double` (lexical form `String(n)`) and booleans to `xsd:boolean`. **Keep dates as plain strings.** A list gives one triple per item. Skip nested objects, nested lists, `null` and non-finite numbers.
5. **Drop `count`, `subpaths` and the `attachment` and `unresolved` flags.** Write each triple once.
6. **Ownership:**
   - `.nt`: line 1 is `# generator: link-graph`.
   - `.jsonld` (and `.nt` too, for isomorphism): a dataset node, `<base> rdfs:comment "generator: link-graph"`, which comes first in `@graph`.
   - Neither file has a timestamp, so compare whole strings (`plain(...)` in `formats.ts`).
7. **Files:** `<base>.nt` (`application/n-triples`) and `<base>.jsonld` (`application/ld+json`). Both are UTF-8 with no BOM, LF line endings and a trailing newline.

## P7-1. IRI rules

**`segment(s)`**, used for every path segment and every rel, type and prop name (CONFIRMED with all three processors):
1. `s.normalize('NFC')`. rdflib does not normalise: an NFC IRI and an NFD IRI for "Café" were **not equal**. APFS paths may come back NFD, so normalise. Two files whose names differ only in normalisation would merge; that is possible on Linux and impossible on APFS (INFERRED). Document it.
2. Replace lone surrogates with U+FFFD, as `export-common.ts` already does.
3. **Keep a character raw only if** it is ASCII `A–Z a–z 0–9 - . _ ~` (RFC 3986 unreserved), or it is all of the following:
   - in an RFC 3987 `ucschar` range;
   - `\p{L}`, `\p{M}` or `\p{N}`;
   - not a bidi control: U+200E, U+200F, U+202A–U+202E, U+2066–U+2069 (RFC 3987 §4.1).
4. **Percent-encode everything else** as UTF-8 bytes in upper-case hex: `%` → `%25`, space → `%20`, `#` → `%23`, `?` → `%3F`, `\` → `%5C`, `:` → `%3A`, `/` (inside a name) → `%2F`, and all of `[]()"<>{}|^``&+=;@,$!*'`. Emoji, NBSP and other non-ASCII symbols, spaces and punctuation are encoded too.
   - **Why stricter than RFC 3987:** NBSP is a legal `ucschar`, but **rdflib's N-Triples parser rejected the line** (its IRI regex excludes `\s`), and **jsonld.js safe mode rejected it**. Keeping only letters, marks and digits avoids both. CONFIRMED.
5. A segment equal to `.` or `..` becomes `%2E`/`%2E%2E`, so that relative-IRI resolution cannot remove it. Obsidian can't produce such names, so this is a guard only (INFERRED).
6. **Keep `/` between folders.** The IRIs stay readable, and relative `@id`s resolve against `@base`. Because `:` is always encoded, a relative path can never be read as a scheme: `Notes/a%3Ab.md` round-tripped.

Outputs from the torture graph:
- `Notes/Café #1 ?.md` (NFD) → `Notes/Café%20%231%20%3F.md`
- `Projects/日本語 ノート.md` → `Projects/日本語%20ノート.md`
- `Notes/emoji 🚀.md` → `Notes/emoji%20%F0%9F%9A%80.md`
- `Notes/100% [draft] (v2).md` → `Notes/100%25%20%5Bdraft%5D%20%28v2%29.md`
- `Notes/back\slash.md` → `Notes/back%5Cslash.md`

**Rel, type and prop names** use the same `segment()`, so `/` inside a name is encoded as well:
- `has part` → `rel#has%20part`
- `x:y` → `rel#x%3Ay`
- `a/b` → `rel#a%2Fb`
- `foo#bar` → `rel#foo%23bar`
- `@id` → `rel#%40id`
- `Ägare` → `rel#Ägare`
- `1st` → `rel#1st`

Every one of these round-tripped as an IRI and as a JSON-LD compact IRI (`rel:has%20part`). The JSON-LD key needs no other escaping, because none of these names contains a raw `:`, `/` or leading `@`.

**Base IRI options** (CONFIRMED with jsonld.js and PyLD unless marked):

| Base | Result |
|---|---|
| **`https://vault.invalid/`** (recommended default) | `.invalid` is reserved and never resolves (RFC 6761, INFERRED). The IRI is hierarchical, so relative `@id`s work, and all tools are happy. **Con:** it is not unique, so two vaults' exports merge into one namespace. Document "set your own base before merging vaults". |
| `urn:link-graph:vault:` | **Broken as `@base`.** It is not hierarchical: `People/Ada.md` resolved to **`urn:People/Ada.md`** in both processors. Every `@id` would have to be absolute, and URN namespaces need registration (RFC 8141, INFERRED). |
| `tag:link-graph,2026:vault/` | Works: it resolved to `tag:link-graph,2026:vault/People/…`. A tag URI needs an authority (a domain or an email), which we must not take from the user. It is a fine **user** choice. |
| `obsidian://open?vault=V&file=…` | **Valid IRI and fine as an absolute subject** (rfc3987, rdflib and jsonld.js). **Broken as `@base`:** jsonld.js gave `obsidian://open/People%2FAda`, PyLD gave `obsidian://open?vault=V&file=/People%2FAda`, and compaction gave `?vault=…&file=…`. `file` needs `/` encoded as `%2F`, it changes when the vault is renamed, and the rel and type IRIs still need an http-style base. **Not an identifier.** It could go in an optional `rdfs:seeAlso <obsidian://…>` link per note later (INFERRED, untested). |

## P7-2. N-Triples (recommended; Turtle left out)

- **Layout:**
  - line 1 is `# generator: link-graph` (comments are legal; rdflib parsed the file with it, CONFIRMED);
  - then one triple per line, `<s> <p> <o> .`, with a single space between terms;
  - lines are **deduplicated and sorted with the same `compare`** used everywhere (UTF-16 order);
  - every IRI is absolute.
- **IRIs:** after `segment()`, no character can need escaping. Assert that `/[\u0000-\u0020<>"{}|^`\\]/` doesn't match. Never write `\u` escapes inside `<…>`.
- **Literals** (`"…"`):
  - escape `"` → `\"`, `\` → `\\`, LF → `\n` and CR → `\r`, which the grammar requires;
  - also escape TAB → `\t`, BS → `\b` and FF → `\f`;
  - write any other U+0000–U+001F and U+007F as `\uXXXX` in upper-case hex;
  - replace lone surrogates with U+FFFD;
  - leave everything else as raw UTF-8.
  - A value with `"`, `\`, LF, TAB and U+0001 round-tripped exactly in rdflib (CONFIRMED). That this matches the RDF 1.2 canonical form is INFERRED; parsers accept either.
- **Datatype:** `"1815"^^<http://www.w3.org/2001/XMLSchema#integer>`. A plain string has no suffix, which means `xsd:string`. Don't write `@lang`.
- **If Turtle is ever added:**
  - use the same IRI and literal rules;
  - write a prefixed name only when the local name matches `^[A-Za-z0-9_](?:[A-Za-z0-9_.%-]*[A-Za-z0-9_%-])?$`, and otherwise write `<full IRI>`;
  - rdflib is a poor judge here (CONFIRMED). It accepted the invalid `rel:.a` and `rel:-a`, rejected the valid `rel:a\.`, and rejected `rel:a~b`, which needs `\~`.

Validated small sample (`small.nt`: default base, no mapping, copied props on). It parses with rdflib and is isomorphic to its own JSON-LD (not shown). The JSON-LD in §P7-3 is the *mapped* variant with props off, so it is a different graph:
```
# generator: link-graph
<https://vault.invalid/> <http://www.w3.org/2000/01/rdf-schema#comment> "generator: link-graph" .
<https://vault.invalid/People/Ada%20Lovelace.md> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://vault.invalid/type#person> .
<https://vault.invalid/People/Ada%20Lovelace.md> <http://www.w3.org/2000/01/rdf-schema#label> "Ada Lovelace" .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/prop#active> "false"^^<http://www.w3.org/2001/XMLSchema#boolean> .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/prop#born> "1815"^^<http://www.w3.org/2001/XMLSchema#integer> .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/prop#since> "2026-12-18" .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/prop#tags> "maths" .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/prop#tags> "poet" .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/rel#body> <https://vault.invalid/unresolved#analytical%20engine> .
<https://vault.invalid/People/Ada%20Lovelace.md> <https://vault.invalid/rel#has%20part> <https://vault.invalid/People/Ada%20Lovelace.md> .
<https://vault.invalid/Projects/Café%20%231.md> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://vault.invalid/type#project> .
<https://vault.invalid/Projects/Café%20%231.md> <http://www.w3.org/2000/01/rdf-schema#label> "Café #1" .
<https://vault.invalid/Projects/Café%20%231.md> <https://vault.invalid/rel#owner> <https://vault.invalid/People/Ada%20Lovelace.md> .
<https://vault.invalid/Projects/Café%20%231.md> <https://vault.invalid/rel#related> <https://vault.invalid/People/Ada%20Lovelace.md> .
<https://vault.invalid/unresolved#analytical%20engine> <http://www.w3.org/2000/01/rdf-schema#label> "Analytical Engine" .
```
The source graph for it: Ada has `props {born: 1815, active: false, tags: [maths, poet], since: "2026-12-18", meta: {x: 1}}`, where `meta` was skipped. Café links to Ada as `owner` and `related`. Ada links to the missing "analytical engine" (`body`) and to herself (`has part`).

## P7-3. JSON-LD

**Shape:**
- **`@context`**, in this order:
  1. `@base`;
  2. `"label": rdfs:label`;
  3. the prefixes `rel`, `prop` and `type`, each `{"@id": base+"rel#", "@prefix": true}`, etc.;
  4. `xsd`;
  5. the user's prefixes, sorted;
  6. **one term definition per link predicate used, keyed by its compact form, `{"@type": "@id"}`**, sorted.
- **No `@vocab`.**
- **`@graph`:** the marker node `{"@id": "", "http://www.w3.org/2000/01/rdf-schema#comment": "generator: link-graph"}` comes first, then one node object per node, sorted by `@id`. Unresolved notes get node objects too, for their label.
- **Each node object:**
  - `@id` is base-relative;
  - `@type` is present when a type is set;
  - `label` is a string;
  - each prop and each rel is an **array** (always an array, for a stable shape), deduplicated and sorted;
  - keys are sorted with `compare`;
  - output is `JSON.stringify(…, null, '\t')` when "pretty" is on, compact otherwise.
- **Several links with one rel** become one array. Parallel edges with the **same** rel can't occur: `build.ts` merges edges per `source|target|rel`. When two rels are mapped to the same IRI, the targets merge: the torture graph's `body` and `related` → `skos:related` gave 45 → 44 triples, and both formats agreed. CONFIRMED.

**Traps found** (each CONFIRMED in jsonld.js, and in PyLD where marked):
- **`@vocab` with raw names silently drops data.** `{"@vocab": base+"rel#"}` plus the key `"has part"` produced **zero triples**. Use explicit, encoded compact IRIs (`rel:has%20part`) instead.
- **A term must not redefine a compact IRI.** Keying the mapped rel as `"rel:related": {"@id": "skos:related"}` fails with **"invalid IRI mapping"** in both PyLD and jsonld.js. So the key is always the predicate's own compact form: `skos:related`, `schema:owner`, or an absolute IRI such as `"https://schema.org/owner"` (which also worked).
- **Coercion trap:** under a term with `"@type": "@id"`, a string prop value `"Kim (a literal prop)"` became a relative IRI, was invalid, and was **silently dropped**. That is why props live under `prop:` terms with no coercion.
- **Native non-integer numbers:** JSON `1.5` becomes `"1.5E0"^^xsd:double` (PyLD), so it is not term-equal to `"1.5"^^xsd:double`. Write numbers and booleans as `{"@value": "<same lexical form as the .nt>", "@type": "<xsd IRI>"}`. Strings may be plain JSON strings.

**Mapping to external vocabularies** (a suggested settings shape):
- `prefixes: {schema: "https://schema.org/", skos: "http://www.w3.org/2004/02/skos/core#"}`
- `rel: {related: "skos:related", owner: "schema:owner"}`
- `type: {person: "schema:Person"}`

Rules for values and prefixes:
- A value is either an absolute IRI or `prefix:local` with a declared prefix. Expand it for `.nt`, and keep it as written for the JSON-LD key or `@type`.
- Prefix names must match `^[A-Za-z][A-Za-z0-9_-]*$`.
- Reject the prefix names `rel`, `prop`, `type`, `label` and `xsd`, and common URI schemes (`http`, `https`, `urn`, `tag`, `obsidian`, `file`, `mailto`), because a term named like a scheme would hijack absolute IRIs (INFERRED from JSON-LD 1.1 IRI expansion).
- Unmapped rels and types keep the default `rel#`/`type#` IRIs.

Validated small sample, mapped and with props off. This reflowed copy was itself re-checked: it gives 10 triples and is isomorphic to its `.nt` in PyLD, rdflib and jsonld.js safe mode. That `.nt` differs from §P7-2's sample: `schema:Person`, `skos:related` and `schema:owner` replace `type#person`, `rel#related` and `rel#owner`, and the props are gone:
```json
{
	"@context": {
		"@base": "https://vault.invalid/",
		"label": "http://www.w3.org/2000/01/rdf-schema#label",
		"rel": {"@id": "https://vault.invalid/rel#", "@prefix": true},
		"prop": {"@id": "https://vault.invalid/prop#", "@prefix": true},
		"type": {"@id": "https://vault.invalid/type#", "@prefix": true},
		"xsd": "http://www.w3.org/2001/XMLSchema#",
		"schema": "https://schema.org/",
		"skos": "http://www.w3.org/2004/02/skos/core#",
		"rel:body": {"@type": "@id"},
		"rel:has%20part": {"@type": "@id"},
		"schema:owner": {"@type": "@id"},
		"skos:related": {"@type": "@id"}
	},
	"@graph": [
		{"@id": "", "http://www.w3.org/2000/01/rdf-schema#comment": "generator: link-graph"},
		{"@id": "People/Ada%20Lovelace.md", "@type": "schema:Person", "label": "Ada Lovelace",
			"rel:body": ["unresolved#analytical%20engine"], "rel:has%20part": ["People/Ada%20Lovelace.md"]},
		{"@id": "Projects/Café%20%231.md", "@type": "type:project", "label": "Café #1",
			"schema:owner": ["People/Ada%20Lovelace.md"], "skos:related": ["People/Ada%20Lovelace.md"]},
		{"@id": "unresolved#analytical%20engine", "label": "Analytical Engine"}
	]
}
```
(This copy is reflowed for space; the writer emits one key per line.) With props on, Ada gains, for example:
- `"prop:born": [{"@value": "1815", "@type": "http://www.w3.org/2001/XMLSchema#integer"}]`
- `"prop:tags": [{"@value": "maths"}, {"@value": "poet"}]`

## P7-4. Copied props as literals

| Value | Literal |
|---|---|
| string | plain literal, exactly as written (link text such as `[[Ada]]` stays a string) |
| safe integer | `xsd:integer`, `String(n)` |
| other finite number | `xsd:double`, `String(n)` (`1.5`, `1e+21`); rdflib parses both. CONFIRMED |
| boolean | `xsd:boolean` `true`/`false` |
| date `2026-12-18` / datetime `2026-12-18T10:00` | **plain string** (conservative). `xsd:dateTime` requires seconds (XSD 1.1, INFERRED), so Obsidian's `2026-12-18T10:00` is ill-typed in strict tools. rdflib accepted it without a warning, so rdflib proves nothing here. A later opt-in could type `YYYY-MM-DD` as `xsd:date` and append `:00` for `xsd:dateTime`. |
| list | one triple per item, as a set: order and duplicates are lost (`[a, b, a]` gave 2 triples, CONFIRMED). Skip nested lists. |
| nested object | **skip.** `rdf:JSON` (`"@type": "@json"`) works in jsonld.js, PyLD and rdflib (CONFIRMED). But the `.nt` side would need JCS-canonical JSON to stay isomorphic (the processors emitted sorted keys), so leave it for later. |
| `null`, `[]`, NaN, ±Infinity | no triple |

## P7-5. What is dropped

- **`count` and `subpaths`:** dropped. Expressing them would need reification or RDF 1.2 triple terms, which is not worth it.
- **Parallel edges:** they only arise from mapping two rels onto one IRI. They collapse into one triple, so document it.
- **Self-loops** are fine (`has part` Ada → Ada round-tripped).
- **Attachments** are ordinary nodes under their path IRI. The `attachment` flag is dropped, as in GraphML and CSV.
- **`unresolved`** is implied by the `unresolved#` namespace.
- **Labels** have no language tag.
- **The whole output has no timestamp and no version**, so unchanged content gives unchanged bytes (CONFIRMED by regenerating).

## P7-6. Ownership markers

- **`.nt`:** `isOwn = /^# generator: link-graph\n/.test(text)`. rdflib parses the file with the comment, and the Turtle parser does too (CONFIRMED).
- **`.jsonld`:** JSON has no comments, and these alternatives fail:
  - **A top-level `"generator"` key:** with `@vocab` present, it turned **every triple into a named graph** (a blank-node graph name) in both PyLD and jsonld.js. Without `@vocab`, it is silently dropped, but jsonld.js safe mode raises "invalid property". **Don't use it.**
  - **A keyword-like key (`"@generator"`)**, at the top level or in `@context`, is dropped, but it fails safe mode ("invalid property" / "reserved term"). **Don't use it.**
  - **What works:** the dataset node `{"@id": "", rdfs:comment: "generator: link-graph"}`. It adds one ordinary triple, passes safe mode, and the `.nt` file carries the same triple.

    Ownership test: `/"@graph":\s*\[\s*\{\s*"@id":\s*"",\s*"http:\/\/www\.w3\.org\/2000\/01\/rdf-schema#comment":\s*"generator: link-graph"/`. It matches both compact and pretty output. A note can never have the IRI `<base>` itself, because a vault path is never empty.

## P7-7. Files, media types and tooling

- **Paths:** `paths()` in `formats.ts` gains `nt: ${base}.nt` and `jsonld: ${base}.jsonld`.
- **Media types:** `application/n-triples` and `application/ld+json`. Turtle would be `.ttl` and `text/turtle`.
- **What's installed:** no Jena `riot`, `rapper` or `serdi` on this Mac.
- **CI:** a dev-only `scripts/validate-ld.sh` (or Python) would:
  1. create a temp venv;
  2. `pip install rdflib pyld rfc3987`;
  3. run the rfc3987 check on each IRI;
  4. parse the `.nt` file;
  5. run PyLD `to_rdf`;
  6. run rdflib's JSON-LD parser;
  7. check `isomorphic`.

  Optionally it would also run `jsonld` (npm, dev-only) with `toRDF(doc, {safe: true})`, which is the strictest check found.
- **Harmless noise:** rdflib 7.6.0 prints `ConjunctiveGraph`/`default_context` DeprecationWarnings during the JSON-LD and N-Quads parse.
- **Don't rely on rdflib alone.** It is lenient (dateTime without seconds, `.a` locals) and also wrongly strict (NBSP in IRIs, `a\.`).

## P7-8. Unrelated: does the `obsidian` CLI start the app? (docs only, not tested)

`help.obsidian.md/cli` redirects to **obsidian.md/help/cli**. That page contradicts itself:
- **It says the CLI starts the app:** "If Obsidian is not running, the first command you run launches Obsidian."
- **The same callout says it doesn't run without the app:** "Obsidian CLI requires the Obsidian app to be running."
- **Troubleshooting repeats that:** "Obsidian must be running. The CLI connects to the running Obsidian instance."

So the stated behaviour is **launch on first command**, and the troubleshooting line describes the connection model. Other facts from the page:
- It requires the 1.12.7+ installer.
- It must be enabled under Settings → General → Command line interface.
- `obsidian help` and `obsidian help <command>` exist; the page doesn't say whether `help` needs the app.

On this Mac, `which obsidian` → `/Applications/Obsidian.app/Contents/MacOS/obsidian`, the app binary itself. So `obsidian help` was **not** run here, because it may well start the app (UNKNOWN).
