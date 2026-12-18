# Plan: Link Graph (Obsidian plugin)

> Carried over from obsidian-graph-export 1.0.0–1.4.2; names in older entries may refer to Graph Export.

Source: plan drafted in the knowledge-vault session (2026-12-18), with amendments
agreed with Kim. **Amendments (section 0) override the original text below.**

## 0. Amendments (agreed)

- Default output path is `link-graph.json` (not `graph.json`, to avoid confusion
  with `.obsidian/graph.json`).
- Edge key = stable hash of `source|target|rel` (no `|n`, since identical links merge into `count`).
- Hashing (edge keys and the output-content hash) uses a small synchronous
  non-crypto hash (e.g. cyrb53/FNV-1a), implemented inline. No extra dependency.
- Do NOT honour Obsidian's "Excluded files" (`userIgnoreFilters`) in v1.
- The "Open graph export file" command is dropped (no public API opens/reveals a .json). Phase 1 has only "Rebuild graph export".
- No public "cache resolved" check: always schedule a debounced initial build in onLayoutReady (replaces §5 onload step 5).
- `minAppVersion` 1.8.7. Write existing file with `vault.process`.
- Unresolved node keys are normalised: `unresolved:<linkpath, case-folded, trailing .md stripped>`; label keeps the first-seen spelling (review N1).
- Command renamed to "Rebuild export file" (palette shows "Link Graph: Rebuild export file").
- Scope of current work: **Phase 1 only**. Phases 2–4 are deferred.
- Manual test vault: `~/dev/graph-export-test-vault` (never a real vault).
- API facts verified against docs/typings are in `API-NOTES.md` (once written); they override assumptions here.

## 1. Goals

- Write the vault's link graph to one file inside the vault.
- Keep that file current as the vault changes, using Obsidian's own index
  (`metadataCache`). No second parser of its own.
- Type each edge by where its link came from: the property it sits in, or
  the note's body text.
- Let the user decide exactly which notes are in the graph. Leaving a note
  out removes everything about it from the file.
- Write a stable file: sorted, and only rewritten when its content changes,
  so sync tools and version control see no noise.
- Use a format other tools can load directly.

## 2. Out of scope

- A query language or engine. Consumers query the file with their own tools.
- Writing to notes. The plugin reads notes and writes only its output file.
- Network access and telemetry.

## 3. Output format

Use graphology's serialization format, so `Graph.from(json)` loads the file
as it is. Other tools need only a small loader.

```json
{
  "options":    { "type": "directed", "multi": true, "allowSelfLoops": true },
  "attributes": {
    "generator": "link-graph",
    "pluginVersion": "1.0.0",
    "formatVersion": 1,
    "builtAt": "2026-12-18T10:00:00Z",
    "device": "<optional device label>",
    "counts": { "nodes": 0, "edges": 0, "unresolved": 0 },
    "nodeTypes": { "<value>": 0 },
    "edgeRels":  { "<rel>": 0 }
  },
  "nodes": [
    { "key": "folder/note.md",
      "attributes": { "label": "Note", "type": "<value or null>",
                      "unresolved": false, "props": { } } },
    { "key": "unresolved:Some Name",
      "attributes": { "label": "Some Name", "unresolved": true } }
  ],
  "edges": [
    { "key": "<stable hash of source|target|rel>",
      "source": "folder/note.md", "target": "other.md",
      "attributes": { "rel": "<property name or 'body'>", "count": 1 } }
  ]
}
```

Rules:
- A node's key is its path from the vault root. An unresolved link gets the
  key `unresolved:<linkpath>`.
- `label` comes from a property the user names (for example the first
  alias) and falls back to the file name.
- `type` comes from a property the user names, and is left out if none is
  named.
- `rel` on an edge is the property's name, with any list position removed.
  A link in the body text gets `body`. Repeated identical links are merged
  and counted in `count`.
- Links to headings or blocks (`note#heading`, `note#^block`) point at the
  note itself. Whether to keep the heading or block in an edge attribute is
  a setting.
- Attachments (anything that is not a note) can be nodes if the user turns
  that on. Default off.
- Everything is sorted by key, and the output is the same byte for byte for
  the same input.
- The header records what was built, so a consumer can check freshness and
  contents before loading.

Note on determinism: `builtAt` changes every build. The "unchanged → don't write"
comparison must hash the content *excluding* `builtAt` (and anything else
time-dependent), otherwise every rebuild rewrites the file.

## 4. Settings

The settings tab follows the guidelines: sentence case, no top-level
heading, `setHeading()` for each section, and no "settings" in any heading.

Output
- Output file path. Default `link-graph.json` in the vault root. Normalised with
  `normalizePath()` and checked to end in `.json`. Missing folders are
  created.
- Pretty print. Default off.

Scope
- Include folders: a list. Empty means the whole vault.
- Exclude: a list of paths or patterns. Exclusion wins over inclusion.
- When a note is excluded, the plugin also removes:
  - its node,
  - every edge into or out of it,
  - the unresolved links found inside it.

  The settings tab says this in plain words.
