import { expect, it } from 'vitest';
import { exportJson, fakeSource, link, prop } from './fake';
import type { NoteCache } from '../src/build';

it('rebuilds 5000 notes quickly', () => {
	const notes: Record<string, NoteCache> = {};
	for (let i = 0; i < 5000; i++) {
		notes[`f${i % 50}/n${i}.md`] = {
			frontmatter: { aliases: [`Note ${i}`] },
			frontmatterLinks: [prop('related.0', `n${(i + 1) % 5000}`), prop('up', `n${i % 50}`)],
			links: Array.from({ length: 8 }, (_, k) => link(`n${(i * 7 + k * 131) % 5200}`)),
		};
	}
	const source = fakeSource(notes);
	const times: number[] = [];
	let size = 0;
	for (let run = 0; run < 5; run++) {
		const start = performance.now();
		size = exportJson(source).length;
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	process.stdout.write(
		`5000 notes: build+serialise median ${times[2]!.toFixed(0)} ms, ` +
			`worst ${times[4]!.toFixed(0)} ms, ${(size / 1e6).toFixed(1)} MB\n`,
	);
	expect(times[2]).toBeLessThan(5000);
});
