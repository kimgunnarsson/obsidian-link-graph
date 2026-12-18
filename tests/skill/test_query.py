import json
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "skills" / "query" / "scripts" / "query.py"
# What the plugin writes for tests/fixtures/graph.ts; vitest holds it to that.
FIXTURE = ROOT / "tests" / "skill" / "fixtures" / "export.json"
C = 'dir/c, "d" & <e>.md'


class QueryTest(unittest.TestCase):
    def setUp(self):
        self.vault = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.vault)
        (self.vault / ".obsidian").mkdir()
        self.export = self.vault / "link-graph.json"
        shutil.copy(FIXTURE, self.export)

    def query(self, *args, cwd=None):
        done = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "--json", *args],
            cwd=cwd or self.vault,
            capture_output=True,
            encoding="utf-8",
        )
        result = json.loads(done.stdout)
        self.assertEqual(done.returncode, 0 if result["ok"] else 1, done.stderr)
        return result

    def data(self, *args, **kwargs):
        result = self.query(*args, **kwargs)
        self.assertTrue(result["ok"], result)
        return result["data"]

    def error(self, *args):
        result = self.query(*args)
        self.assertFalse(result["ok"], result)
        return result["error"]

    def test_schema(self):
        self.assertEqual(
            self.data("schema"),
            {
                "counts": {"nodes": 4, "edges": 5, "unresolved": 1},
                "nodeTypes": {"person": 1},
                "edgeRels": {"body": 4, "related": 1},
            },
        )

    def test_neighbours(self):
        found = self.data("neighbours", "A", "--dir", "in")
        self.assertEqual([n["key"] for n in found["nodes"]], [C])
        out = self.data("neighbours", "a.md", "--dir", "out", "--rel", "related")
        self.assertEqual([n["key"] for n in out["nodes"]], ["b.md"])
        self.assertEqual(out["edges"][0]["attributes"]["subpaths"], ["#^x", "#h1"])

    def test_path(self):
        found = self.data("path", C, "b")
        self.assertEqual([n["key"] for n in found["nodes"]], [C, "a.md", "b.md"])
        self.assertIsNone(self.data("path", "b", "a"))
        self.assertEqual(len(self.data("path", "b", "a", "--dir", "both")["edges"]), 1)

    def test_errors(self):
        self.assertEqual(self.error("neighbours", "Nope"), "Unknown note: Nope")
        self.assertEqual(
            self.error("neighbours", "a", "--rel", "x"),
            "Unknown rel: x. Known rels: body, related",
        )
        self.assertEqual(self.error("path", "a", "b", "--dir", "in"), "dir must be one of: out, both")
        self.assertIn("required", self.error("neighbours"))
        self.assertIn("unrecognized", self.error("schema", "--depth", "2"))

    def test_finds_the_export_from_the_settings(self):
        (self.vault / "out").mkdir()
        self.export.rename(self.vault / "out" / "g.json")
        settings = self.vault / ".obsidian" / "plugins" / "link-graph"
        settings.mkdir(parents=True)
        (settings / "data.json").write_text('{"outputPath": "out/g.json"}')
        (self.vault / "deep").mkdir()
        # From inside the vault, and from anywhere with --vault.
        self.assertEqual(self.data("check", cwd=self.vault / "deep")["file"], str(self.vault / "out" / "g.json"))
        self.data("--vault", str(self.vault), "schema", cwd=ROOT)
        self.data("schema", "--file", str(self.vault / "out" / "g.json"), cwd=ROOT)

    def test_does_not_follow_a_settings_path_out_of_the_vault(self):
        settings = self.vault / ".obsidian" / "plugins" / "link-graph"
        settings.mkdir(parents=True)
        (settings / "data.json").write_text('{"outputPath": "../elsewhere.json"}')
        self.assertEqual(self.data("check")["file"], str(self.export))

    def enable(self, *ids):
        (self.vault / ".obsidian" / "community-plugins.json").write_text(json.dumps(ids))

    def test_check_says_when_the_graph_last_changed(self):
        self.enable("other", "link-graph")
        # A note newer than the export says nothing about the graph.
        (self.vault / "fresh.md").write_text("x")
        data = self.data("check")
        self.assertEqual(data["builtAt"], "2026-01-01T00:00:00.000Z")
        self.assertEqual(data["builtAtMeans"], "graph last changed")
        self.assertEqual(data["counts"]["nodes"], 4)
        self.assertEqual(
            (data["pluginEnabled"], data["matchesSettings"], data["warnings"]), (True, True, [])
        )
        self.assertIn("Write on this device", data["note"])

    def test_check_warns_when_the_plugin_is_not_enabled(self):
        for listed in (None, ["other"]):
            if listed is not None:
                self.enable(*listed)
            data = self.data("check")
            self.assertFalse(data["pluginEnabled"])
            self.assertIn("will not update", data["warnings"][0])
        (self.vault / ".obsidian" / "community-plugins.json").write_text("{")
        self.assertIsNone(self.data("check")["pluginEnabled"])

    def test_check_warns_about_a_file_the_settings_do_not_write(self):
        self.enable("link-graph")
        other = self.vault / "copy.json"
        shutil.copy(self.export, other)
        data = self.data("check", "--file", str(other))
        self.assertFalse(data["matchesSettings"])
        self.assertIn(str(self.export), data["warnings"][0])

    def test_refuses_what_it_does_not_know(self):
        data = json.loads(self.export.read_text(encoding="utf-8"))
        for version in (2, "1", True, None):
            data["attributes"]["formatVersion"] = version
            self.export.write_text(json.dumps(data))
            self.assertIn("Unknown formatVersion", self.error("schema"))
        data["attributes"]["generator"] = "other"
        self.export.write_text(json.dumps(data))
        self.assertIn("Not a Link Graph file", self.error("schema"))
        self.export.write_text("{")
        self.assertIn("not valid JSON", self.error("schema"))
        self.export.unlink()
        self.assertIn("No export at", self.error("schema"))

    def damage(self, change):
        data = json.loads(FIXTURE.read_text(encoding="utf-8"))
        change(data)
        self.export.write_text(json.dumps(data), encoding="utf-8")

    def assert_damaged(self, what):
        for args in (["schema"], ["check"], ["neighbours", "a"], ["path", "a", "b"]):
            done = subprocess.run(
                [sys.executable, "-B", str(SCRIPT), "--json", *args],
                cwd=self.vault,
                capture_output=True,
                encoding="utf-8",
            )
            self.assertEqual((done.returncode, done.stderr), (1, ""), args)
            result = json.loads(done.stdout)
            self.assertFalse(result["ok"])
            self.assertIn(f"Export is damaged: {what}", result["error"])

    def test_a_damaged_export_gives_an_error_and_no_traceback(self):
        cases = [
            ("an entry in nodes has no attributes", lambda d: d["nodes"][0].update(attributes=None)),
            ("an edge has no rel", lambda d: d["edges"][0]["attributes"].pop("rel")),
            ("an edge leads to a node", lambda d: d["edges"][0].update(target="nowhere")),
            ("nodes is not a list", lambda d: d.update(nodes={})),
            ("edges is not a list", lambda d: d.pop("edges")),
            ("an entry in nodes is not an object", lambda d: d["nodes"].append(1)),
            ("an entry in nodes has no key", lambda d: d["nodes"][0].update(key=7)),
            ("an entry in edges has no source", lambda d: d["edges"][0].pop("source")),
            ("a node type is not text", lambda d: d["nodes"][0]["attributes"].update(type=[1])),
        ]
        for what, change in cases:
            with self.subTest(what):
                self.damage(change)
                self.assert_damaged(what)

    def test_deep_nesting_and_bad_encodings(self):
        for what, content in (
            # Which limit is met first differs between Python versions.
            ("", b"[" * 100_000),
            ("not UTF-8 text", b'{"attributes": "\xff\xfe"}'),
            ("not valid JSON", b"{"),
        ):
            with self.subTest(what):
                self.export.write_bytes(content)
                self.assert_damaged(what)

    def test_check_with_an_unreadable_plugin_list(self):
        listed = self.vault / ".obsidian" / "community-plugins.json"
        for content in ('{"link-graph": true}', "{", "[" * 100_000):
            listed.write_text(content)
            data = self.data("check")
            self.assertIsNone(data["pluginEnabled"])
            self.assertIn("Could not tell", data["warnings"][0])

    def test_check_finds_the_vault_from_the_file(self):
        self.enable("link-graph")
        data = self.data("check", "--file", str(self.export), cwd=ROOT)
        self.assertEqual((data["vault"], data["pluginEnabled"]), (str(self.vault), True))
        outside = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, outside)
        shutil.copy(FIXTURE, outside / "g.json")
        data = self.data("check", "--file", str(outside / "g.json"), cwd=ROOT)
        self.assertEqual((data["vault"], data["pluginEnabled"], data["matchesSettings"]), (None, None, None))
        self.assertIn("No vault found", data["warnings"][0])

    def test_another_config_folder(self):
        config = self.vault / ".mobile"
        (self.vault / ".obsidian").rename(config)
        (config / "community-plugins.json").write_text('["link-graph"]')
        settings = config / "plugins" / "link-graph"
        settings.mkdir(parents=True)
        (settings / "data.json").write_text('{"outputPath": "g.json"}')
        self.export.rename(self.vault / "g.json")
        data = self.data("check", "--config-dir", ".mobile")
        self.assertEqual(
            (data["file"], data["pluginEnabled"], data["matchesSettings"]),
            (str(self.vault / "g.json"), True, True),
        )


    def test_an_old_python_is_told_what_is_needed(self):
        code = (
            "import runpy, sys; sys.version_info = (3, 9, 6, 'final', 0); "
            "runpy.run_path(sys.argv[1], run_name='__main__')"
        )
        done = subprocess.run(
            [sys.executable, "-B", "-c", code, str(SCRIPT)], capture_output=True, encoding="utf-8"
        )
        self.assertEqual((done.returncode, done.stderr), (1, ""))
        message = (
            "link-graph query needs Python 3.11 or later; found 3.9. "
            "Install a newer Python (for example with Homebrew or uv)."
        )
        self.assertEqual(done.stdout, f"error: {message}\n")
        done = subprocess.run(
            [sys.executable, "-B", "-c", code, str(SCRIPT), "--json"],
            capture_output=True,
            encoding="utf-8",
        )
        self.assertEqual(json.loads(done.stdout), {"ok": False, "error": message})

    def test_a_single_line_export_from_0_0_1_still_loads(self):
        old = FIXTURE.with_name("export-0.0.1.json")
        self.assertEqual(old.read_text(encoding="utf-8").count("\n"), 1)
        shutil.copy(old, self.export)
        self.assertEqual(self.data("schema")["counts"]["edges"], 5)


