import { shortestPath } from '../src/query';
import { MultiDirectedGraph } from 'graphology';
import type { CliData } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { build, NoteCache } from '../src/build';
import { cliCommands, registerCommands } from '../src/cli';
import { GraphCache } from '../src/graph-cache';
import { DEFAULT_SETTINGS } from '../src/options';
import { exportJson, fakeSource, link, prop } from './fake';

const notes: Record<string, NoteCache | null> = {
	'A.md': {
		frontmatterLinks: [prop('up', 'b'), prop('peer', 'b')],
		links: [link('b'), link('#self'), link('Ghost'), link('private/s')],
	},
	'b.md': { links: [link('dir/c')] },
	'dir/c.md': { links: [link('a')] },
	'lonely.md': {},
	'private/s.md': { links: [link('lonely')] },
};
const options = { ...DEFAULT_SETTINGS, exclude: ['private'] };
const graph = build(fakeSource(notes), options);
const commands = cliCommands(() => graph);

interface Result {
	ok: boolean;
	error?: string;
	data: any;
}
const run = (name: string, params: CliData = {}) =>
	JSON.parse(commands.find((c) => c.command === `link-graph:${name}`)!.run(params)) as Result;
const keys = (items: { key: string }[]) => items.map((i) => i.key);
const rels = (items: { source: string; target: string; attributes: { rel: string } }[]) =>
	items.map((e) => `${e.source}>${e.target}:${e.attributes.rel}`).sort();

describe('schema', () => {
	it('matches the export header', () => {
		const header = JSON.parse(exportJson(fakeSource(notes), options)).attributes;
		const { counts, nodeTypes, edgeRels } = header;
		expect(run('schema')).toEqual({ ok: true, data: { counts, nodeTypes, edgeRels } });
	});
});

describe('neighbours', () => {
	it('returns both directions, every rel and unresolved nodes, never excluded notes', () => {
		const { data } = run('neighbours', { path: 'a' });
		expect(data.node.key).toBe('A.md');
		expect(keys(data.nodes)).toEqual(['b.md', 'dir/c.md', 'unresolved:ghost']);
		expect(rels(data.edges)).toEqual([
			'A.md>A.md:body',
			'A.md>b.md:body',
			'A.md>b.md:peer',
			'A.md>b.md:up',
			'A.md>unresolved:ghost:body',
			'dir/c.md>A.md:body',
		]);
		expect(JSON.stringify(data)).not.toContain('private');
	});

	it('filters by direction and rel', () => {
		expect(keys(run('neighbours', { path: 'A.md', dir: 'in' }).data.nodes)).toEqual(['dir/c.md']);
		expect(rels(run('neighbours', { path: 'a', dir: 'out', rel: 'up, peer' }).data.edges)).toEqual([
			'A.md>b.md:peer',
			'A.md>b.md:up',
		]);
		expect(run('neighbours', { path: 'a', dir: 'in', rel: 'up' }).data.edges).toEqual([]);
	});

	it('lists a self-link once, without making the note its own neighbour', () => {
		const { data } = run('neighbours', { path: 'a', rel: 'body' });
		expect(data.edges.filter((e: any) => e.source === e.target)).toHaveLength(1);
		expect(keys(data.nodes)).not.toContain('A.md');
	});

	it('accepts an unresolved node key and any letter case', () => {
		expect(keys(run('neighbours', { path: 'unresolved:ghost' }).data.nodes)).toEqual(['A.md']);
		expect(run('neighbours', { path: 'DIR/C.MD' }).data.node.key).toBe('dir/c.md');
	});
});

