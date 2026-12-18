#!/usr/bin/env python3
"""Queries a Link Graph file, answering as the plugin's CLI commands do.

Python 3.11+, standard library only. Reads files, writes nothing, no network.
Prints compact text, or with --json one line: {"ok": true, "data": ..., "meta": ...} or
{"ok": false, "error": ...}. Exits 0 or 1 to match.
"""
import sys

# Python reads the whole file before running any of it, so for an old one to get this
# far and say what is wrong, no syntax in the file may be newer than what it knows.
if sys.version_info < (3, 11):
    message = (
        "link-graph query needs Python 3.11 or later; found %d.%d. "
        "Install a newer Python (for example with Homebrew or uv)." % sys.version_info[:2]
    )
    options = sys.argv[1 : sys.argv.index("--")] if "--" in sys.argv else sys.argv[1:]
    if "--json" in options:
        sys.stdout.write('{"ok":false,"error":"%s"}\n' % message)
    else:
        sys.stdout.write("error: %s\n" % message)
    sys.exit(1)

import argparse
import json
import re
import unicodedata
from collections import deque
from pathlib import Path

FORMAT_VERSION = 1
DEFAULT_OUTPUT = "link-graph.json"
DEFAULT_LIMIT = 50
MAX_DEPTH = 3
JSON_OFF = (
    "JSON output is turned off in Link Graph's settings; turn it on, "
    "or use the live commands while Obsidian is running"
)


class Failure(Exception):
    pass


def damaged(what):
    return Failure(f"Export is damaged: {what}")


def js_order(text):
    """Sorts as JavaScript compares strings: by UTF-16 code unit."""
    return text.encode("utf-16-be", "surrogatepass")


def object_order(key):
    """The order of a JavaScript object's keys: array indices first, by number."""
    index = key.isascii() and key.isdigit() and str(int(key)) == key and int(key) < 2**32 - 1
    return (0, int(key), b"") if index else (1, 0, js_order(key))


def fold(text):
    return unicodedata.normalize("NFC", text).lower()


def strip_md(text):
    return text[:-3] if text.endswith(".md") else text


def entries(data, name, strings):
    """`data[name]` as a list of objects with these string fields and attributes."""
    listed = data.get(name)
    if not isinstance(listed, list):
        raise damaged(f"{name} is not a list")
    for entry in listed:
        if not isinstance(entry, dict):
            raise damaged(f"an entry in {name} is not an object")
        for field in strings:
            if not isinstance(entry.get(field), str):
                raise damaged(f"an entry in {name} has no {field}")
        if not isinstance(entry.get("attributes"), dict):
            raise damaged(f"an entry in {name} has no attributes")
    return listed


class Graph:
    def __init__(self, data):
        self.nodes, self.edges, self.out, self.into = {}, {}, {}, {}
        for node in entries(data, "nodes", ["key"]):
            key = node["key"]
            if not isinstance(node["attributes"].get("type", ""), str):
                raise damaged("a node type is not text")
            self.nodes[key] = node["attributes"]
            self.out[key], self.into[key] = [], []
        for edge in entries(data, "edges", ["key", "source", "target"]):
            if not isinstance(edge["attributes"].get("rel"), str):
                raise damaged("an edge has no rel")
            times = edge["attributes"].get("count", 1)
            if type(times) is not int or times < 1:
                raise damaged("an edge count is not a positive whole number")
            if edge["source"] not in self.nodes or edge["target"] not in self.nodes:
                raise damaged("an edge leads to a node that is not there")
            self.edges[edge["key"]] = edge
            self.out[edge["source"]].append(edge["key"])
            self.into[edge["target"]].append(edge["key"])

    def rel(self, edge):
        return self.edges[edge]["attributes"]["rel"]

    def passable(self, key):
        """Only notes link things up: not missing ones, nor attachments."""
        return not (self.nodes[key].get("unresolved") or self.nodes[key].get("attachment"))

    def degree(self, key, rels):
        """Links out of and into a node, from and to other nodes only."""
        return tuple(
            sum(
                1
                for e in side[key]
                if self.edges[e][far] != key and (rels is None or self.rel(e) in rels)
            )
            for side, far in ((self.out, "target"), (self.into, "source"))
        )

    def node(self, key):
        return {"key": key, "attributes": self.nodes[key]}

    def edge(self, key):
        edge = self.edges[key]
        return {name: edge[name] for name in ("key", "source", "target", "attributes")}


