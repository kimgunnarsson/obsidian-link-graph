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

# 0.0.2 part A review

Reviewed 2026-12-18: the uncommitted working tree compared with `2bda86e` (0.0.1), code only. I did not use the test vault and edited no source files.

## Checks run

| Check | Result |
|---|---|
| `npm run build` | passes |
| `npx vitest run` | 24 files, 289 tests pass |
| `npm run lint` | 0 errors, 1 warning, the same one as in 0.0.1 |
| `npm run test:skill` | 31 tests OK |
| `claude plugin validate .` | passes |
| `dash -n scripts/lg` | parses; no bashisms found |
| Launcher by hand | Copied to a folder with a space in its name and run with a reduced PATH: the uv fallback works and exit codes pass through. With no Python it prints the JSON error and exits 1 |
| query.py by hand | A crafted graph tested `--depth 1–4`, `--limit`, hubs, orphans, unresolved (with and without `--rel`), common (`--dir both`/`out`), find, and labels holding `\n`, U+2028, U+0085 and ESC |

## Findings

### 1. should-fix: the uv fallback asks for exactly Python 3.12
`skills/query/scripts/lg:13`: `uv run … --python 3.12`. uv reads `3.12` as `==3.12.*`. Take a machine whose only Python 3.11 or later is managed by uv, with a version other than 3.12 (3.11, 3.13 or 3.14). It fails even though a suitable Python is installed.
It then prints uv's own non-JSON error, for example "No interpreter found for Python 3.12 … downloads are set to 'never'", and the exit code is uv's.
Separately, the loop tries `python3.13 python3.12 python3.11 python3`. A Mac whose `python3` is the system 3.9 and whose only newer Python is `python3.14` therefore skips to uv.
**Fix:**
- Use `--python '>=3.11'`.
- Try `python3` first, or add `python3.14`.
- Update `test_falls_back_to_uv` (`tests/skill/test_query.py:489`), which asserts the `3.12` string.

### 2. should-fix: the Grep hint can match lines that are not edges
`skills/query/SKILL.md` (§1, last paragraph) and `references/format.md:10` say "a line holding `"source":"<path>"` … is one whole edge". This fails in three ways:
- A node line holds the same text when the note has a property named `source` or `target` whose value is that string. `props` are copied into the export, and `source` is a common property name.
- Grep takes a regex: `.` in `.md`, and `(`, `[` or `+` in note names, are metacharacters.
- The pattern only works with the full key, including `.md` and the closing quote. Without them, `People/Ada` also matches `People/Adam.md`. Elsewhere the skill tells agents that `.md` is optional.

**Fix:** anchor the pattern on the edge record's fixed key order: `^\{"key":"[^"]*","source":"People/Ada\.md"` and `","target":"People/Ada\.md","attributes"`. Say to use the full path with `.md` and to escape regex characters, or to use a fixed-string search.

### 3. nit: `count` reaches text output without cleaning
`query.py:362-363` (`link_of`). `times` comes from the file and goes into the text as it is. In my test, a file whose `"count"` was `"2\n[forged meta]"` printed an extra line that looked like the meta line. Labels, keys, types and rels are all escaped correctly, including U+2028, U+0085 and ESC.
The plugin always writes whole numbers, so this needs a hand-edited file that still passes the generator check.
**Fix:** in `Graph.__init__`, call the file damaged if `count` is present but not a positive int, or use `clean(str(times))`.

### 4. nit: a note that only links to itself is both a hub and an orphan
- `hubs` (`degree`) counts a self-loop as `out 1, in 1`.
- `orphans` (`all(to == key …)`) ignores self-loops.

So in my test `self.md` was listed by both commands.
**Fix:** leave self-loops out of `degree` for `hubs`, or say in the help text that they count.

### 5. nit: `builtAt` from `link-graph:info` means something else than `builtAt` elsewhere
`src/info.ts:28` and `graph-cache.ts:67`. Here it is when the graph in memory was last rebuilt. The rebuild happens on every change, including changes that leave the content the same.
In the file header and in the script's `meta`, `builtAt` is "graph last changed". The skill now compares the two.
**Fix:** rename it to `graphBuiltAt`, or say what it means where `info` is described (SKILL.md §2 and the README).

