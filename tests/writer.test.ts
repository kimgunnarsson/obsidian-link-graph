import type { Vault } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { ExportWriter } from '../src/writer';
import { exportJson, fakeSource } from './fake';

function fakeVault() {
	const files = new Map<string, { path: string; stat: { mtime: number; size: number }; data: string }>();
	const folders = new Set<string>();
	const log: string[] = [];
	let clock = 0;
	const put = (path: string, data: string) => {
		const file = files.get(path) ?? { path, stat: { mtime: 0, size: 0 }, data };
		file.data = data;
		file.stat.mtime = ++clock;
		file.stat.size = data.length;
		files.set(path, file);
		return file;
	};
	const vault = {
		getFileByPath: (path: string) => files.get(path) ?? null,
		getFolderByPath: (path: string) => (folders.has(path) ? {} : null),
		createFolder: async (path: string) => {
			log.push(`folder ${path}`);
			folders.add(path);
		},
		create: async (path: string, data: string) => {
			log.push('create');
			return put(path, data);
		},
		read: async (file: { data: string }) => {
			log.push('read');
			return file.data;
		},
		process: async (file: { path: string; data: string }, fn: (data: string) => string) => {
			log.push('process');
			put(file.path, fn(file.data));
		},
	};
	return { writer: new ExportWriter(vault as unknown as Vault), files, log, put, vault };
}

const json = (note: string, builtAt = '2026-01-01', pretty = false) =>
	exportJson(fakeSource({ [note]: {} }), {}, builtAt, pretty);

describe('ExportWriter', () => {
	it('creates missing folders, then the file', async () => {
		const { writer, log } = fakeVault();
		expect(await writer.write('x/y/g.json', json('a.md'))).toBe('written');
		expect(log).toEqual(['folder x', 'folder x/y', 'create']);
	});

	it('does nothing when only builtAt differs, without reading the file', async () => {
		const { writer, log, files } = fakeVault();
		await writer.write('g.json', json('a.md'));
		log.length = 0;
		expect(await writer.write('g.json', json('a.md', '2027-01-01'))).toBe('unchanged');
		expect(log).toEqual([]);
		expect(files.get('g.json')!.data).toContain('2026-01-01');
	});

	it.each([false, true])('reads a file left by an earlier run (pretty %s)', async (pretty) => {
		const { writer, log, put } = fakeVault();
		put('g.json', json('a.md', '2026-01-01', pretty));
		expect(await writer.write('g.json', json('a.md', '2027-01-01', pretty))).toBe('unchanged');
		expect(log).toEqual(['read']);
	});

	it('processes the file when content changed', async () => {
		const { writer, log, files } = fakeVault();
		await writer.write('g.json', json('a.md'));
		log.length = 0;
		expect(await writer.write('g.json', json('b.md'))).toBe('written');
		expect(log).toEqual(['process']);
		expect(files.get('g.json')!.data).toBe(json('b.md'));
	});

	it('reads again when someone else touched the file', async () => {
		const { writer, log, put } = fakeVault();
		await writer.write('g.json', json('a.md'));
		put('g.json', json('b.md'));
		log.length = 0;
		expect(await writer.write('g.json', json('a.md'))).toBe('written');
		expect(log).toEqual(['read', 'process']);
	});

	it.each(['', ' \n\t', '\uFEFF' + json('b.md')])('replaces a blank or BOM file: %#', async (old) => {
		const { writer, files, put } = fakeVault();
		put('g.json', old);
		expect(await writer.write('g.json', json('a.md'))).toBe('written');
		expect(files.get('g.json')!.data).toBe(json('a.md'));
	});

	it('reads again when only the size changed', async () => {
		const { writer, log, files } = fakeVault();
		await writer.write('g.json', json('a.md'));
		const file = files.get('g.json')!;
		file.data = json('longer-name.md');
		file.stat.size = file.data.length;
		log.length = 0;
		expect(await writer.write('g.json', json('a.md'))).toBe('written');
		expect(log).toEqual(['read', 'process']);
	});

	it.each([
		'[{"name":"A"}]',
		'{"options":{},"attributes":{},"nodes":[{"generator":"link-graph"}]}',
	])('leaves a foreign file alone: %j', async (foreign) => {
		const { writer, files, put } = fakeVault();
		put('g.json', foreign);
		await expect(writer.write('g.json', json('a.md'))).rejects.toThrow('not written by');
		expect(files.get('g.json')!.data).toBe(foreign);
	});
});