def schema(graph):
    types, rels = {}, {}
    for attributes in graph.nodes.values():
        if "type" in attributes:
            types[attributes["type"]] = types.get(attributes["type"], 0) + 1
    for key in graph.edges:
        rels[graph.rel(key)] = rels.get(graph.rel(key), 0) + 1
    ordered = lambda counts: {k: counts[k] for k in sorted(counts, key=object_order)}
    return {
        "counts": {
            "nodes": len(graph.nodes),
            "edges": len(graph.edges),
            "unresolved": sum(1 for a in graph.nodes.values() if a.get("unresolved")),
        },
        "nodeTypes": ordered(types),
        "edgeRels": ordered(rels),
    }


def find_node(graph, given):
    """A path (".md" optional, any case) or a file name that only one note has."""
    if given in graph.nodes:
        return given
    wanted = fold(given.lstrip("/"))
    keys = sorted(graph.nodes, key=js_order)
    for candidate in (wanted, wanted + ".md"):
        for key in keys:
            if fold(key) == candidate:
                return key
    named = [
        key
        for key in keys
        if not graph.nodes[key].get("unresolved")
        and strip_md(fold(key[key.rfind("/") + 1 :])) == strip_md(wanted)
    ]
    if len(named) == 1:
        return named[0]
    raise Failure(f"Unknown note: {given}")


def steps(graph, node, direction, rels):
    """The edges at a node, each once, with the node at the far end."""
    found = {}
    sides = []
    if direction != "in":
        sides.append((graph.out[node], "target"))
    if direction != "out":
        sides.append((graph.into[node], "source"))
    for edges, end in sides:
        for edge in edges:
            if rels is None or graph.rel(edge) in rels:
                found[edge] = (edge, graph.edges[edge][end])
    return sorted(
        found.values(),
        key=lambda s: (js_order(s[1]), js_order(graph.rel(s[0])), js_order(s[0])),
    )


def neighbours(graph, path, direction, rels):
    node = find_node(graph, path)
    found = steps(graph, node, direction, rels)
    far = dict.fromkeys(to for _, to in found)
    return {
        "node": graph.node(node),
        "nodes": [graph.node(key) for key in far if key != node],
        "edges": [graph.edge(e) for e in sorted((e for e, _ in found), key=js_order)],
    }


def shortest_path(graph, start, goal, direction, rels):
    start, goal = find_node(graph, start), find_node(graph, goal)
    came_from = {start: None}
    queue = deque([start])
    while queue and goal not in came_from:
        node = queue.popleft()
        if node != start and not graph.passable(node):
            continue
        for edge, to in steps(graph, node, direction, rels):
            if to not in came_from:
                came_from[to] = (node, edge)
                queue.append(to)
    if goal not in came_from:
        return None
    nodes, edges = [goal], []
    while came_from[nodes[0]] is not None:
        node, edge = came_from[nodes[0]]
        nodes.insert(0, node)
        edges.insert(0, edge)
    return {"nodes": [graph.node(k) for k in nodes], "edges": [graph.edge(e) for e in edges]}


def levels(graph, path, direction, rels, depth):
    """Notes by their distance from a note, each with the links from one step nearer."""
    start = find_node(graph, path)
    seen, frontier, result = {start}, [start], []
    for distance in range(1, depth + 1):
        found = {}
        for node in frontier:
            if node != start and not graph.passable(node):
                continue
            for edge, to in steps(graph, node, direction, rels):
                if to in seen:
                    continue
                parent, edges = found.setdefault(to, (node, []))
                if parent == node:
                    edges.append(edge)
        if not found:
            break
        frontier = sorted(found, key=js_order)
        seen.update(found)
        result.append(
            {
                "distance": distance,
                "nodes": [graph.node(k) for k in frontier],
                "edges": [graph.edge(e) for k in frontier for e in found[k][1]],
            }
        )
    return {"node": graph.node(start), "levels": result}


def with_degree(graph, key, rels):
    out, into = graph.degree(key, rels)
    return {**graph.node(key), "out": out, "in": into}