- Exclude-only is the default, as in Obsidian. A note in the settings tab
  points out that exclude-only lets new folders in automatically, and that
  an include list keeps them out.

Edges
- Links in properties: on or off. Default on.
- Properties to use: all, or a named list. Default all.
- Links in body text: on or off. Default on.
- Embeds as edges: on or off, with the rel `embed`. Default off.
- Unresolved links as nodes: on or off. Default on.
- Keep the heading or block of a link as an edge attribute: on or off.
  Default off.

Nodes
- Property for the label: a name. Default `aliases`, using the first value;
  falls back to the file name.
- Property for the type: a name. Default none.
- Properties to copy onto nodes: none, a named list, or all. Default none.
  Copying properties increases the file size and what consumers can see.
- Attachments as nodes: on or off. Default off.

Behaviour
- Wait after a change: milliseconds. Default 2000.
- Write on this device: on or off. Default on. Stored per device, not in
  `data.json`, because sync tools copy `data.json` between devices.

Commands, with no default hotkeys:
- "Rebuild graph export"
- "Open graph export file"

## 5. Lifecycle and updates

onload
1. Load the settings and add the settings tab.
2. Register the commands.
3. Wait for `this.app.workspace.onLayoutReady()`. Nothing runs before then.
4. Register these listeners with `this.registerEvent(...)`:
   - `metadataCache.on('changed')`: mark the graph dirty.
   - `metadataCache.on('deleted')`: mark the graph dirty.
   - `vault.on('rename')`: mark the graph dirty, since `changed` does not
     fire on rename.
   - `metadataCache.on('resolved')`: if the graph is dirty, or the first
     build has not happened yet, schedule a rebuild after the wait time.
5. If the cache is already resolved when the layout is ready, schedule the
   first build straight away.

Rebuild (the whole graph every time, never patched)
1. List the Markdown files and apply the include and exclude rules.
2. For each file that remains, read it with `getFileCache(file)`:
   - Take `frontmatterLinks` for property edges.
   - Take `links` (and `embeds`, if on) for body edges.
   - Resolve each link with
     `getFirstLinkpathDest(getLinkpath(link), file.path)`.
   - Drop any edge whose target is excluded.
   - Turn each link that does not resolve into an unresolved node, if that
     setting is on.
3. Build a graphology `MultiDirectedGraph`, then export, sort and write the
   header.
4. Serialise the result and compare a hash with the last write. If it is
   unchanged, stop.
5. Write the file through the Vault API: `vault.create`, or `vault.modify`
   (or `vault.process`). Look the file up with `getFileByPath`. Never use
   the Adapter API.

Why rebuild everything:
- A single edit can change edges in other notes. For example, creating a
  note resolves links pointing to it from elsewhere.
- Rebuilding takes milliseconds for thousands of notes.

The output file is JSON, which Obsidian does not index, so writing it does
not trigger another rebuild. The plugin still skips its own output path
explicitly.

onunload
- Listeners registered with `registerEvent` are removed automatically.
- Cancel any rebuild that is waiting to run.

## 6. Code structure

```
src/
  main.ts          lifecycle, events, commands
  settings.ts      settings shape, defaults, settings tab
  scope.ts         include/exclude matching
  build.ts         cache → graphology graph
  serialise.ts     sorting, header, hashing
  writer.ts        Vault API writes, wait-and-compare
tests/
  build.test.ts    graph building against a fake cache
  scope.test.ts
```

- Dependency: `graphology`. Nothing else at runtime.
- Use `this.app` everywhere, never the global `app`.
- Log only errors to the console.
- Keep `build.ts`, `scope.ts`, `serialise.ts` free of runtime `obsidian` imports
  (type-only imports are fine) so they are unit-testable without the app.

