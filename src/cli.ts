import type { MultiDirectedGraph } from 'graphology';
import type { CliData, CliFlags, CliHandler } from 'obsidian';
import { info, PluginState } from './info';
import { Direction, neighbours, Resolve, schema, shortestPath } from './query';

export interface CliCommand {
	command: string;
	description: string;
	flags: CliFlags | null;
	/** Returns a JSON envelope. Never throws. */
	run: (params: CliData) => string;
}

/** A flag's value. A flag written without one arrives as 'true'. */
function value(params: CliData, name: string): string | undefined {
	const given = params[name];
	if (given === undefined) return undefined;
	if (given === '' || given === 'true') throw new Error(`${name} needs a value`);
	return given;
}

function required(params: CliData, name: string): string {
	const given = value(params, name);
	if (given === undefined) throw new Error(`${name} needs a value`);
	return given;
}

function relFilter(graph: MultiDirectedGraph, params: CliData): Set<string> | null {
	const given = value(params, 'rel');
	if (given === undefined) return null;
	const rels = given
		.split(',')
		.map((r) => r.trim())
		.filter(Boolean);
	if (rels.length === 0) throw new Error('rel needs a value');
	const known = Object.keys(schema(graph).edgeRels);
	const unknown = rels.filter((r) => !known.includes(r));
	if (unknown.length > 0) {
		throw new Error(
			`Unknown rel: ${unknown.join(', ')}. Known rels: ${known.join(', ') || 'none'}`,
		);
	}
	return new Set(rels);
}

function direction<T extends Direction>(params: CliData, allowed: T[], fallback: T): T {
	const given = value(params, 'dir');
	if (given === undefined) return fallback;
	if (!(allowed as string[]).includes(given)) {
		throw new Error(`dir must be one of: ${allowed.join(', ')}`);
	}
	return given as T;
}

const relFlag = { value: '<rel,...>', description: 'Only follow these link types' };

/** `graph` returns the current graph, or null before the vault has loaded. */
export function cliCommands(
	graph: () => MultiDirectedGraph | null,
	resolve?: Resolve,
	/** Read after `graph`, so that its build time is that of the graph at hand. */
	state?: () => PluginState,
): CliCommand[] {
	const command = (
		name: string,
		description: string,
		flags: CliFlags | null,
		query: (g: MultiDirectedGraph, params: CliData) => unknown,
	): CliCommand => ({
		command: `link-graph:${name}`,
		description,
		flags,
		run(params) {
			try {
				// The CLI passes undeclared flags through, so a typo would be ignored.
				const declared = new Set(Object.keys(flags ?? {}));
				const unknown = Object.keys(params).filter((k) => !declared.has(k));
				if (unknown.length > 0) throw new Error(`Unknown flag: ${unknown.join(', ')}`);
				const current = graph();
				if (!current) throw new Error('Link Graph is not ready yet');
				return JSON.stringify({ ok: true, data: query(current, params) });
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return JSON.stringify({ ok: false, error: message });
			}
		},
	});

	const commands = [
		command('schema', 'Counts of notes, note types and link types', null, (g) => schema(g)),
		command(
			'neighbours',
			'Notes linked to or from a note',
			{
				path: { value: '<path>', description: 'Note path', required: true },
				rel: relFlag,
				dir: { value: 'in|out|both', description: 'Link direction (default both)' },
			},
			(g, p) =>
				neighbours(
					g,
					required(p, 'path'),
					direction(p, ['in', 'out', 'both'], 'both'),
					relFilter(g, p),
					resolve,
				),
		),
		command(
			'path',
			'Shortest chain of links between two notes',
			{
				from: { value: '<path>', description: 'Start note', required: true },
				to: { value: '<path>', description: 'End note', required: true },
				rel: relFlag,
				dir: { value: 'out|both', description: 'Link direction (default out)' },
			},
			(g, p) =>
				shortestPath(
					g,
					required(p, 'from'),
					required(p, 'to'),
					direction(p, ['out', 'both'], 'out'),
					relFilter(g, p),
					resolve,
				),
		),
	];
	if (state) {
		commands.push(
			command('info', 'Where the export is and what the graph holds', null, (g) =>
				info(g, state()),
			),
		);
	}
	return commands;
}

/** `Plugin.registerCliHandler`, which is missing before Obsidian 1.12.2. */
export interface CliHost {
	registerCliHandler?: (
		command: string,
		description: string,
		flags: CliFlags | null,
		handler: CliHandler,
	) => void;
}

/** Registers what it can. A failure must not stop the plugin, and with it the export. */
export function registerCommands(
	host: CliHost,
	commands: CliCommand[],
	logError: (message: string, error: unknown) => void,
): void {
	if (typeof host.registerCliHandler !== 'function') return;
	for (const { command, description, flags, run } of commands) {
		try {
			host.registerCliHandler(command, description, flags, run);
		} catch (error) {
			logError(`Could not register ${command}`, error);
		}
	}
}