def find(graph, text, kind, prop, rels):
    wanted = fold(text)
    if prop is not None:
        name, separator, value = prop.partition("=")
        if not separator or not name:
            raise Failure("prop must be written as name=value")

    def matches(key):
        attributes = graph.nodes[key]
        if kind is not None and fold(attributes.get("type", "")) != fold(kind):
            return False
        if prop is not None:
            props = attributes.get("props")
            held = props.get(name) if isinstance(props, dict) else None
            items = held if isinstance(held, list) else [held]
            if not any(
                fold(v if isinstance(v, str) else json.dumps(v)) == fold(value)
                for v in items
                if v is not None
            ):
                return False
        return any(
            wanted in fold(part)
            for part in (str(attributes.get("label", "")), key[key.rfind("/") + 1 :], key)
        )

    def rank(key):
        names = (str(graph.nodes[key].get("label", "")), key[key.rfind("/") + 1 :])
        return (wanted not in [strip_md(fold(n)) for n in names], js_order(key))

    return [with_degree(graph, k, rels) for k in sorted(filter(matches, graph.nodes), key=rank)]


def hubs(graph, rels):
    found = [with_degree(graph, k, rels) for k in graph.nodes]
    found = [n for n in found if n["out"] + n["in"]]
    return sorted(found, key=lambda n: (-n["out"] - n["in"], js_order(n["key"])))


def orphans(graph, rels):
    """Notes with no link to or from anything else."""
    return [
        graph.node(key)
        for key in sorted(graph.nodes, key=js_order)
        if graph.passable(key)
        and all(to == key for _, to in steps(graph, key, "both", rels))
    ]


def unresolved(graph, rels):
    found = []
    for key, attributes in graph.nodes.items():
        if not attributes.get("unresolved"):
            continue
        linkers = sorted({to for _, to in steps(graph, key, "in", rels)}, key=js_order)
        if linkers or rels is None:
            found.append({**graph.node(key), "from": linkers})
    return sorted(found, key=lambda n: (-len(n["from"]), js_order(n["key"])))


def common(graph, first, second, direction, rels):
    """Notes that are neighbours of both."""
    ends = [find_node(graph, first), find_node(graph, second)]
    sides = []
    for end in ends:
        side = {}
        for edge, to in steps(graph, end, direction, rels):
            side.setdefault(to, []).append(edge)
        sides.append(side)
    shared = sorted(sides[0].keys() & sides[1].keys() - set(ends), key=js_order)
    return {
        "a": graph.node(ends[0]),
        "b": graph.node(ends[1]),
        "nodes": [
            {
                **graph.node(key),
                "a": [graph.edge(e) for e in sides[0][key]],
                "b": [graph.edge(e) for e in sides[1][key]],
            }
            for key in shared
        ],
    }


# Text output. Note names and labels are untrusted, so none may break out of its line.
# Controls, line separators, and the marks that reorder text on screen.
CONTROL = re.compile("[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]")


def clean(text):
    return CONTROL.sub(lambda found: json.dumps(found.group())[1:-1], str(text))


def name_of(graph, key):
    attributes = graph.nodes[key]
    about = [attributes.get("label")]
    about.append("missing" if attributes.get("unresolved") else attributes.get("type"))
    about = ", ".join(clean(part) for part in about if part)
    return f"{clean(key)}  ({about})" if about else clean(key)


def limited(lines, limit):
    if len(lines) <= limit:
        return lines
    return [*lines[:limit], f"… and {len(lines) - limit} more (use --limit)"]


def count(number, word):
    return f"{number} {word}{'' if number == 1 else 's'}"


def side_of(edge, node):
    if edge["source"] == edge["target"]:
        return "self"
    return "out" if edge["source"] == node else "in"


def link_of(edge):
    attributes = edge["attributes"]
    times = attributes.get("count", 1)
    return clean(attributes["rel"]) + (f" x{times}" if times != 1 else "")


def text_schema(graph, data):
    listed = lambda counts: ", ".join(f"{clean(k)} {v}" for k, v in counts.items()) or "none"
    return [
        ", ".join(f"{k} {v}" for k, v in data["counts"].items()),
        f"types: {listed(data['nodeTypes'])}",
        f"rels: {listed(data['edgeRels'])}",
    ]


