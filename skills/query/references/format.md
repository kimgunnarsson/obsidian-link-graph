# The export file, formatVersion 1

One JSON object in [graphology's serialization format](https://graphology.github.io/serialization.html):
a directed multigraph with self-loops.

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
