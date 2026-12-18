# 0.0.1 rename review

Reviewed 2026-12-18: the obsidian-graph-export tree (1.4.2, HEAD 606937e) compared with
obsidian-link-graph, using `diff -ru` without .git, node_modules or main.js. I edited no source files.

## Checks run

| Check | Result |
|---|---|
| `npm run build` | passes; `main.js loads without WebGL2RenderingContext` |
| `npx vitest run` | 22 files, 282 tests pass |
| `npm run lint` | 0 errors, 1 warning (`settings.ts:13` prefer-setting-definitions). It is in the old code too, so the rename did not add it |
| `npm run test:skill` | 16 tests OK |
| `claude plugin validate .` | passes |
| Test vault (read only) | Installed `main.js` and `styles.css` are byte-identical to the build. `community-plugins.json` = `["link-graph"]`. `Graph.base` uses `type: link-graph`. The JSON, GraphML and GEXF in the vault carry the `link-graph` generator, comment and creator. `link-graph:schema` returns `ok:true`, and `help` lists all three commands under `[Link Graph]` |
| Old project | `git status` clean, HEAD 606937e, untouched |
| Plugin directory | `link-graph` and "Link Graph" are not in `community-plugins.json` (11,848 entries) or `community-plugins-removed.json` (175 entries), checked today |

## Findings

### 1. should-fix: the skill still tells agents to name "Graph Export"
`skills/query/SKILL.md:33-34`: "If there is no export, say that the Graph
Export plugin for Obsidian writes it." The name is split across a line break, so the rename's search missed it.
This describes current behaviour: an agent will tell the user to install a plugin that is no longer the one that writes the file.
**Fix:** "…say that the Link Graph plugin for Obsidian writes it."

### 2. should-fix: the API-NOTES release checklist still certifies the old id and name
`docs/API-NOTES.md:528-575` (the "Rules from the last validator" table and the release steps). These rows mark `graph-export`, "Graph Export" and the old description as ✅. Line 573 says to make `obsidian-graph-export` public.
The carried-over header covers history. But an agent preparing the 0.0.1 submission would follow this checklist, which reports checks that were never run against the current id, name and description.
**Fix:** add a short note above the table, or an updated table, for 0.0.1:
- id `link-graph` and name "Link Graph" are unique; I checked both directory lists today.
- The description is 119 characters, has no "obsidian" or "this plugin", and ends with a period.
- The repo `kimgunnarsson/obsidian-link-graph` is already public.
- `package.json` name is `obsidian-link-graph`.

### 3. nit: rewritten history in PLAN.md now names the skill
`docs/PLAN.md:268-269`: "the plan's original `link-graph:query` name was split into these three". The original was `graph-export:query`. `link-graph:query` is now the **skill's** name, so this line suggests a CLI command of that name once existed or was planned.
**Fix:** restore `graph-export:query`, which the carried-over header covers, or reword it as "a single `…:query` command".

### 4. nit: probe evidence in API-NOTES disagrees with itself
`docs/API-NOTES.md:147` quotes the probe error as `Command "link-graph:probe" is already registered…`. Lines 132, 163 and 165 still say `graph-export:probe`, which is what was actually run. Line 235 likewise rewrites the probe view type to `link-graph-probe`, while line 206 still says `graph-export-probe`.
The guidance (prefix with `link-graph:`) is right. Only the quoted observations were rewritten.
**Fix:** keep the quoted probe output as `graph-export:probe` and `graph-export-probe`, and leave the advice in the new names.

### 5. nit: the manifest and package description is new wording, not a rename
`manifest.json:6` and `package.json:4` now read "Typed link graph of your vault: a graph view for Bases, an export file that stays up to date, and command-line queries." It meets the directory rules (119 characters, ends with a period).
I am flagging it only because item 2 asked for rename-only changes. It matches the new README intro, so no change is needed if it was intended.

## Verified clean (no action)

- **Completeness:** outside `docs/` and README line 7 ("Formerly Graph Export …"), the tree has no `graph-export`, `Graph Export`, `GraphExport` or `graph export`. This covers `main.js`, CI and scripts, apart from finding 1.
- **CSS pairs:** every `link-graph-*` class in `styles.css` is set in `src/`. `--link-graph-group` is set in `view.ts:748` and read in `styles.css:148`. `link-graph-fit` and `link-graph-forces-button` have no CSS rule, as their old names had none.
- **Ownership checks agree:**
  - JSON: the writer (`serialise.ts:66`), the reader regex (`formats.ts:23`), `query.py:264` and the fixture `tests/skill/fixtures/export.json` all use `generator: "link-graph"`.
  - GEXF and GraphML: creator and comment match their `isOwn*` regexes.
  - `formatVersion` stays 1.
- **Names:**
  - Storage key: `link-graph:write-on-this-device` (`device.ts:1`).
  - View type: `link-graph`, in one place only (`view.ts:78`).
  - CLI ids: `link-graph:${name}` (`cli.ts:67`).
  - Default output: `link-graph.json` (`options.ts:30`).
  - Skill paths: `plugins/link-graph/data.json` and `link-graph` in the enabled-plugins check.
- **Behaviour:** the diff contains only renames, the version, user-facing message text ("Link Graph export failed…", "Link Graph is not ready yet", with tests to match), the settings link URL, `docs/` paths in comments, and the doc moves. I found no logic change.
- **Release:**
  - manifest, package, lock and `.claude-plugin/plugin.json` are all 0.0.1.
  - `versions.json` = `{"0.0.1": "1.8.7"}`.
  - `release.yml` checks the tag against manifest and versions, so tag `0.0.1` (no `v`) passes and drafts a release with `main.js`, `manifest.json` and `styles.css`.
  - `version-bump.mjs` and the npm `version` script also update `plugin.json`.
  - Marketplace `obsidian-link-graph` / plugin `link-graph` match the README install commands.
  - `origin` points at the public `obsidian-link-graph` repo.
- **Docs:** all three `docs/` files carry the carried-over header. The README section anchors (`#graph-view`, `#command-line`, `#agent-skill`) exist.