Repository layout once phase 5 lands (added 2026-12-18 at Kim's request):

```
obsidian-link-graph/
  manifest.json              Obsidian plugin (release: main.js, manifest.json, styles.css)
  src/ …
  skills/
    query/
      SKILL.md               how to find, check and query the export
      references/format.md   the file format, formatVersion 1
      references/cypher.md   optional: loading the file into LadybugDB for Cypher
      scripts/query.py       Python 3.11+, standard library: schema, neighbours, path
  .claude-plugin/
    plugin.json              Claude Code plugin
    marketplace.json         makes the repository installable as a marketplace
  .cursor-plugin/ …          optional, as obsidianmd/obsidian-skills does
```

Obsidian only downloads `main.js`, `manifest.json` and `styles.css` from a release,
so the rest of the repository never reaches Obsidian users.

## 7. Phase 1 done-when

- the file updates after an edit, rename, delete or new note;
- excluded notes and the edges to them never appear;
- the output is the same byte for byte when nothing changed.

(Phases 2 CLI queries, 3 Bases graph view, 4 extra formats: done, released 1.0.0–1.3.0.)

### Phase 5. Agent skill, from the same repository (added 2026-12-18 at Kim's request)

Follows the pattern of `obsidianmd/obsidian-skills`: a `skills/` folder plus one
plugin manifest per agent tool (`.claude-plugin/plugin.json` for Claude Code,
`.cursor-plugin/` for Cursor, `gemini-extension.json` for Gemini). Layout in §6.

Installing:
- Obsidian users: the community plugin store, or BRAT.
- Claude Code users: `/plugin marketplace add <owner>/obsidian-link-graph`, then
  `/plugin install link-graph@…`; the skill then shows up as `link-graph:…`.
  (Check these commands against the Claude Code docs.)

What the skill does:
- Finds the export file and reads its header: `formatVersion`, `builtAt` and the
  counts. Warns when the file is old or its format version is unknown to it.
- Answers the common questions with `scripts/query.py` (Python 3.11+, standard library only; macOS's built-in 3.9 is not enough),
  so no database is needed: `schema`; `neighbours <path> [--rel] [--dir]`;
  `path <a> <b> [--rel]`. Results are JSON with file paths, so the model opens
  the notes themselves rather than trusting the graph alone.
- While Obsidian is running, uses the phase 2 CLI commands
  (`obsidian link-graph:schema`, `link-graph:neighbours`, `link-graph:path`;
  note: the plan's single query command became the three commands `link-graph:schema`,
  `:neighbours` and `:path`),
  and falls back to the file when Obsidian isn't running.
- States that the export is read-only towards models: what the user excluded is
  not in it, and the model never edits the file.

Rules:
- The plugin does not install the skill (that would mean writing into `.claude/`
  in the vault via the Adapter API and tying the plugin to one agent tool). The
  README and the settings tab link to the skill instead.
- A vault can build its own skill on top of the generic one, adding where its
  export lives, which property holds the type, and what its edge rels mean.

## 8. Testing

- Unit tests (vitest) for building the graph and for the scope rules, against a fake
  `metadataCache`.
- Manual tests in `~/dev/graph-export-test-vault`. Reload with the Hot-Reload plugin.
- Test vault cases: aliases; links to headings and blocks; unresolved links;
  links in list properties; nested folders; an excluded note linked from an
  included one; rename with automatic link updating on; creating a note that
  resolves existing links; a large vault (5,000+ notes, via a generator script) for timing.

## 9. Release (later)

- `manifest.json`: `minAppVersion` = lowest version the APIs used allow. `isDesktopOnly` false.
- Rename the sample plugin's placeholder classes.
- CSS classes and Obsidian CSS variables, no inline styles. `createEl`, never `innerHTML`.
- README: what the file contains; read-only towards notes; no network calls; what exclusion means.
- The plugin and the skill (phase 5) are versioned and released from the same tag.
  The skill checks `formatVersion` before it trusts the file.

## 10. Phase 6: skill and layout improvements (0.0.2)

- The compact JSON export has one record per line, so it can be searched as text. Same
  content, `formatVersion` 1; "Pretty print" stays as the indented form.
- `link-graph:info`: where the export is, which formats are on, whether this device writes,
  and the counts and build time of the graph in memory.
- The skill reads the file first, and asks a running Obsidian only when the file is missing
  or not kept up to date. A launcher (`scripts/lg`) picks the Python.
- The script answers in compact text with a line limit (`--json` for the complete objects),
  and gains `find`, `neighbours --depth`, `hubs`, `orphans`, `unresolved` and `common`.
- The config folder is detected when it is not `.obsidian`.

## 11. Phase 7: linked-data output (0.0.2)

Built to the rules in API-NOTES, "Phase 7: linked-data output".

- Two opt-in formats: `<base name>.nt` and `<base name>.jsonld`, with the same scope,
  exclusion, write-on-change and ownership rules as the other formats. No dependencies.
- `src/iri.ts` (IRIs), `src/mappings.ts` (the mapping lines), `src/linked-data.ts` (what
  both writers say), `src/ntriples.ts` and `src/jsonld.ts`.
- Settings: **Base IRI** (absolute http or https, ending in `/`) and **Mappings** (`prefix`,
  `rel:` and `type:` lines; bad lines are shown and ignored).
- Beyond the notes: U+0085, U+2028 and U+2029 are written as escapes so that a record is
  one line for any tool, and nothing can be mapped to `rdf:type`, `rdfs:label`, `rdfs:comment` or the export's own
  vocabulary namespaces.
- `tests/isomorphism.test.ts` compares the two files with jsonld.js in safe mode and checks
  every IRI against RFC 3987 (dev dependencies only); CI runs it.
- `npm run validate:formats` loads both files with rdflib and PyLD when the venv has them.
- Doubles are written as `1.5E0` (16 significant digits), not `String(n)` as API-NOTES says:
  jsonld.js rewrites every `xsd:double` to that form, so the files otherwise differed.
- Turtle, SPARQL and RDF input to the query script are not planned.
