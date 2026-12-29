# Link Graph

A typed link graph of your Obsidian vault: a graph view for Bases, an export file that stays
up to date, queries from the command line, and a skill for coding agents. Each link is
typed by where it came from.

Formerly Graph Export (https://github.com/kimgunnarsson/obsidian-graph-export); settings and files from Graph Export are not carried over.

See [Graph view](#graph-view), [Command line](#command-line) and [Agent skill](#agent-skill).

## Export file

- Writes `link-graph.json` (configurable) in graphology's serialization format, so
  `Graph.from(json)` loads it as it is. Each node and edge is on a line of its own, so the
  file can be searched with `grep`; **Pretty print** indents it instead.
- Each edge has a `rel`: the property the link sits in, `body` for links in the text, or
  `embed`. Identical links are merged and counted in `count`.
- Read-only towards your notes. The only file it writes is the export. No network calls.
- The file is only rewritten when its content changes. A file at the output path that
  this plugin did not write is never replaced.
- Settings apply when you close the settings tab. Quitting or reloading the plugin with the
  tab open discards the edits.
- Changing the output path leaves the old file behind. Delete it yourself; with
  attachments on, it would otherwise appear as a node.

## Command line

On Obsidian 1.12.2 or later, with the command line interface turned on, the graph can be
queried directly. Older versions get the export file without these commands.

    obsidian link-graph:info
    obsidian link-graph:schema
    obsidian link-graph:neighbours path=People/Ada [rel=<rel,...>] [dir=in|out|both]
    obsidian link-graph:path from=People/Ada to=Projects/Alpha [rel=<rel,...>] [dir=out|both]

`info` says where the export is, which formats are on, whether this device writes, and
what the graph holds; its `graphBuiltAt` is when the graph was last built, not when the
export last changed. `neighbours` follows both directions by default; `path` follows links forwards, and never
goes through an unresolved note or an attachment on the way. A note can be given by its path (`.md` optional,
any case) or by a name as you would write it in a wikilink. `rel` is case-sensitive, and an
unknown one is an error. A value of literally `true` is read as a flag with no value, so write
`path=true.md` for a note with that name. Each command prints one line of JSON, using the same node keys
and attributes as the export:

    {"ok":true,"data":...}
    {"ok":false,"error":"Unknown note: Nope"}

The exit code is 0 either way, so check `ok`. If a required flag is missing, Obsidian
prints its own plain-text error instead. `data` is `null` when there is no path. Queries
work when "Write on this device" is off, and excluded notes never appear in them.

## Agent skill

The repository ships a skill for [Claude Code](https://code.claude.com), so that an agent
can answer questions about how your notes are connected. It is separate from the plugin:
installing the plugin in Obsidian does not install the skill, and the plugin never writes
into `.claude/`. In Claude Code:

    /plugin marketplace add kimgunnarsson/obsidian-link-graph
    /plugin install link-graph@obsidian-link-graph

The skill is then `link-graph:query`. It reads the export file with a Python script
(standard library only, no network calls), and asks a running Obsidian through the
commands above only when the file is missing or not kept up to date. It needs
**Python 3.11 or later**; the `python3` built into macOS (3.9) is not enough, so install a
newer one, for example with Homebrew or uv. The launcher `skills/query/scripts/lg` finds
it. To run the queries yourself, clone this repository and, from its root:

    skills/query/scripts/lg --vault <vault folder> schema
    skills/query/scripts/lg --vault <vault folder> neighbours People/Ada [--depth 1-3] [--dir in|out|both]
    skills/query/scripts/lg --vault <vault folder> path People/Ada Projects/Alpha [--dir out|both]
    skills/query/scripts/lg --vault <vault folder> common People/Ada People/Charles
    skills/query/scripts/lg --vault <vault folder> find ada [--type person] [--prop team=red]
    skills/query/scripts/lg --vault <vault folder> hubs
    skills/query/scripts/lg --vault <vault folder> orphans
    skills/query/scripts/lg --vault <vault folder> unresolved
    skills/query/scripts/lg --vault <vault folder> check

On Windows, run `py -3 skills/query/scripts/query.py` with the same arguments.

The list commands and `path` take `--rel <rel,...>`. Output
is compact text, with lists cut at 50 lines (`--limit`); `--json` gives the complete answer
as `{"ok":true,"data":...,"meta":...}`. The exit code is 1 on an error. A note is found by
path or by a file name that only one note has (Obsidian also resolves other link forms).
`hubs` and `orphans` count links to and from other notes only. A config folder other than
`.obsidian` is found if it is the only one holding the plugin's settings (looked for in
the vault folder itself); `--config-dir` names it otherwise. What the agent reads from
your notes goes to the model you use it with. Excluded notes are not in the export, but an
agent with access to the vault folder can still open them.

## Graph view

On Obsidian 1.10 or later, a base can show its notes as a graph: add a view and pick
**Graph** as its layout. The base's filters choose the notes, and the links between them
come from the same graph as the export, so it works when "Write on this device" is off.
If Bases was turned off when the plugin loaded, reload the plugin after turning it on.

The view needs WebGL2. On a device without it, the view says so instead of drawing, and the
export, the queries and the command line work as usual.

View options:

- Link types: which `rel` values to draw. Empty means all.
- Click action: **Open note** (default) or **Highlight**, described below. The button beside
  **Fit** switches between them too.
- Show arrows: on by default.
- Show neighbours outside the filter: adds notes one link away, drawn dimmer.
- Show unresolved links: adds links to notes that do not exist yet.
- Use core graph colour groups: off by default, described below.
- Colour links by type: off by default. Links made in properties get a theme colour for
  each property name, picked by the name, so it stays when links are filtered out and
  rarely moves when you add a type; past eight types colours are shared, and links in the
  text and embeds keep the usual colour. Hovering or pinning a note then keeps its links'
  colours, with text links brightened to the graph's text colour; a highlighted path still
  takes the accent colour. A line that stands for several types takes the first property
  name's colour, and the legend lists it under that name.

### Forces

The sliders button beside **Fit** opens the **Forces** panel, with the core graph's four
settings, ranges and defaults:

- **Center force**: how strongly notes are drawn to the middle.
- **Repel force**: how strongly notes push each other apart.
- **Link force**: how strongly links pull.
- **Link distance**: the length a link aims for.

The graph moves as you drag a slider and then comes to rest. The view stays where it is,
so select **Fit** if the graph spreads out of sight. **Reset to defaults** restores
all four. Press Esc or select outside the panel to close it. The values are saved with the
view, apart from the core graph's own. Large graphs (over 1,000 nodes, or 300 on mobile),
and readers who ask for reduced motion, get the finished layout without the movement.

### Colours

When the base has a **Group** set, each group's notes get a colour from the theme, in group
order; the colours repeat after eight. A colour too faint to see against the background is
lightened or darkened. Colours you chose for the core graph's groups are used as they are. Notes without a value keep the usual colour. A list
value such as `hub, person` is one group, as in Bases.

With **Use core graph colour groups** on, the groups from the core graph's settings colour
nodes too. The first matching group wins, and takes precedence over the base's group; nodes
that match none keep the base's colour. The view only reads `graph.json`, and picks up
changes within a few seconds. These parts of a query are understood:

- `path:` and `file:` (part of the path or file name) and `tag:` (nested tags included), in
  any letter case;
- `[property:value]`: part of the property's name, and part of its value, or whole words of
  it with `[property:"value"]`; a quoted name, as in `["property":"value"]`, is the whole
  name; any item of a list may match;
- `OR` in capitals, terms side by side (both must match), a leading `-`, and parentheses.

A group whose query has anything else is skipped as a whole and greyed out in the legend.
That includes plain words, `content:`, `line:` and `section:`, `[property]` without a value,
`[property:null]`, values of several words without quotes, values starting with `-`, `<`,
`>` or `=`, and regular expressions. A leading slash, as in `path:/Projects`, starts a
regular expression in core; it is read as plain text only when it is a single word at the
end of the query or closed by a second slash. Queries over 1000 characters are skipped too.

A legend at the top right, under the buttons, lists the groups and, with **Colour links by
type** on, the link types drawn and the text links. Point at a row to pick out its nodes, or
its links and the notes at their ends. Select **Legend** to fold it away.
Missing notes are never coloured. Neighbours outside the filter stay dim; one that a core
group matches shows that group's colour, dimmed as much.

Click a note to open it (with the usual modifier for a new tab), and hover to highlight its
links and neighbours; hovering a label works the same.

With **Click action** set to **Highlight**, a click pins a note's highlight instead. A click
on a second note highlights a shortest path between the two, following the links that are
drawn, in either direction; missing notes and attachments can end a path but not carry it.
With two notes pinned, clicking one of them unpins it and leaves the other, and clicking
any other note starts over there. Click a single pinned note again, click empty space or
press Esc to clear. Cmd/Ctrl-click still opens the note. Pins are not saved.

A graph opens at once and settles as you watch (above 1,000 notes, 300 on mobile, it is
redrawn now and then); panning, zooming or dragging stops the view following it.

Drag a note (or its label) to move it: up to 1,000 notes (300 on mobile), the
rest follows under the same forces, and settles when you let go. Positions last until the
base is reopened.
Double-click zooms in, and **Fit** shows the whole graph. Animations are turned off when your
system asks for reduced motion. An excluded note that the base lists is drawn on its own, with no links. The view
stops at 3,000 nodes (1,000 on mobile). After disabling and re-enabling the plugin, open bases
come back; a graph embedded in a note needs the note reopened.

## For other plugins

A running Link Graph offers a read-only API as `app.plugins.plugins['link-graph'].api`: the
notes, their typed links, and a callback after each build. It hands out copies, and excluded
notes are unknown to it. The types are in `src/api.ts`. The API may load after your plugin, so
listen for `link-graph:api` on `app.workspace`, which is triggered when it arrives or goes away.

## Output formats

JSON is on by default. CSV, GraphML, GEXF, N-Triples and JSON-LD can be turned on in the settings; at least one
format stays on. They use the output path's name, in the same folder:

| Format            | Files for `link-graph.json`                    |
|-------------------|------------------------------------------------|
| JSON (graphology) | `link-graph.json`                              |
| CSV               | `link-graph.nodes.csv`, `link-graph.edges.csv` |
| GraphML 1.0       | `link-graph.graphml`                           |
| GEXF 1.3          | `link-graph.gexf`                              |
| N-Triples         | `link-graph.nt`                                |
| JSON-LD 1.1       | `link-graph.jsonld`                            |

All come from the same graph. Nodes have `label`, `type`, `unresolved` and `props`; edges
have `rel`, `count` and `subpaths`. `props` and `subpaths` are JSON text. In GEXF an edge's
`weight` is its `count`. The `attachment` marker on attachment nodes is only in the JSON.

The CSV files are UTF-8 without a BOM, with LF line endings and RFC 4180 quoting; an empty
field means no value. CSV, GraphML and GEXF hold no timestamps.

Values are written exactly as they appear in your notes. A label or property starting with
`=`, `+`, `-` or `@` can be read as a formula if you open the CSV in a spreadsheet app, so
import it as text there, or use a database tool.

The GraphML schema only allows ids without spaces or `/`. Node ids here are vault paths, as
in the other formats, so a strict schema validation of a real vault's file fails on them.
networkx loads it.

Each file is rewritten only when its content changes, and a file this plugin did not write
is left alone. A CSV file counts as the plugin's if its header row matches. Turning a format
off leaves its old files in place.

DuckDB:

```sql
CREATE TABLE nodes AS FROM read_csv('link-graph.nodes.csv', header = true,
    types = {'type': 'VARCHAR', 'props': 'VARCHAR'});
CREATE TABLE edges AS FROM read_csv('link-graph.edges.csv', header = true,
    types = {'subpaths': 'VARCHAR'});
SELECT n.label, count(*) AS links
FROM edges e JOIN nodes n ON n.id = e.target
GROUP BY ALL ORDER BY links DESC;
```

Kùzu:

```cypher
CREATE NODE TABLE Note(id STRING, label STRING, type STRING, unresolved BOOLEAN, props STRING,
    PRIMARY KEY (id));
CREATE REL TABLE Link(FROM Note TO Note, rel STRING, count INT64, subpaths STRING);
COPY Note FROM 'link-graph.nodes.csv' (header = true);
COPY Link FROM 'link-graph.edges.csv' (header = true);
```

Neo4j, with the files in its import folder:

```cypher
CREATE CONSTRAINT note_id IF NOT EXISTS FOR (n:Note) REQUIRE n.id IS UNIQUE;

LOAD CSV WITH HEADERS FROM 'file:///link-graph.nodes.csv' AS row
MERGE (n:Note {id: row.id})
SET n.label = row.label, n.type = row.type, n.unresolved = toBoolean(row.unresolved),
    n.props = row.props;

LOAD CSV WITH HEADERS FROM 'file:///link-graph.edges.csv' AS row
MATCH (a:Note {id: row.source}), (b:Note {id: row.target})
MERGE (a)-[l:LINK {rel: row.rel}]->(b)
SET l.count = toInteger(row.count), l.subpaths = row.subpaths;
```

## Linked data

**N-Triples** and **JSON-LD** write the graph as RDF, both off by default. The two files say
the same triples, with no timestamp:

- each note, attachment and missing note has an `rdfs:label`;
- the note type is its `rdf:type`;
- each link is a triple whose predicate is the link type;
- copied properties, when that setting is on, are literals: text (dates too) as plain
  strings, numbers as `xsd:integer`, or as `xsd:double` in canonical form (`1.5E0`, to 16 significant
  digits), booleans as `xsd:boolean`. A list
  gives one triple per item. Nested objects, nested lists and empty values are left out;
- one triple, `<base> rdfs:comment "generator: link-graph"`, marks the file.

### IRIs

Every IRI starts with **Base IRI**, by default `https://vault.invalid/`, which resolves
nowhere. It is an http or https address ending in `/`, without user name, query or fragment. Set your own before merging the files of several vaults.

| What | IRI |
|---|---|
| note or attachment | base + its path, as `People/Ada%20Lovelace.md` |
| missing note | base + `unresolved#` + its name |
| link type, note type, property | base + `rel#`, `type#` or `prop#` + its name |

Names are normalised to NFC and percent-encoded, keeping only letters, marks, digits and
`- . _ ~` (and `/` between folders). Renaming or moving a note changes its IRI. Names that
differ only in Unicode normalisation share one IRI, as do links to a missing note that
differ only in letter case.

### Mappings

To use another vocabulary for a link or note type, add lines under **Mappings**:

    prefix skos = http://www.w3.org/2004/02/skos/core#
    prefix schema = https://schema.org/
    rel:related = skos:related
    rel:owner = schema:owner
    type:person = schema:Person

A term is a full IRI or `prefix:name` with a declared prefix. The prefixes `rel`, `prop`,
`type`, `label`, `xsd` and common URI schemes are reserved. A full IRI whose scheme is
also a declared prefix (`ex://…` beside `prefix ex`) is ambiguous and refused. Nothing
can be mapped to `rdf:type`, `rdfs:label`, `rdfs:comment` or the export's own `rel#`,
`type#`, `prop#` and `unresolved#` IRIs. A line that cannot be used is shown in the setting,
with the reason, and ignored.

### What is dropped

A link's count and the headings or blocks it points to are not written. Links that come to
say the same thing, such as two link types mapped to one term, are one triple.

### SPARQL

The plugin has no query engine for RDF. Load the `.nt` file into a tool that has one, such
as Apache Jena, Oxigraph or rdflib. Every Turtle reader accepts it too.

## Exclusion

An excluded note has no node, no edges into or out of it, and none of its unresolved links
appear. If you copy properties onto nodes, values that link to an excluded note are left out.
Plain text that merely mentions an excluded note's name is not detected.

A link to an excluded note is dropped, while a link to a missing note becomes an unresolved
node. Someone who can read both the export and the linking note can therefore tell that the
excluded note exists.

Patterns are paths from the vault root, matched without regard to case. A folder covers
everything in it. `*` and `?` match within one folder, `**` across folders.

## Development

    npm install
    npm run dev      # watch build
    npm run build    # type check and production build
    npm test
    npm run test:skill
    node scripts/gen-large-vault.mjs <empty target dir> [count]

## License

MIT. See [LICENSE](LICENSE).
