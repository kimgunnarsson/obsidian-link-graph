"""Loads every format with networkx and compares it with the JSON export."""
import csv
import json
import sys
from pathlib import Path

import networkx as nx

base = Path(sys.argv[1]) / "link-graph"
source = json.loads(Path(f"{base}.json").read_text(encoding="utf-8"))


def node_values(attributes):
    values = {"label": attributes["label"], "unresolved": attributes["unresolved"]}
    if "type" in attributes:
        values["type"] = attributes["type"]
    if "props" in attributes:
        values["props"] = attributes["props"]
    return values


nodes = {n["key"]: node_values(n["attributes"]) for n in source["nodes"]}
edges = sorted(
    (e["source"], e["target"], e["attributes"]["rel"], e["attributes"]["count"],
     json.dumps(e["attributes"].get("subpaths")))
    for e in source["edges"]
)


def decode(value):
    return None if value in (None, "") else json.loads(value)


def check(name, graph):
    assert isinstance(graph, nx.MultiDiGraph), f"{name}: {type(graph)}"
    found = {}
    for key, data in graph.nodes(data=True):
        values = {"label": data["label"], "unresolved": data["unresolved"]}
        if data.get("type"):
            values["type"] = data["type"]
        if data.get("props"):
            values["props"] = json.loads(data["props"])
        found[key] = values
    assert found == nodes, f"{name} nodes: {found} != {nodes}"
    links = sorted(
        (a, b, d["rel"], d["count"], json.dumps(decode(d.get("subpaths"))))
        for a, b, d in graph.edges(data=True)
    )
    assert links == edges, f"{name} edges: {links} != {edges}"
    print(f"networkx {nx.__version__} loads {name}: {len(found)} nodes, {len(links)} edges")


check("GraphML", nx.read_graphml(f"{base}.graphml", force_multigraph=True))
check("GEXF", nx.read_gexf(f"{base}.gexf"))

table = nx.MultiDiGraph()
with open(f"{base}.nodes.csv", encoding="utf-8", newline="") as f:
    for row in csv.DictReader(f):
        table.add_node(row.pop("id"), **{**row, "unresolved": row["unresolved"] == "true"})
with open(f"{base}.edges.csv", encoding="utf-8", newline="") as f:
    for row in csv.DictReader(f):
        table.add_edge(row.pop("source"), row.pop("target"), **{**row, "count": int(row["count"])})
check("CSV", table)

graph = nx.MultiDiGraph()
for n in source["nodes"]:
    a = dict(n["attributes"])
    if "props" in a:
        a["props"] = json.dumps(a["props"])
    graph.add_node(n["key"], **a)
for e in source["edges"]:
    a = dict(e["attributes"])
    if "subpaths" in a:
        a["subpaths"] = json.dumps(a["subpaths"])
    graph.add_edge(e["source"], e["target"], key=e["key"], **a)
check("JSON", graph)