### 6. nit: some errors are JSON even in text mode
The launcher's "no Python" message (`lg:16`) and query.py's message on Python below 3.11 (`query.py:12-16`) always print JSON. SKILL.md says "Errors start `error:` and exit 1".
An agent will still understand them, and the exit code is 1.
**Fix:** say "or a JSON `error`" in SKILL.md, or print `error: …` unless `--json` is among the arguments.

### 7. nit: "one record per line" holds only for `\n`
`JSON.stringify` leaves U+2028, U+2029 and U+0085 raw in labels and props. `\n` never appears inside a record, so `grep`, ripgrep and `split('\n')` are fine. But Python's `str.splitlines()` and some editors break a record at those characters.
**Fix:** one clause in `format.md` "Layout": "lines are separated by `\n`; other Unicode line separators can occur inside a record".

### 8. nit: config-folder detection looks at every folder above
`query.py:500-505`. `vault_above` calls `config_dir` for each folder from the working folder up to `/`, whenever that folder has no `.obsidian`. Each call lists the dot-entries of that folder and checks `<dot>/plugins/link-graph/data.json`, for example under `~`.
It only reads names and file status and opens nothing, but it goes beyond the promise of reading only the export, `data.json` and `community-plugins.json`.
**Fix:** search for a non-`.obsidian` config folder only in a folder given by `--vault`, or the export file's own folder, and leave the upward walk to `.obsidian`. Or stop the walk at the home folder.

### 9. nit: test gaps
- The text cleaning is tested only with `\n` (`test_query.py:254, 420`). Add U+2028, U+0085 and ESC to a label, and a crafted `count` once item 3 is fixed.
- There is no Python test that a 0.0.1 single-line export still loads, and no TS test that `JSON_KIND.isOwn` accepts that layout. Both work: the regex's `[^[]` also matches newlines, and Python uses `json.loads`. A one-line fixture would keep it that way.
- The launcher is not tested from a path containing a space. I checked that by hand.
- The parity test still covers schema, neighbours and path through `--json`, with `meta` removed safely: a label cannot hold an unescaped `,"meta":{"file":`. The new commands have no counterpart in the plugin, so only `test_query.py` covers them. That is fine, as long as everyone knows it.

## Verified clean (no action)

- **Layout writer** (`serialise.ts:58-69`):
  - `JSON.stringify` escapes every control character, so no record can contain a raw `\n`.
  - The empty graph gives valid JSON.
  - Pretty mode is unchanged.
  - The output is deterministic.
  - `withoutBuiltAt` still finds the header's `builtAt` first.
  - The `OWN_JSON` regex matches both the new layout and 0.0.1's single line, because `[^[]` spans newlines.
  - The only effect on the no-op check: the first build after upgrading rewrites a 0.0.1 file once, which is expected.
- **`enabledFiles`** is now the single place that decides formats for both `outputFiles` and `info`. It keeps the "JSON when nothing else is on" rule.
- **Launcher:**
  - POSIX `sh`; `CDPATH= cd --`; quoted `"$here"` and `"$@"`.
  - `exec` passes the exit code through.
  - It never downloads, thanks to `--no-python-downloads`, and installs nothing.
  - The file is mode 755. Check that it stays so when committed.
- **query.py commands:**
  - Depth grouping assigns each note to its nearest distance, with the links from the first parent in sort order. It does not expand through missing notes or attachments, though it lists them. Over 3 is refused.
  - The arithmetic for `--limit` and the "… and N more" line is right, including across depth levels.
  - Totals stay complete.
  - `common` excludes both ends. Operator precedence in `keys() & keys() - set(ends)` gives the same result.
  - `unresolved --rel` drops missing notes with no linker of that rel.
  - Errors say `error: …` (or `{"ok":false}` with `--json`) and exit 1. There are no tracebacks.
  - It still uses the standard library only, writes nothing and makes no network calls.
- **JSON output off:**
  - The script says so only when the export is missing and no `--file` was given.
  - `meta.warnings` says so when an old file is still there.
- **`link-graph:info`:**
  - It reports the vault name, config folder, output path, formats, `writesHere`, version, build time and counts: nothing beyond what the skill needs.
  - With writing off, it still reports the path and `writesHere: false`.
  - It is only registered when the plugin's state is passed, and older apps skip it through `registerCommands`.
  - Unknown flags are rejected.