def note(key, label=None, **attributes):
    name = key[key.rfind("/") + 1 :].removesuffix(".md")
    return {"key": key, "attributes": {"label": label or name, "unresolved": False, **attributes}}


def made_export():
    """Hub -> A -> B -> C -> D, A and B both -> a missing note, an orphan and a picture."""
    nodes = [
        note("Hub.md", "The hub", type="hub"),
        note("p/A.md", "Ada", type="person", props={"team": ["Red", "Blue"], "age": 36}),
        note("p/B.md", type="person"),
        note("C.md", "two\nlines"),
        note("D.md"),
        note("Alone.md"),
        note("pic.png", attachment=True),
        {"key": "unresolved:ghost", "attributes": {"label": "Ghost", "unresolved": True}},
    ]
    links = [
        ("Hub.md", "p/A.md", "body", 3),
        ("Hub.md", "p/A.md", "owner", 1),
        ("p/A.md", "p/B.md", "body", 1),
        ("p/B.md", "C.md", "body", 1),
        ("C.md", "D.md", "body", 1),
        ("p/A.md", "unresolved:ghost", "body", 1),
        ("p/B.md", "unresolved:ghost", "body", 1),
        ("p/B.md", "Hub.md", "up", 1),
        ("Alone.md", "Alone.md", "body", 1),
    ]
    edges = [
        {"key": f"e{i}", "source": a, "target": b, "attributes": {"rel": rel, "count": times}}
        for i, (a, b, rel, times) in enumerate(links)
    ]
    header = json.loads(FIXTURE.read_text(encoding="utf-8"))["attributes"]
    return {"attributes": header, "nodes": nodes, "edges": edges}