def text_neighbours(graph, data, limit, direction, rels):
    node = data["node"]["key"]
    lines, totals = [], {}
    for edge, far in steps(graph, node, direction, rels):
        found = graph.edges[edge]
        side = side_of(found, node)
        totals[side] = totals.get(side, 0) + 1
        lines.append((("out", "self", "in").index(side), f"{side} {link_of(found)}  {name_of(graph, far)}"))
    sides = [s for s in ("out", "in") if direction in (s, "both")]
    sides += ["self"] if "self" in totals else []
    head = ", ".join(f"{s} {totals.get(s, 0)}" for s in sides)
    lines.sort(key=lambda line: line[0])
    return [f"{name_of(graph, node)}  {head}", *limited([line for _, line in lines], limit)]


def text_levels(graph, data, limit, depth):
    start = data["node"]["key"]
    total = sum(len(level["nodes"]) for level in data["levels"])
    lines = [f"{name_of(graph, start)}  {count(total, 'note')} within {depth}"]
    left = limit
    for level in data["levels"]:
        lines.append(f"distance {level['distance']}: {count(len(level['nodes']), 'note')}")
        links = {}
        # The end of each link that is new at this distance.
        keys = {n["key"] for n in level["nodes"]}
        for edge in level["edges"]:
            far = edge["target"] if edge["target"] in keys and edge["source"] not in keys else edge["source"]
            links.setdefault(far, []).append(edge)
        for node in level["nodes"][: max(left, 0)]:
            key = node["key"]
            edges = links[key]
            parent = edges[0]["source"] if edges[0]["target"] == key else edges[0]["target"]
            how = ", ".join(f"{side_of(e, parent)} {link_of(e)}" for e in edges)
            via = f"  via {clean(parent)}" if level["distance"] > 1 else ""
            lines.append(f"  {how}  {name_of(graph, key)}{via}")
        left -= len(level["nodes"])
    if left < 0:
        lines.append(f"… and {-left} more (use --limit)")
    return lines


def text_path(graph, data):
    if data is None:
        return ["no path"]
    keys = [n["key"] for n in data["nodes"]]
    lines = [f"path: {count(len(data['edges']), 'link')}", name_of(graph, keys[0])]
    for before, key, edge in zip(keys, keys[1:], data["edges"]):
        arrow = "->" if edge["source"] == before else "<-"
        lines.append(f"{arrow} {link_of(edge)}  {name_of(graph, key)}")
    return lines


def text_degrees(graph, data, limit, title):
    lines = [f"out {n['out']}, in {n['in']}  {name_of(graph, n['key'])}" for n in data]
    return [title, *limited(lines, limit)]


def text_orphans(graph, data, limit):
    lines = [name_of(graph, n["key"]) for n in data]
    return [count(len(data), "orphan"), *limited(lines, limit)]


def text_unresolved(graph, data, limit):
    lines = []
    for note in data:
        linkers = [clean(k) for k in note["from"]]
        shown = ", ".join(linkers[:5]) + (f", +{len(linkers) - 5} more" if len(linkers) > 5 else "")
        lines.append(f"{name_of(graph, note['key'])}  <- {shown}")
    return [count(len(data), "missing note"), *limited(lines, limit)]


def text_common(graph, data, limit):
    a, b = data["a"]["key"], data["b"]["key"]
    lines = []
    for note in data["nodes"]:
        how = [
            ", ".join(f"{side_of(e, end)} {link_of(e)}" for e in note[side])
            for side, end in (("a", a), ("b", b))
        ]
        lines.append(f"{name_of(graph, note['key'])}  a: {how[0]}  b: {how[1]}")
    return [
        f"a = {name_of(graph, a)}",
        f"b = {name_of(graph, b)}",
        count(len(lines), "shared neighbour"),
        *limited(lines, limit),
    ]


def text_check(data):
    lines = []
    for name, value in data.items():
        if name == "warnings":
            lines += [f"warning: {clean(w)}" for w in value]
        else:
            shown = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
            lines.append(f"{name}: {clean(shown)}")
    return lines


def text_meta(meta):
    line = (
        f"[{clean(meta['file'])}; built {clean(meta['builtAt'])}; "
        f"written by link-graph {clean(meta['writtenBy'])}]"
    )
    return [line, *(f"warning: {clean(w)}" for w in meta.get("warnings", []))]