- **SKILL.md:**
  - Still short.
  - It works from the file first.
  - It allows the live CLI only for a missing or unmaintained file and only when Obsidian is already running (`pgrep`), and it does not launch the app.
  - The rules on quoting, pointers, read-only access and excluded notes are kept, and nothing is installed.

# 0.0.2 part B review

Reviewed 2026-12-18: the uncommitted working tree compared with `2bda86e` (0.0.1). This covers the linked-data output (`src/iri.ts`, `mappings.ts`, `linked-data.ts`, `ntriples.ts`, `jsonld.ts`, settings, README and skill notes) and re-checks part A. I did not use the test vault and edited no source files. I ran my own probes from `/tmp/ldprobe`: bundled with esbuild from `src/`, and checked with rdflib 7.6.0 and PyLD 3.3.0 from `/tmp/fmt-venv`.

## Checks run

| Check | Result |
|---|---|
| `npm run build` | passes |
| `npx vitest run` | 25 files, 320 tests pass |
| `npm run lint` | 0 errors, 1 warning, the same one as in 0.0.1 |
| `npm run test:skill` | OK |
| `claude plugin validate .` | passes |
| `npm run validate:formats` | link-graph (13 triples), torture (17), mapped (16) and pretty (16): `.nt` and `.jsonld` are isomorphic in rdflib and PyLD |
| My probes | Adversarial segments, base IRIs and mapping lines, then `.nt` against `.jsonld` through rdflib and PyLD. Results below |

## Findings

### 1. should-fix: some base IRIs that `validBaseIri` accepts give files that disagree
`src/iri.ts:57`. The host part `[^/@:]+` lets `?` and `#` through, so `https://x#y/` and `https://a?b/` count as valid. API-NOTES P7 rule 3 says "no `?` or `#`".
- With `https://x#y/`:
  - the `.nt` writes `<https://x#y/a.md>`, and `<https://x#y/unresolved#m>`, which has two `#` and so is not an IRI;
  - the JSON-LD resolves `@id`s against a base that has a fragment, which gives `<https://x/a.md>`.
  - I checked this: the files are **not isomorphic** in PyLD or rdflib.
- With `https://a?b/`: PyLD agrees, but rdflib does not.

The settings box and `coerceSettings` both rely on this check, so a user can save such a base.
**Fix:** change the authority to `[^/?#@:]+`, or reject any `?` or `#` in the whole base. Add both to the "accepts only a usable base" test.

### 2. should-fix: a mapping whose scheme matches a declared prefix makes the two files disagree
`src/mappings.ts:24-30`. Take `prefix ex = https://ex.org/` with `rel:n = ex://evil`:
- `absolute()` accepts `ex://evil` as a full IRI, so the `.nt` has `<ex://evil>`.
- The JSON-LD key is `ex://evil`, and PyLD 3.3 expands it with the `ex` prefix to `<https://ex.org///evil>`. rdflib keeps it as it is.

I checked this: the files are **not isomorphic** under PyLD. The reserved scheme list only protects `http`, `https`, `urn`, `tag`, `obsidian`, `file` and `mailto`.
**Fix:** in `expand`, if the part before the first `:` is a declared prefix, treat the term as prefixed. Reject a local part that starts with `//`. Alternatively, refuse any absolute term whose scheme is a declared prefix.