class Vault(unittest.TestCase):
    def setUp(self):
        self.vault = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.vault)
        (self.vault / ".obsidian").mkdir()
        (self.vault / ".obsidian" / "community-plugins.json").write_text('["link-graph"]')
        self.export = self.vault / "link-graph.json"
        self.export.write_text(json.dumps(made_export()), encoding="utf-8")

    def run_script(self, *args, program=(sys.executable, "-B", str(SCRIPT)), env=None):
        return subprocess.run(
            [*program, *args], cwd=self.vault, capture_output=True, encoding="utf-8", env=env
        )

    def text(self, *args, code=0):
        done = self.run_script(*args)
        self.assertEqual((done.returncode, done.stderr), (code, ""), done.stdout)
        return done.stdout.splitlines()

    def data(self, *args):
        result = json.loads(self.run_script(*args, "--json").stdout)
        self.assertTrue(result["ok"], result)
        return result["data"]

    def settings(self, config=".obsidian", **given):
        folder = self.vault / config / "plugins" / "link-graph"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "data.json").write_text(json.dumps(given))


class TextTest(Vault):
    def test_neighbours(self):
        head, *lines, meta = self.text("neighbours", "Hub")
        self.assertEqual(head, "Hub.md  (The hub, hub)  out 2, in 1")
        self.assertEqual(
            lines,
            [
                "out body x3  p/A.md  (Ada, person)",
                "out owner  p/A.md  (Ada, person)",
                "in up  p/B.md  (B, person)",
            ],
        )
        self.assertEqual(
            meta,
            f"[{self.export}; built 2026-01-01T00:00:00.000Z; written by link-graph 1.0.0]",
        )
        self.assertIn("out body  unresolved:ghost  (Ghost, missing)", self.text("neighbours", "A"))
        self.assertIn("self body  Alone.md  (Alone)", self.text("neighbours", "Alone"))

    def test_limit_keeps_the_totals(self):
        lines = self.text("neighbours", "Hub", "--limit", "1")
        self.assertEqual(lines[0], "Hub.md  (The hub, hub)  out 2, in 1")
        self.assertEqual(lines[2], "… and 2 more (use --limit)")
        self.assertEqual(len(self.data("neighbours", "Hub", "--limit", "1")["edges"]), 3)
        for bad in ("0", "-1", "x", "²"):
            self.assertEqual(
                self.text("hubs", f"--limit={bad}", code=1), ["error: limit must be a number from 1"]
            )

    def test_depth(self):
        lines = self.text("neighbours", "Hub", "--depth", "3", "--dir", "out")
        self.assertEqual(
            lines[:-1],
            [
                "Hub.md  (The hub, hub)  4 notes within 3",
                "distance 1: 1 note",
                "  out body x3, out owner  p/A.md  (Ada, person)",
                "distance 2: 2 notes",
                "  out body  p/B.md  (B, person)  via p/A.md",
                "  out body  unresolved:ghost  (Ghost, missing)  via p/A.md",
                "distance 3: 1 note",
                "  out body  C.md  (two\\nlines)  via p/B.md",
            ],
        )
        levels = self.data("neighbours", "Hub", "--depth", "2")["levels"]
        self.assertEqual(
            [[n["key"] for n in level["nodes"]] for level in levels],
            [["p/A.md", "p/B.md"], ["C.md", "unresolved:ghost"]],
        )
        limited = self.text("neighbours", "Hub", "--depth", "3", "--limit", "2")
        self.assertIn("… and 3 more (use --limit)", limited)
        self.assertEqual(
            self.text("neighbours", "Hub", "--depth", "4", code=1),
            ["error: depth must be a number from 1 to 3"],
        )

    def test_a_missing_note_is_not_gone_through(self):
        levels = self.data("neighbours", "unresolved:ghost", "--depth", "2", "--rel", "body")
        self.assertEqual([n["key"] for n in levels["levels"][0]["nodes"]], ["p/A.md", "p/B.md"])

    def test_path(self):
        self.assertEqual(
            self.text("path", "A", "Hub", "--dir", "both")[:3],
            ["path: 1 link", "p/A.md  (Ada, person)", "<- body x3  Hub.md  (The hub, hub)"],
        )
        self.assertEqual(self.text("path", "D", "Hub")[0], "no path")

    def test_find(self):
        self.assertEqual(
            self.text("find", "ADA")[:2], ['1 matching "ADA"', "out 2, in 2  p/A.md  (Ada, person)"]
        )
        keys = lambda *args: [n["key"] for n in self.data("find", *args)]
        self.assertEqual(keys("p/"), ["p/A.md", "p/B.md"])
        self.assertEqual(keys("", "--type", "Person"), ["p/A.md", "p/B.md"])
        self.assertEqual(keys("", "--prop", "team=blue"), ["p/A.md"])
        self.assertEqual(keys("", "--prop", "age=36"), ["p/A.md"])
        self.assertEqual(keys("b", "--prop", "team=blue"), [])
        # An exact name comes before a name that merely contains it.
        self.assertEqual(keys("a")[0], "p/A.md")
        self.assertEqual(self.data("find", "Ada", "--rel", "owner")[0]["in"], 1)
        self.assertIn("name=value", self.text("find", "a", "--prop", "team", code=1)[0])

    def test_hubs_orphans_unresolved_and_common(self):
        self.assertEqual(
            self.text("hubs", "--limit", "2")[:3],
            ["6 linked notes", "out 2, in 2  p/A.md  (Ada, person)", "out 3, in 1  p/B.md  (B, person)"],
        )
        self.assertEqual([n["key"] for n in self.data("orphans")], ["Alone.md"])
        self.assertEqual(len(self.data("orphans", "--rel", "owner")), 4)
        self.assertEqual(
            self.text("unresolved")[:2],
            ["1 missing note", "unresolved:ghost  (Ghost, missing)  <- p/A.md, p/B.md"],
        )
        self.assertEqual(self.data("unresolved", "--rel", "up"), [])
        self.assertEqual(
            self.text("common", "A", "B")[:5],
            [
                "a = p/A.md  (Ada, person)",
                "b = p/B.md  (B, person)",
                "2 shared neighbours",
                "Hub.md  (The hub, hub)  a: in body x3, in owner  b: out up",
                "unresolved:ghost  (Ghost, missing)  a: out body  b: out body",
            ],
        )
        self.assertEqual(self.data("common", "A", "B", "--dir", "out")["nodes"][0]["key"], "unresolved:ghost")
        for command in (["hubs"], ["orphans"], ["unresolved"], ["common", "A", "B"], ["find", "a"]):
            self.assertIn("Unknown rel", self.text(*command, "--rel", "nope", code=1)[0])

    def test_schema_check_and_errors(self):
        self.assertEqual(self.text("schema")[0], "nodes 8, edges 9, unresolved 1")
        self.assertIn("pluginEnabled: true", self.text("check"))
        self.assertEqual(self.text("neighbours", "No\nsuch", code=1), ["error: Unknown note: No\\nsuch"])

    def rewrite(self, change):
        data = made_export()
        change(data)
        self.export.write_text(json.dumps(data), encoding="utf-8")

    def test_no_text_can_break_out_of_its_line(self):
        odd = "a\r\x0b\x1b[2J\x7f\x85\u2028\u2029\u202eb"
        self.rewrite(lambda d: d["nodes"][1]["attributes"].update(label=odd, type=odd))
        for args in (["neighbours", "Hub"], ["find", "p/"], ["hubs"], ["neighbours", "Hub", "--depth", "2"]):
            done = self.run_script(*args)
            shown = done.stdout.replace("\n", "")
            self.assertFalse(
                [c for c in shown if unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp")], args
            )
            self.assertIn("\\u001b", shown)
            self.assertIn("\\u2028", shown)

    def test_a_count_that_is_not_a_number_is_damage(self):
        for bad in ("2\n[forged]", 0, -1, 1.5, True, None):
            self.rewrite(lambda d: d["edges"][0]["attributes"].update(count=bad))
            self.assertEqual(
                self.text("neighbours", "Hub", code=1),
                ["error: Export is damaged: an edge count is not a positive whole number"],
            )

    def test_links_to_itself_make_an_orphan_and_not_a_hub(self):
        self.assertNotIn("Alone.md", [n["key"] for n in self.data("hubs")])
        self.assertIn("Alone.md", [n["key"] for n in self.data("orphans")])
        found = self.data("find", "Alone")[0]
        self.assertEqual((found["out"], found["in"]), (0, 0))

    def test_looks_for_another_config_folder_in_the_vault_only(self):
        (self.vault / ".obsidian" / "community-plugins.json").unlink()
        (self.vault / ".obsidian").rmdir()
        self.settings(".mobile", outputPath="g.json")
        self.export.rename(self.vault / "g.json")
        (self.vault / "deep").mkdir()
        done = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "schema"],
            cwd=self.vault / "deep",
            capture_output=True,
            encoding="utf-8",
        )
        self.assertIn(f"No export at {self.vault / 'deep' / 'link-graph.json'}", done.stdout)

    def test_meta_warns_only_when_there_is_something_to_say(self):
        self.assertNotIn("warnings", json.loads(self.run_script("hubs", "--json").stdout)["meta"])
        (self.vault / ".obsidian" / "community-plugins.json").write_text("[]")
        self.assertIn("not enabled", self.text("hubs")[-1])

    def test_json_turned_off(self):
        self.settings(formatJson=False, formatCsv=True)
        self.assertIn("turned off", self.text("hubs")[-1])
        self.export.unlink()
        self.assertEqual(
            self.text("schema", code=1),
            [
                "error: JSON output is turned off in Link Graph's settings; turn it on, "
                "or use the live commands while Obsidian is running"
            ],
        )
        self.settings(formatJson=False, formatNtriples=True)
        self.assertIn("turned off", self.text("schema", code=1)[0])
        # With no other format on, the plugin writes JSON whatever the flag says.
        self.settings(formatJson=False)
        self.assertIn("No export at", self.text("schema", code=1)[0])

    def test_finds_the_config_folder(self):
        (self.vault / ".obsidian" / "community-plugins.json").unlink()
        (self.vault / ".obsidian").rmdir()
        self.settings(".mobile", outputPath="g.json")
        (self.vault / ".mobile" / "community-plugins.json").write_text('["link-graph"]')
        self.export.rename(self.vault / "g.json")
        data = self.data("check")
        self.assertEqual(
            (data["file"], data["pluginEnabled"], data["warnings"]),
            (str(self.vault / "g.json"), True, []),
        )
        # Two candidates: no guessing.
        self.settings(".other", outputPath="h.json")
        self.assertIn("No export at", self.text("schema", code=1)[0])


