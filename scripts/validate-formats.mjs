// Writes every format from a fixture graph, then checks the XML against its schema and
// loads each format with networkx. Usage: npm run validate:formats
import { execFileSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const python = '/tmp/fmt-venv/bin/python';
const out = mkdtempSync(join(tmpdir(), 'link-graph-formats-'));
const xsd = join(root, 'tests/fixtures/xsd');
const cache = join(root, 'tests/fixtures/xsd-cache');

// Downloaded, not vendored: their licence is unconfirmed.
const GRAPHML_SCHEMAS = ['graphml.xsd', 'graphml-structure.xsd'];
const GRAPHML_SOURCES = [
	'http://graphml.graphdrawing.org/xmlns/1.0/',
	'https://raw.githubusercontent.com/YaccConstructor/QuickGraph/master/src/QuickGraph/Serialization/',
];

async function download(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const text = await response.text();
	// A host that is down may answer with an error page.
	if (!/<(\w+:)?schema\b/.test(text)) throw new Error('not a schema');
	// Imports are resolved beside the file, never over the network.
	return text.replace(/schemaLocation="[^"]*\//g, 'schemaLocation="');
}

/** The path of the GraphML schema, or null if it cannot be had. */
async function graphmlSchema() {
	const schema = join(cache, GRAPHML_SCHEMAS[0]);
	const have = GRAPHML_SCHEMAS.every((name) => existsSync(join(cache, name)));
	if (!have) {
		let texts;
		for (const source of GRAPHML_SOURCES) {
			try {
				texts = await Promise.all(GRAPHML_SCHEMAS.map((name) => download(source + name)));
				console.log(`Downloaded the GraphML schemas from ${source}`);
				break;
			} catch (error) {
				console.log(`No GraphML schemas from ${source}: ${error.message}`);
			}
		}
		if (!texts) return null;
		mkdirSync(cache, { recursive: true });
		GRAPHML_SCHEMAS.forEach((name, i) => writeFileSync(join(cache, name), texts[i]));
	}
	for (const name of ['xlink.xsd', 'xml.xsd']) {
		copyFileSync(join(xsd, 'w3c', name), join(cache, name));
	}
	// The mirror names the W3C schema by URL.
	const structure = join(cache, GRAPHML_SCHEMAS[1]);
	writeFileSync(
		structure,
		readFileSync(structure, 'utf8').replace(/schemaLocation="[^"]*\//g, 'schemaLocation="'),
	);
	return schema;
}

try {
	const bundle = join(out, 'bundle.mjs');
	await build({
		stdin: {
			contents: `
				export { fixtureGraph, tokenNotes } from './tests/fixtures/graph';
				export { outputFiles } from './src/formats';
				export { DEFAULT_SETTINGS } from './src/options';
				export { tortureGraph, mappedSettings } from './tests/fixtures/linked';`,
			resolveDir: root,
			loader: 'ts',
		},
		bundle: true,
		platform: 'node',
		format: 'esm',
		outfile: bundle,
		logLevel: 'warning',
	});
	const found = await import(pathToFileURL(bundle).href);
	const { fixtureGraph, tokenNotes, outputFiles, DEFAULT_SETTINGS } = found;
	const settings = {
		...DEFAULT_SETTINGS,
		formatCsv: true,
		formatGraphml: true,
		formatGexf: true,
		formatNtriples: true,
		formatJsonld: true,
	};
	const header = { pluginVersion: '0.0.0', builtAt: '2026-01-01T00:00:00Z' };
	const write = (graph, outputPath) => {
		for (const file of outputFiles({ ...settings, outputPath }, graph, header)) {
			writeFileSync(join(out, file.path), file.content());
		}
	};
	write(fixtureGraph(), 'link-graph.json');
	write(fixtureGraph(tokenNotes), 'tokens.json');

	// Linked data: names that are awkward in an IRI, and two link types mapped onto one.
	const { tortureGraph, mappedSettings: mapped } = found;
	const torture = tortureGraph();
	for (const [name, options] of [
		['torture', {}],
		['mapped', mapped],
		['pretty', { ...mapped, pretty: true }],
	]) {
		const all = { ...settings, ...options, outputPath: `${name}.json` };
		for (const file of outputFiles(all, torture, header)) {
			writeFileSync(join(out, file.path), file.content());
		}
	}

	const xmllint = (file, schema) =>
		execFileSync(
			'xmllint',
			[
				'--noout',
				'--nonet',
				...(schema ? ['--schema', schema] : []),
				join(out, file),
			],
			{ stdio: 'inherit' },
		);
	// Vault paths are not name tokens, which GraphML's schema demands of ids. So the
	// schema is checked with ids that are, and the real paths for well-formedness.
	const graphml = await graphmlSchema();
	if (graphml) xmllint('tokens.graphml', graphml);
	else console.log('SKIPPED the GraphML schema check: neither source could be reached');
	xmllint('link-graph.graphml');
	const gexf = join(xsd, 'gexf/gexf.xsd');
	xmllint('tokens.gexf', gexf);
	xmllint('link-graph.gexf', gexf);

	if (existsSync(python)) {
		// -I keeps the current folder off Python's import path.
		for (const script of ['validate-formats.py', 'validate-ld.py']) {
			execFileSync(python, ['-I', join(root, 'scripts', script), out], { stdio: 'inherit' });
		}
	} else {
		console.log(`Skipped the networkx and RDF checks: no ${python}`);
	}
} finally {
	rmSync(out, { recursive: true, force: true });
}