### 3. should-fix: nothing in CI or vitest checks that the two files are isomorphic
- The only real-parser check is `scripts/validate-ld.py`, run by `npm run validate:formats`. That needs a local `/tmp/fmt-venv`, prints "Skipped" without it, and is not in `.github/workflows/lint.yml`.
- `tests/linked-data.test.ts` checks the bytes and the structure, but never parses `.nt` against `.jsonld`.
- API-NOTES P7-7 also names an rfc3987 check on every IRI and jsonld.js `safe: true`, the strictest processor it found. Neither is run (rfc3987 isn't installed in the venv).

Items 1 and 2 both got past the current checks for this reason.
**Fix:** add a CI step that installs `rdflib pyld rfc3987` and runs `validate-ld.py` on generated files, or add jsonld.js as a dev dependency and compare `toRDF(safe: true)` with a small N-Triples reader in vitest. Add these adversarial cases to the generated set:
- bases with `#`, `?` and userinfo;
- a scheme-like prefixed term;
- paths with ` a `, `%20`, `..` and lone surrogates.

### 4. nit: a base IRI may carry a user name and password
`validBaseIri` accepts `https://user:pw@host/`. The credentials then appear in every triple of files that users will share.
**Fix:** reject userinfo (`@` before the first `/` after `//`).

### 5. nit: some mapping error messages mislead
- `rel:e = https://ex.org/x"y` and a value ending in U+0085 report `unknown prefix "https"`. Being an absolute IRI fails on characters, so the value falls through to the prefixed path.
- `rel: foo = …`, with a space after `:`, maps the name `" foo"`. That never matches a rel, and no error is shown.
- A mapping for a rel or type that doesn't exist in the vault is silently unused. That one is fine.

**Fix:**
- When the value looks like `scheme://`, report "the IRI has a character an IRI cannot hold".
- Trim the name after `rel:` or `type:`.

### 6. nit: mappings can point at reserved or our own predicates
- `rel:x = rdf:type` is accepted. Links then make notes `rdf:type` of other notes, mixed with the real note types. The two files stay isomorphic; this is only about meaning.
- `rel:x = https://vault.invalid/prop#born` is accepted too. Links then share a predicate with the copied property `born`.

**Fix:** reject `rdf:type`, and IRIs under `<base>prop#` and `<base>type#`, with the same message as for label and comment. Or decide they are allowed and say so in the README.

### 7. nit: README does not say that names differing only in normalisation merge
API-NOTES P7-1 rule 1 says "Document it". In my probe, `Cafe\u0301.md` and `Café.md` both became `<…/Café.md>`. The two label triples then attach to one subject, and the JSON-LD has two node objects with the same `@id`. This can only happen on Linux.
**Fix:** add one sentence under README "IRIs".

## Verified clean (no action)

- **`segment()`**:
  - follows P7-1: NFC; lone surrogates become U+FFFD;
  - keeps raw only unreserved ASCII and letters, marks and digits in `ucschar` that aren't bidi controls; everything else is upper-case `%XX`;
  - `.` and `..` become `%2E`;
  - `%` becomes `%25`, so `a .md` and `a%20.md` stay distinct (`a%20.md` and `a%2520.md`);
  - leading and trailing spaces are encoded, and long names are no problem.
- **No IRI collisions** apart from item 7:
  - a raw `#` never appears in a note IRI, so notes can't collide with `rel#`, `type#`, `prop#` or `unresolved#` IRIs;
  - `:` is encoded, so a relative `@id` is never read as a compact IRI;
  - a vault path is never empty, so no note can be `<base>` (the marker);
  - notes named `rel` or `label` get `<base>rel` and `<base>label`, which differ from the vocabulary IRIs.
- **N-Triples:**
  - the header line;
  - literals: `" \ LF CR TAB BS FF` are escaped, other C0 and DEL as `\uXXXX`, and U+0085/2028/2029 too (the stated deviation);
  - the `ref()` guard throws on any character an IRI may not hold;
  - lines are deduplicated and sorted;
  - nothing is version- or time-dependent.
- **JSON-LD:**
  - context order and contents as specified, with no `@vocab`;
  - the marker node comes first;
  - nodes are sorted by `@id`, all values are arrays, and numbers and booleans are written as `@value` with `@type`;
  - the compact form has one node per line;
  - line separators are escaped after `JSON.stringify`, which is safe because they can only occur inside strings.
- **Literals:**
  - safe integers are `xsd:integer`; other finite numbers are `xsd:double` (`2**60` gives `"1152921504606847000"`); `-0` gives `"0"`;
  - dates stay plain strings;
  - lists give one triple per item;
  - nested lists and objects, `null` and non-finite numbers are skipped;
  - count and subpaths are dropped.
- **Mapping injection:**
  - a single line cannot carry a newline;
  - a newline inside a `data.json` array element fails the regex;
  - `>`, `"`, spaces, NBSP and a bad `%zz` are rejected by `iriCharacters`, and `<…>` brackets are stripped before the check;
  - rdfs:label and rdfs:comment are refused for rels, which protects the marker key;
  - the prefix names `rel`, `prop`, `type`, `label` and `xsd` are reserved, as are http, https, urn, tag, obsidian, file and mailto.
- **Privacy:** both writers use the same built graph as JSON. Excluded notes and their unresolved links are not in it, and copied props pass through `scrub()` (`build.ts:60`). This is tested in "says nothing of excluded notes".
- **Ownership:**
  - `.nt` must start with `# generator: link-graph\n`;
  - `.jsonld` must have the marker node first in `@graph`, compact or pretty. A foreign file can't match this from inside a string, because the quotes would be escaped;
  - both formats compare whole strings (`plain`).
- **Settings UI:**
  - "Linked data" heading;
  - sentence-case names;
  - Obsidian components only, with no inline styles or `innerHTML`;
  - an invalid base is discarded and shown as "Not saved."; mapping errors appear in the description;
  - the at-least-one-format rule covers the new toggles.

## Part A fixes

| Part A item | Status |
|---|---|
| 1 uv asks for 3.12 | **Resolved.** `--python '>=3.11'`, `python3.14` added. uv is tested with `python -c ''` before it runs, so a uv without a suitable Python gives our own error. I re-ran it in a folder with a space and a reduced PATH: it works, and exit codes pass through |
| 2 Grep hint | **Resolved.** The patterns are anchored on `^\{"key":"[^"]*","source":…` (backlinks skip an escaped source), with full key and regex-escaping advice |
| 3 `count` unchecked | **Resolved.** The loader rejects a non-positive-int count (`query.py:96-98`) |
| 4 self-loop hub and orphan | **Resolved.** `degree` ignores self-loops |
| 5 `builtAt` in `info` | **Resolved.** Renamed `graphBuiltAt`, explained in the README and SKILL.md |
| 6 JSON errors in text mode | **Resolved** in both `lg` and the Python version guard (`error: …` unless `--json` comes before `--`) |
| 7 U+2028 in records | **Resolved** more strictly than suggested: the compact JSON escapes U+0085/2028/2029, and format.md says so |
| 8 config-folder walk | **Resolved.** A non-`.obsidian` config folder is only looked for in the starting folder |
| 9 test gaps | **Resolved.** The cleaning test covers `\r \v ESC DEL U+0085/2028/2029/202E`; `export-0.0.1.json` is loaded in Python and TS; the launcher is tested from a folder with a space |

No regressions found. One small inconsistency: the JSON escape writes lower-case hex (`\u2028`, `serialise.ts:75`), while the linked-data writers use upper case. Both are valid.

# 0.0.3 quoted property review

Reviewed 2026-12-18: the uncommitted working tree compared with `5f009b8` (`src/groups.ts`, `tests/groups.test.ts`, README, API-NOTES). Code only. vitest: 26 files, 392 tests pass. Build passes. Lint shows the same single warning as before.

## Verdict

The fix is correct and minimal. Two lines of the parser changed: `QUOTED_NAME`, and the exact-name comparison. The bare-name path is unchanged.

- **Linear time.** `QUOTED_NAME` (`^\s*"([^"\\]*)"\s*:([\s\S]*)$`) and the tokenizer's bracket rule (`"[^"]*"|[^\]"]`) each have alternatives that start differently, and nothing nests, so there is no backtracking blow-up. The 1000-character and 50-level limits still apply before parsing.
- **Malformed input.** I probed these forms, and each answered in under 1 ms without throwing:
  - an unterminated quote (`["type:person]`, `["a":"b]`);
  - nested brackets (`[["a":b]]`);
  - 999 quotes;
  - repeated `"a"` runs;
  - escaped quotes;
  - a NUL character;
  - tab and newline around the colon.

  The malformed ones are all skipped.
- **Skipping.** Escaped names, `["type"]`, `null`, `""` names, regex names and values, multi-word bare values and stray quotes are skipped, as before (see the test "skips the quoted-name forms it does not read").
- **No regression.** Every earlier test passes, and the bare form `[type: person]` still matches by substring.
- **Privacy.** No call site changed, so groups are still evaluated only against notes in the graph.
- **Tests.** They follow the API-NOTES table line by line: exact name in any case; spaces and a colon inside quotes; whole word against part of the value; a list item; negation compared with a quoted `-person`.

## Findings

### 1. nit: three quoted forms are accepted though core was never checked on them
The rule is to skip anything uncertain. The API-NOTES table covers neither of these, and the plugin reads both:
- `[" ":x]`: a name that is only spaces.
- `["a]b":x]`: a `]` inside a quoted name. The tokenizer allows it, but core's own scanner might end the bracket at the first `]`.

A third form reaches the same code path:
- `["type":a:b]`: a bare value holding `:`. It is read as part of the value. Core's split for the quoted form is unverified; the bare `[a:b:person]` matches nothing in core.

None of these can be inserted by Obsidian's search UI, so the risk is low.
**Fix:** check the three in the CLI and add them to the table, or skip them: a name that is empty after trimming, a name containing `[` or `]`, and a bare value containing `:`.

### 2. nit: control characters in a quoted name are accepted
`["\u0000":x]` and names with tabs or newlines are read. They are harmless, since they only ever match a property of that exact name.
**Fix (optional):** add `[\u0000-\u001f]` to the skip rule, for symmetry with "uncertain means skip".

# 0.0.4 review

Reviewed 2026-12-18: the uncommitted working tree compared with `f7d78bf` (0.0.3), code only. I did not use the test vault and edited no source files.

## Checks run

| Check | Result |
|---|---|
| `npm run build` | passes |
| `npx vitest run` | 28 files, 404 tests pass |
| `npm run lint` | 0 errors, 1 warning, the same one as before |

## Findings

### 1. should-fix: a slider moved while a big graph opens freezes it half laid out
This is the `slices` opening, for more nodes than the live cap.

**Path:**
1. `proceed()` sets `job = 'layout'`.
2. A slider calls `reshape()` (`view.ts:1074`). That sets `reshapeAfter = !this.progressive`, which is false, and calls `interrupt()`.
3. `interrupt()` → `abandon()` sets `this.progressive = null` (`view.ts:612`) and schedules a draw.
4. In `draw()`, `fresh = !this.renderer || this.unfinished()` (`view.ts:445`) is now **false**:
   - `progressive` was just cleared;
   - `this.physics` is null in the slices path.
5. So `planLayout` gets `placedAt` for every node. Then `added` is empty, `ticks = 0` and there is no physics.
6. `present` shows the nodes where the last 250 ms redraw left them, and nothing moves again.

That contradicts "a slider change restarts from the seed". A data change mid-opening is fine: it goes through `draw()` while `progressive` is still set.
**Fix:** keep the fact that an opening was interrupted for the next draw, for example a `reseed` flag set in `reshape()` before `interrupt()` and read in `fresh`. Or let `abandon()` leave `progressive` for `draw()` to clear. Add an `opening.test.ts` case: a slider during `slices`, then the positions must equal `layOut` with the new forces.

### 2. should-fix: the longest-frame regression is probably a wasted full redraw in `mount`
- `sigma.setGraph()` ends in a synchronous `this.refresh()` (sigma `setGraph`), which reprocesses every node and edge and renders.
- In an opening, `mount` then calls `renderer.startFollow()`. That sets a custom bbox, which changes the normalisation, and then calls `sigma.refresh()` synchronously **again** (`sigma-adapter.ts:731`).
- `settleArrows(false)` then runs `highlight()`.

So the mount task processes the whole graph twice, and the first pass uses a bbox that is thrown away at once. The fixed-path mount also did two full passes (`setGraph`, then `settleArrows` → `refresh`). But there the first pass was not throw-away, and the opening adds the bbox and `measure` work on top.

In `slices` there is a second contributor. Each redraw (`show()` every 250 ms) updates all positions (`plan.finish` → `updateEachNodeAttributes`), so sigma fully reprocesses on the next animation frame. `Chunks` runs an 8 ms work slice in that same frame.

Cheap cuts, to measure with `performance.mark` around `mount` and `show`:
1. Start following **before** `setGraph`: set up the framing and custom bbox first. Then setGraph's own refresh is the only full pass. Or have `startFollow` call `scheduleRefresh()` rather than `refresh()`: the canvas is still `is-entering` (opacity 0), so a stale first render is never seen.
2. In `proceed`, give a redraw its own chunk: return `false` straight after `show()`, without running `plan.work` in the same task, and skip the next slice in the frame where sigma processes.
3. For `slices` only, consider `renderLabels: false` until the layout is done. Label layout over 2,000 nodes is a large share of each pass, and labels on nodes that are still moving are not worth it.

### 3. nit: link colours move when a link type is added to the vault
`relTones` assigns palette colours in name order over all the vault's property rels, so adding `alpha` shifts every later type to the next colour. The README says "the same one whatever is filtered out", which is true. But "stable" doesn't hold across vault edits.
**Fix (optional):** derive the colour from a hash of the rel name, as with node seeds. Or say in the README that colours follow name order over the vault's link types.

### 4. nit: a link with several types is coloured by one but listed under all
- `edgeTone` takes the first property rel by name.
- `linkRows` lists the link under every rel it carries.

Hovering the `related` row can therefore light a line drawn in `owner`'s colour. A rel literally named `Text links` would also show twice under one name (the lit ids are by index, so nothing breaks).
**Fix:** list a link only under the rel that gives its colour, or show its colour in the row as a mixed swatch. Rename the plain row to something that can't be a property name, for example *Links in text*, in italics.

### 5. nit: `linkRows` is O(types × links)
`links.filter(...)` runs once for each rel. With hundreds of rels and 10,000+ drawn links, that is millions of `includes` calls on every recolour.
**Fix:** one pass that groups links by rel.

### 6. nit: test gaps
- Item 1: a slider during `slices`. There is also no test that a **data change** mid-opening restarts from the seed, for either opening.
- Reduced motion: `setUp(reduced)` exists in `opening.test.ts`, but no test uses it. Add one that checks `present(..., null)` takes the compute-then-show path with no loop.
- A drag during `animate`: it should end the opening (`left = 0`, live decay), and `holdFrame` should stop the following.
- The shader rule (`LINE_COLOUR`) isn't checked. A JS mirror of the formula, tested so that with every `keep` false it equals the 0.0.3 `mix(u_line, u_focused, member)`, would protect "option off renders as before".
- No DOM test covers the "Link types" legend rows or their hover.

## Verified clean (no action)

- **Determinism:**
  - `Physics.tick()` counts `left` per tick, whether the ticks come from `settling()` slices or from `step()` in frames, so the ticks are the same in either path.
  - `step`'s `over` only bounds how many ticks a frame takes.
  - Tests check positions equal to `layOut` at 16, 33 and 250 ms frames for `animate`, and for `slices` under a slow clock.
  - A drag (`reheat`) during an opening switches to live decay, so the result depends on the drag, as it should.
- **Lifecycle:**
  - The frame loop ends when the physics is at rest and `follow()` reports done. The ease is about 1.2 s with a 200 ms time constant to within span/500.
  - `abandon()` cancels chunks and the progressive state; the test "leaves no loop when dropped" covers both openings.
  - `Framing` uses timestamps only, with no timers.
  - Any camera `updated` event (pan, zoom, `fit`), and `holdFrame` / `releaseFrame`, end the following.
  - Reduced motion (`duration(1) === 0`) gives `opening = null`, the old path.
  - A pane with no size makes `follow` return false, so the loop runs only while there is physics.
- **Link colours, option off:**
  - `displayGraph` makes the same `DisplayEdge` objects, with `rels` and `tone` absent.
  - `planLayout` adds edges with `{}`, as before.
  - In the shader, `accents` equals `weights` when no lit item keeps its colour. Then `plain = u_line` and `mix(…, u_focused, accent)` is the old formula, and the arrowheads are unchanged.
  - The edge z-order is still lit above unlit (2 against 0).
- **Link colours, option on:**
  - The tint comes in as a vertex attribute from the edge reducer, so it is set on process, not each frame.
  - `keep` follows: hovered and pinned notes keep their colours (`keep: this.colourLinks`), legend link rows keep theirs, and paths and group rows take the accent.
  - The `around` cache is cleared in `present`, and toggling the option changes `shown`.
  - The rel filter is applied before `rels` are collected, so the legend and the colours agree.
- **Privacy:** tones and the legend come from the built vault graph (`held`) and from drawn edges only. Excluded notes and their links are never in either.
- **Legend layout:**
  - It is pure CSS: one `link-graph-side` column holds the buttons, the Forces panel and the legend.
  - The legend shrinks first (`flex-shrink: 10`, `min-height`) and scrolls (`overflow: auto`, `max-height: 50%`). It can't overlap the panel, and both are limited to the pane's width.
  - `pointer-events: none` on the column keeps the graph reachable around them.
  - DOM order matches visual and keyboard order.
  - `<details>` / `<summary>` stays the collapsible, and rows are focusable with focus and blur hover.
  - The Forces panel still restores focus through `root.doc`.
- **No regressions** in groups, click modes or Forces. The click-mode toggle no longer interrupts a `slices` opening, which is correct, since it changes no positions.