@unittest.skipIf(sys.platform == "win32", "a POSIX shell script")
class LauncherTest(Vault):
    LG = str(SCRIPT.with_name("lg"))

    def stub(self, name, body):
        path = self.bin / name
        path.write_text(f"#!/bin/sh\n{body}\n")
        path.chmod(0o755)

    def setUp(self):
        super().setUp()
        self.bin = self.vault / "bin"
        self.bin.mkdir()
        for tool in ("sh", "dirname"):
            (self.bin / tool).symlink_to(shutil.which(tool))

    def launch(self, *args):
        return self.run_script(*args, program=(self.LG,), env={"PATH": str(self.bin)})

    def test_runs_the_script_with_every_argument(self):
        self.stub("python3", f'exec "{sys.executable}" -B "$@"')
        done = self.launch("neighbours", "The hub's", "--json")
        self.assertEqual(json.loads(done.stdout)["error"], "Unknown note: The hub's")
        self.assertEqual(done.returncode, 1)

    def test_prefers_a_versioned_python_and_passes_over_an_old_one(self):
        self.stub("python3.13", "exit 1")
        self.stub("python3.11", '[ "$1" = -c ] && exit 0; echo 3.11 "$2"')
        self.stub("python3", "echo plain")
        self.assertEqual(self.launch("schema").stdout, "3.11 schema\n")

    def test_falls_back_to_uv(self):
        self.stub("python3", "exit 1")
        self.stub("uv", 'echo "$@"')
        done = self.launch("schema")
        self.assertIn("run --no-project --no-python-downloads --python >=3.11", done.stdout)
        self.assertTrue(done.stdout.endswith("query.py schema\n"), done.stdout)

    def test_says_when_there_is_no_python(self):
        self.stub("python3", "exit 1")
        for uv in (None, 'echo "uv says no" >&2; echo noise; exit 2'):
            if uv:
                self.stub("uv", uv)
            done = self.launch("schema")
            self.assertEqual((done.returncode, done.stderr), (1, ""))
            self.assertRegex(done.stdout, r"\Aerror: .*Python 3\.11.*\n\Z")
            done = self.launch("schema", "--json")
            self.assertIn("Python 3.11", json.loads(done.stdout)["error"])
            self.assertIn("error: ", self.launch("find", "--", "--json").stdout)

    def test_finds_a_newer_python_than_python3(self):
        self.stub("python3.14", '[ "$1" = -c ] && exit 0; echo 3.14')
        self.stub("python3", "exit 1")
        self.assertEqual(self.launch("schema").stdout, "3.14\n")

    def test_runs_from_a_folder_with_a_space(self):
        folder = self.vault / "with a space"
        folder.mkdir()
        for name in ("lg", "query.py"):
            shutil.copy(SCRIPT.with_name(name), folder / name)
        self.stub("python3", f'exec "{sys.executable}" -B "$@"')
        done = self.run_script("schema", program=(str(folder / "lg"),), env={"PATH": str(self.bin)})
        self.assertEqual((done.returncode, done.stderr), (0, ""), done.stdout)
        self.assertTrue(done.stdout.startswith("nodes 8, "), done.stdout)


if __name__ == "__main__":
    unittest.main()
