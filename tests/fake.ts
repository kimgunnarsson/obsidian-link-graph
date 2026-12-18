import type { CacheSource, FileRef, NoteCache } from '../src/build';
import { build } from '../src/build';
import { BuildOptions, DEFAULT_SETTINGS } from '../src/options';
import { serialise } from '../src/serialise';

export function fileRef(path: string): FileRef {
	const name = path.slice(path.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return { path, basename: name.slice(0, dot), extension: name.slice(dot + 1) };
}

export const link = (target: string) => ({ link: target, original: `[[${target}]]` });
export const prop = (key: string, target: string) => ({ key, ...link(target) });

/** Resolves like Obsidian for the simple cases: full path first, then file name. */
export function fakeSource(notes: Record<string, NoteCache | null>): CacheSource {
	const files = Object.keys(notes).map(fileRef);
	const index = new Map<string, FileRef>();
	for (const f of files) {
		const name = f.path.slice(f.path.lastIndexOf('/') + 1);
		for (const key of [f.path, name]) {
			const short = key.replace(/\.md$/, '');
			for (const k of [key.toLowerCase(), short.toLowerCase()]) {
				if (!index.has(k)) index.set(k, f);
			}
		}
	}
	return {
		files,
		getCache: (file) => notes[file.path] ?? null,
		resolve: (linkpath) => index.get(linkpath.toLowerCase()) ?? null,
		parseLink: (text) => {
			const at = text.indexOf('#');
			return at < 0
				? { path: text, subpath: '' }
				: { path: text.slice(0, at), subpath: text.slice(at) };
		},
	};
}

export interface Output {
	options: Record<string, unknown>;
	attributes: Record<string, any>;
	nodes: { key: string; attributes: Record<string, any> }[];
	edges: { key: string; source: string; target: string; attributes: Record<string, any> }[];
}

export function exportJson(
	source: CacheSource,
	options: Partial<BuildOptions> = {},
	builtAt = '2026-01-01T00:00:00Z',
	pretty = false,
): string {
	const graph = build(source, { ...DEFAULT_SETTINGS, ...options });
	return serialise(graph, { pluginVersion: '1.0.0', builtAt }, pretty);
}

export const run = (
	notes: Record<string, NoteCache | null>,
	options: Partial<BuildOptions> = {},
): Output => JSON.parse(exportJson(fakeSource(notes), options)) as Output;
