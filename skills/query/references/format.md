# The export file, formatVersion 1

One JSON object in [graphology's serialization format](https://graphology.github.io/serialization.html):
a directed multigraph with self-loops.

## Layout

With "Pretty print" off (the default) the file has one record per line: `{"options":…,`,
then `"attributes":…,`, then `"nodes":[`, a node per line, `],`, `"edges":[`, an edge per
line, `]}`. Line
separators inside strings are escaped, so each record is one line for any tool. An edge's
fields are always in the order `key`, `source`, `target`, `attributes`, so these regular
expressions match whole edges and never a node:

    ^\{"key":"[^"]*","source":"<key>",
    ^\{"key":"[^"]*","source":"([^"\\]|\\.)*","target":"<key>",

`<key>` is the full node key as a JSON string without its quotes, with regex characters
escaped. With "Pretty print" on, the file is indented instead. Both are the same JSON.

## `options`

    {"type": "directed", "multi": true, "allowSelfLoops": true}

## `attributes` (the header)

| Field | Meaning |
|---|---|
| `generator` | always `"link-graph"` |
| `pluginVersion` | the plugin that wrote the file |
| `formatVersion` | `1` |
| `builtAt` | ISO 8601 time of the build that last changed the content |
| `counts` | `nodes`, `edges`, `unresolved` |
| `nodeTypes` | number of nodes of each `type` |
| `edgeRels` | number of edges of each `rel` |

## `nodes`: `{key, attributes}`

`key` is the file's vault path, such as `People/Ada Lovelace.md`.

A link to a note that does not exist gives a node keyed `unresolved:<name>`: the link
path without `.md`, NFC-normalised and lower-cased, so every spelling of it is one node.
There is no file behind it.

| Attribute | Meaning |
|---|---|
| `label` | the label property (first value), else the file name; for a missing note, its name as linked |
| `unresolved` | `true` for a missing note |
| `type` | from the type property, when set |
| `props` | copied frontmatter properties, when that setting is on |
| `attachment` | `true` for a non-Markdown file, when attachments are included |

## `edges`: `{key, source, target, attributes}`

`key` is an opaque id. `source` and `target` are node keys.

| Attribute | Meaning |
|---|---|
| `rel` | where the link is: the frontmatter property's name (`related`, `owner`…), `body` for links in the text, or `embed` |
| `count` | how many identical links were merged into this edge |
| `subpaths` | headings and blocks linked to (`#Heading`, `#^block`), when that setting is on |

A property called `body` or `embed` gives the same `rel` as text links or embeds. What a
property `rel` means is up to the vault: read a few of the notes to find out.

## What is left out

Excluded notes have no node, no edges and none of their unresolved links. Which edges
exist also depends on the plugin's settings (property links, body links, embeds,
unresolved links, attachments).

## The linked-data files

When turned on, `<base name>.nt` (N-Triples) and `<base name>.jsonld` (JSON-LD 1.1) sit
beside the export and hold the same triples: `rdfs:label` per node, `rdf:type` for the
note type, one triple per link with the link type as predicate, and copied properties as
literals. IRIs are a base (default `https://vault.invalid/`) plus the percent-encoded path;
`unresolved#`, `rel#`, `type#` and `prop#` follow the base for missing notes and names,
unless the settings map a link or note type to another term. Counts, headings and blocks
are not in them. `query.py` does not read them.

## The script's `meta`

`query.py --json` adds `meta` beside `data`; its text output ends with the same facts.

| Field | Meaning |
|---|---|
| `file` | the export that was read |
| `builtAt` | the header's `builtAt` |
| `writtenBy` | the header's `pluginVersion` |
| `warnings` | only when there is something against the file being kept up to date |