def has_plugin_data(folder):
    try:
        return (folder / "plugins" / "link-graph" / "data.json").is_file()
    except OSError:
        return False


def config_dir(vault):
    """`.obsidian`, or else the one dot-folder that holds the plugin's settings."""
    if (vault / ".obsidian").is_dir():
        return ".obsidian"
    try:
        found = [p.name for p in vault.iterdir() if p.name.startswith(".") and has_plugin_data(p)]
    except OSError:
        found = []
    return found[0] if len(found) == 1 else ".obsidian"


def vault_above(start, config):
    """
    `start` or the nearest folder above it with a config folder. A config folder other
    than `.obsidian` is only looked for in `start`, unless `config` names it.
    """
    if config is None and config_dir(start) != ".obsidian":
        return start
    for folder in (start, *start.parents):
        if (folder / (config or ".obsidian")).is_dir():
            return folder
    return None


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


# What JavaScript's `trim` takes off, which is not quite what Python's `strip` does.
JS_SPACE = "\t\n\v\f\r \u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(
    map(chr, range(0x2000, 0x200B))
)


def normalize_path(path):
    """Obsidian's `normalizePath`."""
    path = re.sub(r"[\\/]+", "/", path).strip("/") or "/"
    return unicodedata.normalize("NFC", re.sub("[\u00a0\u202f]", " ", path))


def valid_output_path(given):
    """The plugin's `validOutputPath` (src/options.ts): the path it writes, or None."""
    path = normalize_path(given.strip(JS_SPACE))
    hidden = any(part.startswith(".") for part in path.split("/"))
    return path if path.lower().endswith(".json") and not hidden else None


