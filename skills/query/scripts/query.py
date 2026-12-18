#!/usr/bin/env python3
"""Queries a Link Graph file, answering as the plugin's CLI commands do.

Python 3.11+, standard library only. Reads files, writes nothing, no network.
Prints one line of JSON: {"ok": true, "data": ...} or {"ok": false, "error": ...},
and exits 0 or 1 to match.
"""
import sys

# Python reads the whole file before running any of it, so for an old one to get this
# far and say what is wrong, no syntax in the file may be newer than what it knows.
if sys.version_info < (3, 11):
    sys.stdout.write(
        '{"ok":false,"error":"link-graph query needs Python 3.11 or later; found %d.%d. '
        'Install a newer Python (for example with Homebrew or uv)."}\n' % sys.version_info[:2]
    )
    sys.exit(1)

import argparse
import json
import re
import unicodedata
from collections import deque
from pathlib import Path

FORMAT_VERSION = 1
DEFAULT_OUTPUT = "link-graph.json"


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
            if edge["source"] not in self.nodes or edge["target"] not in self.nodes:
                raise damaged("an edge leads to a node that is not there")
            self.edges[edge["key"]] = edge
            self.out[edge["source"]].append(edge["key"])
            self.into[edge["target"]].append(edge["key"])

    def rel(self, edge):
        return self.edges[edge]["attributes"]["rel"]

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
        attributes = graph.nodes[node]
        # Only notes link things up: not missing ones, nor attachments.
        if node != start and (attributes.get("unresolved") or attributes.get("attachment")):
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


def vault_above(start, config):
    for folder in (start, *start.parents):
        if (folder / config).is_dir():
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


def output_path(vault, config):
    """Where the plugin's settings say the export is."""
    try:
        given = read_json(vault / config / "plugins" / "link-graph" / "data.json")["outputPath"]
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        return DEFAULT_OUTPUT
    path = valid_output_path(given) if isinstance(given, str) else None
    # A drive letter would lead out of the vault on Windows.
    if path is None or Path(path).drive:
        return DEFAULT_OUTPUT
    return path


def locate(file, vault, config):
    """The export to read, and its vault if that can be told."""
    if vault is not None:
        vault = Path(vault).expanduser().resolve()
        if not vault.is_dir():
            raise Failure(f"No such vault folder: {vault}")
    if file is not None:
        path = Path(file).expanduser().resolve()
        return path, vault or vault_above(path.parent, config)
    here = Path.cwd().resolve()
    vault = vault or vault_above(here, config) or here
    return vault / output_path(vault, config), vault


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


def check(path, vault, header, config):
    data = {"file": str(path), "vault": None if vault is None else str(vault)}
    data["formatVersion"] = header.get("formatVersion")
    data["pluginVersion"] = header.get("pluginVersion")
    data["builtAt"] = header.get("builtAt")
    data["builtAtMeans"] = "graph last changed"
    for name in ("counts", "nodeTypes", "edgeRels"):
        data[name] = header.get(name)
    enabled = None if vault is None else plugin_enabled(vault, config)
    expected = None if vault is None else (vault / output_path(vault, config)).resolve()
    data["pluginEnabled"] = enabled
    data["matchesSettings"] = None if expected is None else path.resolve() == expected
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
    if data["matchesSettings"] is False:
        warnings.append(f"The plugin's settings write to {expected}, not to this file.")
    data["warnings"] = warnings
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
    route = command("path", "shortest chain of links between two notes")
    route.add_argument("source", metavar="from")
    route.add_argument("target", metavar="to")
    route.add_argument("--rel")
    route.add_argument("--dir", default="out", help="out (default) or both")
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


def query(argv):
    args = parser().parse_args(argv)
    config = getattr(args, "config_dir", ".obsidian")
    path, vault = locate(getattr(args, "file", None), getattr(args, "vault", None), config)
    header, graph = load(path)
    if args.command == "check":
        return check(path, vault, header, config)
    if args.command == "schema":
        return schema(graph)
    if args.command == "neighbours":
        way = direction(args.dir, ["in", "out", "both"])
        return neighbours(graph, args.path, way, rel_filter(graph, args.rel))
    way = direction(args.dir, ["out", "both"])
    return shortest_path(graph, args.source, args.target, way, rel_filter(graph, args.rel))


def encode(envelope):
    return json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))


def run(argv):
    """The line to print and the exit code. Whatever goes wrong, the line is JSON."""
    try:
        return encode({"ok": True, "data": query(argv)}), 0
    except Failure as error:
        message = str(error)
    except RecursionError:
        message = "Export is damaged: nested too deeply"
    except Exception as error:
        message = f"Query failed: {type(error).__name__}"
    return encode({"ok": False, "error": message}), 1


def main():
    line, code = run(sys.argv[1:])
    # UTF-8 whatever the console is; a lone surrogate becomes its JSON escape.
    sys.stdout.buffer.write(line.encode("utf-8", "backslashreplace") + b"\n")
    return code


if __name__ == "__main__":
    sys.exit(main())