describe('path', () => {
	it('returns the nodes and edges in order', () => {
		const { data } = run('path', { from: 'a', to: 'dir/c' });
		expect(keys(data.nodes)).toEqual(['A.md', 'b.md', 'dir/c.md']);
		expect(data.edges.map((e: any) => [e.source, e.target])).toEqual([
			['A.md', 'b.md'],
			['b.md', 'dir/c.md'],
		]);
	});

	it('follows links backwards only with dir=both', () => {
		expect(keys(run('path', { from: 'b', to: 'a' }).data.nodes)).toHaveLength(3);
		const both = run('path', { from: 'b', to: 'a', dir: 'both' }).data;
		expect(keys(both.nodes)).toEqual(['b.md', 'A.md']);
	});

	it('respects the rel filter', () => {
		expect(run('path', { from: 'a', to: 'dir/c', rel: 'up' }).data).toBeNull();
		const { data } = run('path', { from: 'a', to: 'b', rel: 'up' });
		expect(data.edges[0].attributes.rel).toBe('up');
	});

	it('gives null when there is no route, and one node for a note to itself', () => {
		expect(run('path', { from: 'a', to: 'lonely' })).toEqual({ ok: true, data: null });
		const { data } = run('path', { from: 'a', to: 'a' });
		expect([keys(data.nodes), data.edges]).toEqual([['A.md'], []]);
	});
});

describe('errors', () => {
	it.each<[string, CliData, string]>([
		['neighbours', {}, 'path needs a value'],
		['neighbours', { path: '' }, 'path needs a value'],
		['neighbours', { path: 'nope' }, 'Unknown note: nope'],
		['neighbours', { path: 'private/s' }, 'Unknown note: private/s'],
		['neighbours', { path: 'a', dir: 'up' }, 'dir must be one of: in, out, both'],
		['neighbours', { path: 'a', rel: 'true' }, 'rel needs a value'],
		['neighbours', { path: 'a', rel: ',' }, 'rel needs a value'],
		['neighbours', { path: 'a', depth: '2' }, 'Unknown flag: depth'],
		['path', { from: 'a' }, 'to needs a value'],
		['path', { from: 'a', to: 'b', dir: 'in' }, 'dir must be one of: out, both'],
		['schema', { verbose: 'true' }, 'Unknown flag: verbose'],
		['neighbours', { path: 'a', constructor: '1' }, 'Unknown flag: constructor'],
		['neighbours', { path: 'true' }, 'path needs a value'],
		['path', { from: 'true', to: 'b' }, 'from needs a value'],
		['neighbours', { path: 'a', dir: 'true' }, 'dir needs a value'],
		['neighbours', { path: 'a', rel: 'Up' }, 'Unknown rel: Up. Known rels: body, peer, up'],
	])('%s %j', (name, params, error) => {
		expect(run(name, params)).toEqual({ ok: false, error });
	});

	it('reports not ready, and failures while building, without throwing', () => {
		const [notReady] = cliCommands(() => null);
		expect(JSON.parse(notReady!.run({})).error).toBe('Link Graph is not ready yet');
		const [broken] = cliCommands(() => {
			throw new Error('boom');
		});
		expect(JSON.parse(broken!.run({}))).toEqual({ ok: false, error: 'boom' });
	});
});

describe('link names', () => {
	const resolve = (name: string) =>
		({ c: 'dir/c.md', secret: 'private/s.md' })[name] ?? null;
	const [, near] = cliCommands(() => graph, resolve);
	const ask = (path: string) => JSON.parse(near!.run({ path })) as Result;

	it('resolves a name the way a wikilink would', () => {
		expect(ask('c').data.node.key).toBe('dir/c.md');
	});

	it('says the same for an excluded and a missing name', () => {
		expect(ask('secret')).toEqual({ ok: false, error: 'Unknown note: secret' });
		expect(ask('nobody')).toEqual({ ok: false, error: 'Unknown note: nobody' });
	});
});

describe('unresolved nodes in paths', () => {
	const shared = build(
		fakeSource({ 'x.md': { links: [link('gone')] }, 'y.md': { links: [link('gone')] } }),
		DEFAULT_SETTINGS,
	);
	const route = (from: string, to: string) =>
		JSON.parse(cliCommands(() => shared)[2]!.run({ from, to, dir: 'both' })) as Result;

	it('are never a step on the way, but may be either end', () => {
		expect(route('x', 'y').data).toBeNull();
		expect(keys(route('x', 'unresolved:gone').data.nodes)).toHaveLength(2);
		expect(keys(route('unresolved:gone', 'y').data.nodes)).toHaveLength(2);
	});
});

