import type { Vault } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { csvField, edgesCsv, nodesCsv } from '../src/csv';
import { xmlAttribute, xmlText } from '../src/export-common';
import { allOutputPaths, outputFiles } from '../src/formats';
import { gexf } from '../src/gexf';
import { graphml } from '../src/graphml';
import { coerceSettings, DEFAULT_SETTINGS, Settings } from '../src/options';
import { ExportWriter } from '../src/writer';
import { fixtureGraph } from './fixtures/graph';

const graph = fixtureGraph();
const header = { pluginVersion: '1.0.0', builtAt: '2026-01-01' };
const all: Settings = {
	...DEFAULT_SETTINGS,
	formatCsv: true,
	formatGraphml: true,
	formatGexf: true,
	formatNtriples: true,
	formatJsonld: true,
};
const files = (settings = all) => outputFiles(settings, graph, header);

describe('file names', () => {
	it('come from the output path', () => {
		expect(allOutputPaths('x/My.Graph.JSON')).toEqual([
			'x/My.Graph.JSON',
			'x/My.Graph.nodes.csv',
			'x/My.Graph.edges.csv',
			'x/My.Graph.graphml',
			'x/My.Graph.gexf',
			'x/My.Graph.nt',
			'x/My.Graph.jsonld',
		]);
		expect(files().map((f) => f.path)).toEqual(allOutputPaths('link-graph.json'));
	});

	it('follow the toggles, never leaving nothing', () => {
		const only = (patch: Partial<Settings>) =>
			files({ ...DEFAULT_SETTINGS, ...patch }).map((f) => f.path);
		expect(only({})).toEqual(['link-graph.json']);
		expect(only({ formatJson: false, formatGexf: true })).toEqual(['link-graph.gexf']);
		expect(only({ formatJson: false })).toEqual(['link-graph.json']);
		expect(only({ formatJson: false, formatNtriples: true })).toEqual(['link-graph.nt']);
		expect(only({ formatJson: false, formatJsonld: true })).toEqual(['link-graph.jsonld']);
		expect(coerceSettings({ formatJson: false }, (p) => p).formatJson).toBe(true);
	});
});

describe('content', () => {
	it('is the same for the same input, with no timestamp', () => {
		const again = outputFiles(all, fixtureGraph(), { ...header, builtAt: '2030-01-01' });
		files().forEach((file, i) => {
			expect(file.kind.comparable(again[i]!.content())).toBe(
				file.kind.comparable(file.content()),
			);
		});
		expect([nodesCsv, edgesCsv, graphml, gexf].map((f) => f(graph)).join()).not.toContain('2026');
	});

	it('quotes CSV per RFC 4180', () => {
		expect(
			[undefined, '', 'a', 'a,b', 'say "x"', 'a\nb', 'a\rb', ' a', 'a ', '\u00e9<&', false, 2].map(
				csvField,
			),
		).toEqual([
			'', '""', 'a', '"a,b"', '"say ""x"""', '"a\nb"', '"a\rb"', '" a"', '"a "', '\u00e9<&',
			'false', '2',
		]);
		const nodes = nodesCsv(graph);
		expect(nodes.startsWith('id,label,type,unresolved,props\n')).toBe(true);
		expect(nodes).toContain('"{""b"":{""a"":true,""y"":2},""z"":[1,""x""]}"');
		expect(nodes).toContain('unresolved:missing & <co>,Missing & <co>,,true,\n');
		expect(nodes).not.toMatch(/\r|^\uFEFF/);
	});

	it('escapes XML', () => {
		const nasty = 'a&<>"\t\n\r\u0000\u000b\ud800b\uffff';
		expect(xmlText(nasty)).toBe('a&amp;&lt;&gt;&quot;\t\n&#13;\ufffdb');
		expect(xmlAttribute(nasty)).toBe('a&amp;&lt;&gt;&quot;&#9;&#10;&#13;\ufffdb');
		expect(xmlText('\ud83d\ude00')).toBe('\ud83d\ude00');
	});

	it('keeps parallel edges, self-loops and sorted subpaths', () => {
		const edges = edgesCsv(graph);
		expect(edges).toContain('a.md,a.md,body,1,\n');
		expect(edges).toContain('a.md,b.md,body,1,\n');
		expect(edges).toContain('a.md,b.md,related,2,"[""#^x"",""#h1""]"\n');
		expect(graphml(graph).match(/<edge /g)).toHaveLength(graph.size);
		expect(gexf(graph)).toContain('kind="related" weight="2"');
		expect(graphml(graph)).toContain('<data key="unresolved">false</data>');
	});
});

describe('foreign files', () => {
	const vaultWith = (path: string, data: string) => {
		const file = { path, stat: { mtime: 1, size: data.length }, data };
		const vault = {
			getFileByPath: (p: string) => (p === path ? file : null),
			getFolderByPath: () => ({}),
			create: async (p: string, d: string) => ({ path: p, stat: { mtime: 1, size: d.length } }),
			read: async () => file.data,
			process: async (_: unknown, fn: (d: string) => string) => {
				file.data = fn(file.data);
			},
		};
		return { writer: new ExportWriter(vault as unknown as Vault), file };
	};

	const foreign: Record<string, string> = {
		json: '{"nodes":[]}',
		'nodes.csv': 'id,label\n1,x\n',
		'edges.csv': 'source,target,rel,count,subpaths,extra\n',
		graphml: '<?xml version="1.0"?>\n<graphml></graphml>',
		gexf: '<?xml version="1.0"?>\n<gexf><meta><creator>Gephi</creator></meta></gexf>',
		nt: '<https://a/> <https://b/> "c" .\n',
		jsonld: '{"@graph":[{"@id":"","http://www.w3.org/2000/01/rdf-schema#comment":"mine"}]}',
	};

	it.each(Object.entries(foreign))('leaves a foreign %s alone', async (suffix, data) => {
		const target = files().find((f) => f.path === `link-graph.${suffix}`)!;
		const { writer, file } = vaultWith(target.path, data);
		await expect(writer.writeAll(files())).rejects.toThrow(`${target.path} was not written`);
		expect(file.data).toBe(data);
	});

	it.each(Object.keys(foreign))('replaces its own or a blank %s', async (suffix) => {
		const target = files().find((f) => f.path === `link-graph.${suffix}`)!;
		for (const old of [' \n', target.content()]) {
			const { writer } = vaultWith(target.path, old);
			await expect(writer.write(target.path, target.content(), target.kind)).resolves.toBe(
				old.trim() ? 'unchanged' : 'written',
			);
		}
	});
});
