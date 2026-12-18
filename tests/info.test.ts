import { describe, expect, it } from 'vitest';
import { cliCommands } from '../src/cli';
import type { PluginState } from '../src/info';
import { DEFAULT_SETTINGS } from '../src/options';
import { fixtureGraph } from './fixtures/graph';

const graph = fixtureGraph();
const state: PluginState = {
	pluginVersion: '9.9.9',
	vault: 'Notes',
	configDir: '.obsidian',
	settings: DEFAULT_SETTINGS,
	writesHere: false,
	graphBuiltAt: '2026-01-01T00:00:00.000Z',
};
const info = (changed: Partial<PluginState> = {}, params = {}) => {
	const commands = cliCommands(
		() => graph,
		undefined,
		() => ({ ...state, ...changed }),
	);
	return JSON.parse(commands.find((c) => c.command === 'link-graph:info')!.run(params));
};

describe('link-graph:info', () => {
	it('says where the export is and what the graph holds', () => {
		expect(info()).toEqual({
			ok: true,
			data: {
				pluginVersion: '9.9.9',
				vault: 'Notes',
				configDir: '.obsidian',
				outputPath: 'link-graph.json',
				formats: { json: ['link-graph.json'] },
				writesHere: false,
				graphBuiltAt: '2026-01-01T00:00:00.000Z',
				counts: { nodes: 4, edges: 5, unresolved: 1 },
			},
		});
	});

	it('lists the files of each enabled format only', () => {
		const settings = {
			...DEFAULT_SETTINGS,
			outputPath: 'out/g.json',
			formatJson: false,
			formatCsv: true,
			formatGexf: true,
		};
		expect(info({ settings }).data.formats).toEqual({
			csv: ['out/g.nodes.csv', 'out/g.edges.csv'],
			gexf: ['out/g.gexf'],
		});
	});

	it('takes no flags, and is left out without the plugin’s state', () => {
		expect(info({}, { path: 'a' })).toEqual({ ok: false, error: 'Unknown flag: path' });
		expect(cliCommands(() => graph).map((c) => c.command)).not.toContain('link-graph:info');
	});
});