def settings(vault, config):
    """The plugin's data.json, or nothing if it cannot be read."""
    try:
        data = read_json(vault / config / "plugins" / "link-graph" / "data.json")
    except (OSError, ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def json_off(given):
    """The plugin keeps JSON on when no other format is."""
    others = ("formatCsv", "formatGraphml", "formatGexf", "formatNtriples", "formatJsonld")
    return given.get("formatJson") is False and any(given.get(k) is True for k in others)


def output_path(vault, config):
    """Where the plugin's settings say the export is."""
    given = settings(vault, config).get("outputPath")
    path = valid_output_path(given) if isinstance(given, str) else None
    # A drive letter would lead out of the vault on Windows.
    if path is None or Path(path).drive:
        return DEFAULT_OUTPUT
    return path


def locate(file, vault, config):
    """The export to read, its vault if that can be told, and the config folder's name."""
    if vault is not None:
        vault = Path(vault).expanduser().resolve()
        if not vault.is_dir():
            raise Failure(f"No such vault folder: {vault}")
    if file is not None:
        path = Path(file).expanduser().resolve()
        vault = vault or vault_above(path.parent, config)
    else:
        here = Path.cwd().resolve()
        vault = vault or vault_above(here, config) or here
        path = None
    config = config or (".obsidian" if vault is None else config_dir(vault))
    return path or vault / output_path(vault, config), vault, config


def load(path):
    try:
        data = read_json(path)
    except FileNotFoundError:
        raise Failure(f"No export at {path}")
    except OSError as error:
        raise Failure(f"Could not read {path}: {error.strerror}")
    except UnicodeDecodeError:
        raise damaged("not UTF-8 text")
    except ValueError as error:
        raise damaged(f"not valid JSON ({error})")
    header = data.get("attributes") if isinstance(data, dict) else None
    if not isinstance(header, dict) or header.get("generator") != "link-graph":
        raise Failure(f"Not a Link Graph file: {path}")
    version = header.get("formatVersion")
    if type(version) is not int or version != FORMAT_VERSION:
        raise Failure(
            f"Unknown formatVersion: {json.dumps(version)}. This script reads version {FORMAT_VERSION}."
        )
    return header, Graph(data)


def plugin_enabled(vault, config):
    """Whether Obsidian loads the plugin in this vault. None if that cannot be told."""
    try:
        enabled = read_json(vault / config / "community-plugins.json")
    except FileNotFoundError:
        # Obsidian writes the file once a community plugin is enabled.
        return False if (vault / config).is_dir() else None
    except (OSError, ValueError, RecursionError):
        return None
    return "link-graph" in enabled if isinstance(enabled, list) else None


def upkeep(path, vault, config):
    """Whether the plugin keeps this file up to date, and what speaks against it."""
    enabled = None if vault is None else plugin_enabled(vault, config)
    expected = None if vault is None else (vault / output_path(vault, config)).resolve()
    matches = None if expected is None else path.resolve() == expected
    warnings = []
    if vault is None:
        warnings.append("No vault found, so it cannot be told whether this file is kept up to date.")
    elif enabled is False:
        warnings.append("Link Graph is not enabled in this vault, so the export will not update.")
    elif enabled is None:
        warnings.append(
            "Could not tell whether Link Graph is enabled in this vault "
            f"(config folder: {config}; --config-dir names another)."
        )
    if matches is False:
        warnings.append(f"The plugin's settings write to {expected}, not to this file.")
    if vault is not None and json_off(settings(vault, config)):
        warnings.append(
            "JSON output is turned off in Link Graph's settings, so this file no longer updates."
        )
    return enabled, matches, warnings


def check(path, vault, header, config):
    data = {"file": str(path), "vault": None if vault is None else str(vault)}
    data["formatVersion"] = header.get("formatVersion")
    data["pluginVersion"] = header.get("pluginVersion")
    data["builtAt"] = header.get("builtAt")
    data["builtAtMeans"] = "graph last changed"
    for name in ("counts", "nodeTypes", "edgeRels"):
        data[name] = header.get(name)
    data["pluginEnabled"], data["matchesSettings"], data["warnings"] = upkeep(path, vault, config)
    data["note"] = (
        '"Write on this device" is set per device and cannot be checked from outside Obsidian.'
    )
    return data


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Failure(message)


def parser():
    where = Parser(add_help=False, allow_abbrev=False)
    where.add_argument("--file", default=argparse.SUPPRESS, help="the export file")
    where.add_argument("--vault", default=argparse.SUPPRESS, help="the vault folder")
    where.add_argument(
        "--config-dir", default=argparse.SUPPRESS, help="the vault's config folder (.obsidian)"
    )
    where.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="print JSON")
    where.add_argument(
        "--limit",
        default=argparse.SUPPRESS,
        help=f"lines of a list in text output ({DEFAULT_LIMIT}); JSON is always complete",
    )
    top = Parser(prog="query.py", parents=[where], allow_abbrev=False)
    commands = top.add_subparsers(dest="command", required=True, parser_class=Parser)

    def command(name, help):
        return commands.add_parser(name, parents=[where], help=help, allow_abbrev=False)

    command("check", "the header, and whether the plugin keeps this file up to date")
    command("schema", "counts of notes, note types and link types")
    near = command("neighbours", "notes linked to or from a note")
    near.add_argument("path")
    near.add_argument("--rel")
    near.add_argument("--dir", default="both", help="in, out or both (default)")
    near.add_argument("--depth", default="1", help=f"links away, 1 (default) to {MAX_DEPTH}")
    route = command("path", "shortest chain of links between two notes")
    route.add_argument("source", metavar="from")
    route.add_argument("target", metavar="to")
    route.add_argument("--rel")
    route.add_argument("--dir", default="out", help="out (default) or both")
    search = command("find", "notes whose label, file name or path contains a text")
    search.add_argument("text")
    search.add_argument("--type")
    search.add_argument("--prop", help="name=value, for a property copied into the export")
    search.add_argument("--rel")
    for name, about in (
        ("hubs", "the notes with the most links to and from other notes"),
        ("orphans", "notes with no links to or from other notes"),
        ("unresolved", "missing notes, and what links to them"),
    ):
        command(name, about).add_argument("--rel")
    shared = command("common", "notes linked with both of two notes")
    shared.add_argument("first", metavar="a")
    shared.add_argument("second", metavar="b")
    shared.add_argument("--rel")
    shared.add_argument("--dir", default="both", help="in, out or both (default)")
    return top


def direction(given, allowed):
    if given not in allowed:
        raise Failure(f"dir must be one of: {', '.join(allowed)}")
    return given


