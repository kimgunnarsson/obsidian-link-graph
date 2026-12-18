import { describe, expect, it } from 'vitest';
import { coerceSettings, DEFAULT_SETTINGS, MAX_WAIT_MS, validOutputPath } from '../src/options';

// Stands in for Obsidian's normalizePath.
const normalize = (path: string) =>
	path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/';

describe('validOutputPath', () => {
	it.each([
		['link-graph.json', 'link-graph.json'],
		['x.JSON', 'x.JSON'],
		['a//b.json', 'a/b.json'],
		['  /a/b.json ', 'a/b.json'],
		['.obsidian/x.json', null],
		['../x.json', null],
		['a/.hidden.json', null],
		['note.md', null],
		['', null],
	])('%j gives %j', (input, expected) => {
		expect(validOutputPath(input, normalize)).toBe(expected);
	});
});

describe('coerceSettings', () => {
	it('uses the defaults when nothing is saved', () => {
		expect(coerceSettings(null, normalize)).toEqual(DEFAULT_SETTINGS);
	});

	it('repairs wrong types, keeping a lone exclusion', () => {
		const s = coerceSettings(
			{
				exclude: 'Private',
				include: [1, 'a'],
				linkProperties: {},
				pretty: 'yes',
				copyProps: 'some',
				waitMs: 1e12,
				outputPath: '../x.json',
			},
			normalize,
		);
		expect(s).toEqual({
			...DEFAULT_SETTINGS,
			exclude: ['Private'],
			include: ['a'],
			waitMs: MAX_WAIT_MS,
		});
	});
});