describe('registerCommands', () => {
	const commands = cliCommands(() => graph);

	it('does nothing on an app without the CLI', () => {
		expect(() => registerCommands({}, commands, () => {})).not.toThrow();
	});

	it('logs a failed registration and carries on', () => {
		const registered: string[] = [];
		const errors: string[] = [];
		registerCommands(
			{
				registerCliHandler: (command) => {
					if (command.endsWith('schema')) throw new Error('already registered');
					registered.push(command);
				},
			},
			commands,
			(message) => errors.push(message),
		);
		expect(registered).toEqual(['link-graph:neighbours', 'link-graph:path']);
		expect(errors).toEqual(['Could not register link-graph:schema']);
	});
});

describe('GraphCache', () => {
	it('reuses a build until invalidated', () => {
		let builds = 0;
		const cache = new GraphCache(() => {
			builds++;
			return build(fakeSource(notes), options);
		});
		expect(cache.get()).toBe(cache.get());
		expect(builds).toBe(1);
		cache.invalidate();
		cache.get();
		expect(builds).toBe(2);
		expect(cache.refresh()).toBe(cache.get());
		expect(builds).toBe(3);
	});
});

describe('basename fallback', () => {
	const named = build(
		fakeSource({
			'private/Plan.md': {},
			'work/Plan.md': {},
			'a/Twin.md': {},
			'b/Twin.md': {},
		}),
		options,
	);
	// Obsidian would open the excluded Plan.
	const resolve = (name: string) => (name.toLowerCase() === 'plan' ? 'private/Plan.md' : null);
	const [, near] = cliCommands(() => named, resolve);
	const ask = (path: string) => JSON.parse(near!.run({ path })) as Result;

	it('finds the included note when the link opens an excluded one', () => {
		expect(ask('plan').data.node.key).toBe('work/Plan.md');
		expect(ask('PLAN.md').data.node.key).toBe('work/Plan.md');
	});

	it('does not guess between two notes', () => {
		expect(ask('twin')).toEqual({ ok: false, error: 'Unknown note: twin' });
	});
});

describe('attachments in paths', () => {
	const shared = build(
		fakeSource({
			'x.md': { links: [link('i.png')] },
			'y.md': { links: [link('i.png')] },
			'i.png': null,
		}),
		{ ...DEFAULT_SETTINGS, attachments: true },
	);
	const route = (from: string, to: string) =>
		JSON.parse(cliCommands(() => shared)[2]!.run({ from, to, dir: 'both' })) as Result;

	it('are never a step on the way, but may be an end', () => {
		expect(route('x', 'y').data).toBeNull();
		expect(keys(route('x', 'i.png').data.nodes)).toHaveLength(2);
	});
});

describe('shortestPath output', () => {
	it('is pinned down, parallel links and both directions included', () => {
		const graph = new MultiDirectedGraph();
		for (const key of ['a', 'b', 'c', 'd']) graph.addNode(key, { label: key });
		// Added out of order: the choice goes by node, then rel, then edge key.
		for (const [key, source, target, rel] of [
			['e1', 'c', 'd', 'body'],
			['e2', 'a', 'c', 'body'],
			['e3', 'a', 'b', 'up'],
			['e4', 'a', 'b', 'body'],
			['e5', 'd', 'b', 'body'],
		] as const) {
			graph.addEdgeWithKey(key, source, target, { rel });
		}
		const found = shortestPath(graph, 'a', 'd', 'both');
		expect(found).toEqual({
			nodes: ['a', 'b', 'd'].map((key) => ({ key, attributes: { label: key } })),
			edges: [
				{ key: 'e4', source: 'a', target: 'b', attributes: { rel: 'body' } },
				{ key: 'e5', source: 'd', target: 'b', attributes: { rel: 'body' } },
			],
		});
		expect(shortestPath(graph, 'a', 'd')?.nodes.map((n) => n.key)).toEqual(['a', 'c', 'd']);
	});
});
