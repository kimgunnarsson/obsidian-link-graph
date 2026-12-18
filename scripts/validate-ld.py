"""Loads the linked-data files with rdflib, and PyLD if present, and compares them."""
import json
import sys
import warnings
from pathlib import Path

try:
    import rdflib
    from rdflib.compare import isomorphic
except ImportError:
    print("Skipped the RDF checks: rdflib is not installed")
    sys.exit(0)
try:
    from pyld import jsonld
except ImportError:
    jsonld = None
    print("Skipped the PyLD check: PyLD is not installed")

# rdflib's own JSON-LD parser uses what it has deprecated.
warnings.filterwarnings("ignore", category=DeprecationWarning)
folder = Path(sys.argv[1])

# Counted by hand from the graphs in validate-formats.mjs.
# link-graph: the marker, 4 labels, 1 type, 2 values of `z`, 5 links.
# torture: the marker, 3 labels, 1 type, 7 property values, 5 links.
# mapped: as torture, but `body` and `related` to the same note are one link.
EXPECTED = {"link-graph": 13, "torture": 17, "mapped": 16, "pretty": 16}


def graph(data, format):
    return rdflib.Graph().parse(data=data, format=format)


for name, expected in EXPECTED.items():
    triples = graph((folder / f"{name}.nt").read_text(encoding="utf-8"), "nt")
    text = (folder / f"{name}.jsonld").read_text(encoding="utf-8")
    assert len(triples) == expected, f"{name}.nt: {len(triples)} triples, not {expected}"
    readers = {"rdflib": graph(text, "json-ld")}
    if jsonld is not None:
        quads = jsonld.to_rdf(json.loads(text), {"format": "application/n-quads"})
        readers["PyLD"] = graph(quads, "nt")
    for reader, found in readers.items():
        assert len(found) == expected, f"{name}.jsonld by {reader}: {len(found)} triples"
        assert isomorphic(triples, found), f"{name}: .nt and .jsonld differ ({reader})"
    print(f"{', '.join(readers)} load {name}.nt and .jsonld: {expected} triples, isomorphic")
