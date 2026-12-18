import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Graph, { MultiDirectedGraph } from 'graphology';
import { describe, expect, it } from 'vitest';
import { serialise, withoutBuiltAt } from '../src/serialise';
import { JSON_KIND } from '../src/formats';
import { fixtureGraph } from './fixtures/graph';

const header = { pluginVersion: '1.0.0', builtAt: '2026-01-01T00:00:00.000Z' };

describe('compact layout', () => {
	const graph = fixtureGraph();
	const text = serialise(graph, header);
	const lines = text.split('\n');
	const parsed = JSON.parse(text);

	it('holds what the pretty form holds, and loads with graphology', () => {
		expect(parsed).toEqual(JSON.parse(serialise(graph, header, true)));
		const loaded = Graph.from(parsed);
		expect([loaded.order, loaded.size]).toEqual([graph.order, graph.size]);
	});

	it('is the same byte for byte from the same graph', () => {
		expect(serialise(fixtureGraph(), header)).toBe(text);
		const later = serialise(fixtureGraph(), { ...header, builtAt: '2027-01-01T00:00:00.000Z' });
		expect(withoutBuiltAt(later)).toBe(withoutBuiltAt(text));
		expect(JSON_KIND.isOwn(text)).toBe(true);
	});

	it('puts the header in two lines, then each record on its own', () => {
		expect(lines[0]).toBe(`{"options":${JSON.stringify(parsed.options)},`);
		expect(lines[1]).toBe(`"attributes":${JSON.stringify(parsed.attributes)},`);
		const record = (item: object, i: number, all: object[]) =>
			JSON.stringify(item) + (i < all.length - 1 ? ',' : '');
		expect(lines.slice(2)).toEqual([
			'"nodes":[',
			...parsed.nodes.map(record),
			'],',
			'"edges":[',
			...parsed.edges.map(record),
			']}',
			'',
		]);
	});

	it('is still valid with nothing in it', () => {
		const empty = serialise(new MultiDirectedGraph(), header);
		expect(JSON.parse(empty)).toMatchObject({ nodes: [], edges: [] });
		expect(empty).toContain('"nodes":[\n],\n"edges":[\n]}\n');
	});

	it('keeps a record on one line whatever its text holds', () => {
		const odd = 'a\u0085b\u2028c\u2029d';
		const graph = new MultiDirectedGraph();
		graph.addNode(`${odd}.md`, { label: odd });
		const written = serialise(graph, header);
		expect(written).not.toMatch(/[\u0085\u2028\u2029]/);
		expect(written).toContain('a\\u0085b\\u2028c\\u2029d');
		expect(JSON.parse(written).nodes).toEqual([
			{ key: `${odd}.md`, attributes: { label: odd } },
		]);
	});
});

describe('a 0.0.1 export, all on one line', () => {
	const old = readFileSync(join(__dirname, 'skill/fixtures/export-0.0.1.json'), 'utf8');

	it('is still the plugin’s own, so it is rewritten and not left alone', () => {
		expect(old.trimEnd()).not.toContain('\n');
		expect(JSON_KIND.isOwn(old)).toBe(true);
	});
});
