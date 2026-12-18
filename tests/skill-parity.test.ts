/**
 * The skill's Python script must answer as the plugin's CLI commands do, line for
 * line, on the same graph.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { build } from '../src/build';
import { cliCommands } from '../src/cli';
import { DEFAULT_SETTINGS, validOutputPath } from '../src/options';
import { serialise } from '../src/serialise';
import { fakeSource, link, prop } from './fake';
import { fixtureGraph } from './fixtures/graph';

const script = join(__dirname, '../skills/query/scripts/query.py');
const committed = join(__dirname, 'skill/fixtures/export.json');
const header = { pluginVersion: '1.0.0', builtAt: '2026-01-01T00:00:00.000Z' };
const folder = mkdtempSync(join(tmpdir(), 'link-graph-skill-'));
afterAll(() => rmSync(folder, { recursive: true }));

/** Duplicate names, an attachment and a missing note on the way, and awkward keys. */
const tangled = () =>
	build(
		fakeSource({
			'Home.md': { links: [link('Ghost'), link('pic.png'), link('x/Twin'), link('Mid')] },
			'Mid.md': { frontmatterLinks: [prop('10', 'End'), prop('2', 'End'), prop('é', 'End')] },
			'End.md': { links: [link('End'), link('Ghost')] },
			'Far.md': { links: [link('Ghost')] },
			'x/Twin.md': { links: [link('Home')] },
			'y/Twin.md': { links: [link('Home')] },
			'pic.png': null,
			'\u{1F600}.md': { links: [link('Home')] },
			'\uFF21.md': { links: [link('Home')] },
			'İstanbul.md': { links: [link('Home')] },
			'e\u0301tude.md': { links: [link('Home')] },
			'true.md': {},
		}),
		{ ...DEFAULT_SETTINGS, attachments: true, typeProperty: 'kind' },
	);

type Case = { command: string; params: Record<string, string> };

function cases(graph: ReturnType<typeof tangled>): Case[] {
	const names = [
		...graph.nodes(),
		...['home', '/Mid.MD', 'twin', 'X/TWIN', 'pic.png', 'étude', 'istanbul', 'Nope', 'ghost'],
	];
	const rels = [undefined, 'body', 'body,related', ' 2 , é ', 'nope,body', ','];
	const all: Case[] = [{ command: 'schema', params: {} }];
	const add = (command: string, params: Record<string, string | undefined>) =>
		all.push({
			command,
			params: Object.fromEntries(
				Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined),
			),
		});
	for (const path of names) {
		for (const dir of [undefined, 'in', 'out']) add('neighbours', { path, dir });
	}
	for (const rel of rels) add('neighbours', { path: 'Home', rel });
	for (const from of names) {
		for (const to of names) add('path', { from, to });
	}
	for (const to of graph.nodes()) add('path', { from: 'Home', to, dir: 'both' });
	for (const rel of rels) add('path', { from: 'Home', to: 'End', rel, dir: 'both' });
	add('path', { from: 'a', to: 'b', dir: 'in' });
	add('neighbours', { path: 'a', dir: 'sideways' });
	return all;
}

const argv = ({ command, params }: Case, file: string) => {
	const { path, from, to, ...flags } = params;
	const positional = [path, from, to].filter((v) => v !== undefined);
	const options = Object.entries(flags).map(([name, v]) => `--${name}=${v}`);
	// `--` only where there is something after it.
	const rest = positional.length > 0 ? ['--', ...positional] : [];
	return ['--file', file, '--json', command, ...options, ...rest];
};

/** Many runs in one interpreter, as the script itself would answer each. */
const python = (lines: string[][]) =>
	JSON.parse(
		execFileSync(
			'python3',
			[
				'-B',
				'-c',
				'import json,sys,runpy; run=runpy.run_path(sys.argv[1])["run"]; ' +
					'print(json.dumps([run(a)[0] for a in json.load(sys.stdin)]))',
				script,
			],
			{ input: JSON.stringify(lines), encoding: 'utf8', maxBuffer: 1 << 28 },
		),
	) as string[];

describe('the skill’s query script', () => {
	it('has a fixture export that is what the plugin writes today', () => {
		const now = serialise(fixtureGraph(), header);
		if (process.env.UPDATE_SKILL_FIXTURE) writeFileSync(committed, now);
		expect(readFileSync(committed, 'utf8')).toBe(now);
	});

	it.each([
		['the fixture graph', () => fixtureGraph()],
		['a tangled graph', tangled],
	])('answers as the CLI does on %s', (name, make) => {
		const graph = make();
		const file = join(folder, `${name.replaceAll(' ', '-')}.json`);
		writeFileSync(file, serialise(graph, header));
		const commands = new Map(cliCommands(() => graph).map((c) => [c.command, c]));
		const all = cases(graph);
		const expected = all.map(({ command, params }) =>
			commands.get(`link-graph:${command}`)!.run(params),
		);
		// The script adds `meta`, which the plugin's commands do not have.
		const actual = python(all.map((one) => argv(one, file))).map((line) => {
			const at = line.lastIndexOf(',"meta":{"file":');
			return at < 0 ? line : `${line.slice(0, at)}}`;
		});
		const differing = all.flatMap((one, i) =>
			actual[i] === expected[i] ? [] : [{ one, cli: expected[i], script: actual[i] }],
		);
		expect(differing.slice(0, 3)).toEqual([]);
		expect(all.length).toBeGreaterThan(100);
	});

	it('accepts the output paths the plugin accepts, and names the same file', () => {
		// Obsidian's normalizePath, as read in its 1.16.1 bundle.
		const normalize = (path: string) =>
			(path.replace(/([\\/])+/g, '/').replace(/(^\/+|\/+$)/g, '') || '/')
				.replace(/\u00A0|\u202F/g, ' ')
				.normalize('NFC');
		const given = [
			'link-graph.json',
			'out/G.JSON',
			'  spaced.json \t',
			'\ufeff\u00a0wide.json\u3000',
			'\u0085next.json',
			'a\u00a0b\u202fc.json',
			'/rooted.json',
			'a//b\\\\c.json/',
			'.hidden/x.json',
			'a/.x.json',
			'../up.json',
			'a/../b.json',
			'./here.json',
			'e\u0301.json',
			'plain.txt',
			'json',
			'.json',
			'',
			'/',
		];
		const actual = JSON.parse(
			execFileSync(
				'python3',
				[
					'-B',
					'-c',
					'import json,sys,runpy; f=runpy.run_path(sys.argv[1])["valid_output_path"]; ' +
						'print(json.dumps([f(p) for p in json.load(sys.stdin)]))',
					script,
				],
				{ input: JSON.stringify(given), encoding: 'utf8' },
			),
		) as (string | null)[];
		expect(actual).toEqual(given.map((path) => validOutputPath(path, normalize)));
	});

	it('exits 1 on an error, and 0 otherwise', () => {
		const status = (...args: string[]) =>
			spawnSync('python3', ['-B', script, '--file', committed, ...args]).status;
		expect([status('schema'), status('neighbours', 'Nope'), status('bogus')]).toEqual([0, 1, 1]);
	});
});
