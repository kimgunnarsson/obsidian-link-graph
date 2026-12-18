import json
import shutil
import subprocess
import sys
import tempfile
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
            [sys.executable, "-B", str(SCRIPT), *args],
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
                [sys.executable, "-B", str(SCRIPT), *args],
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
        self.assertEqual(
            json.loads(done.stdout),
            {
                "ok": False,
                "error": "link-graph query needs Python 3.11 or later; found 3.9. "
                "Install a newer Python (for example with Homebrew or uv).",
            },
        )


if __name__ == "__main__":
    unittest.main()