def rel_filter(graph, given):
    if given is None:
        return None
    rels = [r.strip() for r in given.split(",") if r.strip()]
    if not rels:
        raise Failure("rel needs a value")
    known = list(schema(graph)["edgeRels"])
    unknown = [r for r in rels if r not in known]
    if unknown:
        raise Failure(
            f"Unknown rel: {', '.join(unknown)}. Known rels: {', '.join(known) or 'none'}"
        )
    return set(rels)


def whole(given, name, most=None):
    if not (given.isascii() and given.isdigit()) or not 1 <= int(given) <= (most or int(given)):
        raise Failure(f"{name} must be a number from 1" + (f" to {most}" if most else ""))
    return int(given)


def answer(args, graph, limit):
    """The data a command asks for, and how to say it as text."""
    rels = rel_filter(graph, getattr(args, "rel", None))
    if args.command == "schema":
        data = schema(graph)
        return data, lambda: text_schema(graph, data)
    if args.command == "neighbours":
        way = direction(args.dir, ["in", "out", "both"])
        depth = whole(args.depth, "depth", MAX_DEPTH)
        if depth > 1:
            data = levels(graph, args.path, way, rels, depth)
            return data, lambda: text_levels(graph, data, limit, depth)
        data = neighbours(graph, args.path, way, rels)
        return data, lambda: text_neighbours(graph, data, limit, way, rels)
    if args.command == "path":
        way = direction(args.dir, ["out", "both"])
        data = shortest_path(graph, args.source, args.target, way, rels)
        return data, lambda: text_path(graph, data)
    if args.command == "find":
        data = find(graph, args.text, args.type, args.prop, rels)
        title = f'{len(data)} matching "{clean(args.text)}"'
        return data, lambda: text_degrees(graph, data, limit, title)
    if args.command == "hubs":
        data = hubs(graph, rels)
        title = count(len(data), "linked note")
        return data, lambda: text_degrees(graph, data, limit, title)
    if args.command == "orphans":
        data = orphans(graph, rels)
        return data, lambda: text_orphans(graph, data, limit)
    if args.command == "unresolved":
        data = unresolved(graph, rels)
        return data, lambda: text_unresolved(graph, data, limit)
    way = direction(args.dir, ["in", "out", "both"])
    data = common(graph, args.first, args.second, way, rels)
    return data, lambda: text_common(graph, data, limit)


def query(argv):
    """The answer's data, its `meta`, and its lines of text."""
    args = parser().parse_args(argv)
    limit = whole(getattr(args, "limit", str(DEFAULT_LIMIT)), "limit")
    path, vault, config = locate(
        getattr(args, "file", None), getattr(args, "vault", None), getattr(args, "config_dir", None)
    )
    try:
        header, graph = load(path)
    except Failure:
        named = getattr(args, "file", None) is not None
        if not named and not path.exists() and json_off(settings(vault, config)):
            raise Failure(JSON_OFF) from None
        raise
    meta = {
        "file": str(path),
        "builtAt": header.get("builtAt"),
        "writtenBy": header.get("pluginVersion"),
    }
    warnings = upkeep(path, vault, config)[2]
    if warnings:
        meta["warnings"] = warnings
    if args.command == "check":
        data = check(path, vault, header, config)
        return data, meta, lambda: text_check(data)
    data, text = answer(args, graph, limit)
    return data, meta, lambda: [*text(), *text_meta(meta)]


def encode(envelope):
    return json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))


def run(argv):
    """What to print and the exit code. Whatever goes wrong, it says so and no more."""
    options = argv[: argv.index("--")] if "--" in argv else argv
    as_json = "--json" in options
    try:
        data, meta, text = query(argv)
        if as_json:
            return encode({"ok": True, "data": data, "meta": meta}), 0
        return "\n".join(text()), 0
    except Failure as error:
        message = str(error)
    except RecursionError:
        message = "Export is damaged: nested too deeply"
    except Exception as error:
        message = f"Query failed: {type(error).__name__}"
    if as_json:
        return encode({"ok": False, "error": message}), 1
    return f"error: {clean(message)}", 1


def main():
    output, code = run(sys.argv[1:])
    # UTF-8 whatever the console is; a lone surrogate becomes its JSON escape.
    sys.stdout.buffer.write(output.encode("utf-8", "backslashreplace") + b"\n")
    return code


if __name__ == "__main__":
    sys.exit(main())
