import type { MultiDirectedGraph } from 'graphology';
import { EDGE_HEADER, edgesCsv, hasHeader, NODE_HEADER, nodesCsv } from './csv';
import { gexf, isOwnGexf } from './gexf';
import { graphml, isOwnGraphml } from './graphml';
import { isOwnJsonld, jsonld } from './jsonld';
import { parseMappings } from './mappings';
import { isOwnNtriples, ntriples } from './ntriples';
import { Settings, writesJson } from './options';
import { Header, serialise, withoutBuiltAt } from './serialise';

/** How the writer treats one kind of file. */
export interface FileKind {
	/** Whether existing content was written by this plugin. */
	isOwn: (text: string) => boolean;
	/** The part of the content whose change calls for a write. */
	comparable: (text: string) => string;
}

export interface OutputFile {
	path: string;
	kind: FileKind;
	content: () => string;
}

/** Matches the start of a JSON export, compact or pretty. */
const OWN_JSON = /^\{\s*"options":[^[]{0,300}?"attributes":\s*\{\s*"generator":\s*"link-graph"/;

export const JSON_KIND: FileKind = {
	isOwn: (text) => OWN_JSON.test(text),
	comparable: withoutBuiltAt,
};

const plain = (isOwn: FileKind['isOwn']): FileKind => ({ isOwn, comparable: (text) => text });

function paths(outputPath: string) {
	const base = outputPath.replace(/\.json$/i, '');
	return {
		json: outputPath,
		nodes: `${base}.nodes.csv`,
		edges: `${base}.edges.csv`,
		graphml: `${base}.graphml`,
		gexf: `${base}.gexf`,
		nt: `${base}.nt`,
		jsonld: `${base}.jsonld`,
	};
}

/** Every path the export may use, whichever formats are on. */
export const allOutputPaths = (outputPath: string): string[] =>
	Object.values(paths(outputPath));

/** Which formats these settings write, and where. */
export function enabledFiles(settings: Settings): Partial<Record<Format, string[]>> {
	const path = paths(settings.outputPath);
	const { formatCsv, formatGraphml, formatGexf, formatNtriples, formatJsonld } = settings;
	return {
		...(writesJson(settings) && { json: [path.json] }),
		...(formatCsv && { csv: [path.nodes, path.edges] }),
		...(formatGraphml && { graphml: [path.graphml] }),
		...(formatGexf && { gexf: [path.gexf] }),
		...(formatNtriples && { ntriples: [path.nt] }),
		...(formatJsonld && { jsonld: [path.jsonld] }),
	};
}

export type Format = 'json' | 'csv' | 'graphml' | 'gexf' | 'ntriples' | 'jsonld';

/** The files to write for these settings, all from the same graph. */
export function outputFiles(
	settings: Settings,
	graph: MultiDirectedGraph,
	header: Header,
): OutputFile[] {
	const path = paths(settings.outputPath);
	const on = enabledFiles(settings);
	const files: OutputFile[] = [];
	const linked = () => ({
		base: settings.baseIri,
		mappings: parseMappings(settings.ldMappings, settings.baseIri),
	});
	const add = (on: boolean, to: string, kind: FileKind, content: () => string) => {
		if (on) files.push({ path: to, kind, content });
	};
	add(!!on.json, path.json, JSON_KIND, () => serialise(graph, header, settings.pretty));
	add(!!on.csv, path.nodes, plain((t) => hasHeader(t, NODE_HEADER)), () => nodesCsv(graph));
	add(!!on.csv, path.edges, plain((t) => hasHeader(t, EDGE_HEADER)), () => edgesCsv(graph));
	add(!!on.graphml, path.graphml, plain(isOwnGraphml), () => graphml(graph));
	add(!!on.gexf, path.gexf, plain(isOwnGexf), () => gexf(graph));
	add(!!on.ntriples, path.nt, plain(isOwnNtriples), () => ntriples(graph, linked()));
	add(!!on.jsonld, path.jsonld, plain(isOwnJsonld), () =>
		jsonld(graph, linked(), settings.pretty),
	);
	return files;
}
