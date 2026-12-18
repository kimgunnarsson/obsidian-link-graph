import { expect, it } from 'vitest';
import { DeviceStorage, setWritesHere, writesHere } from '../src/device';

/** Like Obsidian, which removes the key for any falsy value. */
function fakeStorage(): DeviceStorage {
	const items = new Map<string, string>();
	return {
		loadLocalStorage: (key) => JSON.parse(items.get(key) ?? 'null') as unknown,
		saveLocalStorage: (key, data) => {
			if (data) items.set(key, JSON.stringify(data));
			else items.delete(key);
		},
	};
}

it('writes by default, and can be turned off and on again', () => {
	const storage = fakeStorage();
	expect(writesHere(storage)).toBe(true);
	setWritesHere(storage, false);
	expect(writesHere(storage)).toBe(false);
	setWritesHere(storage, true);
	expect(writesHere(storage)).toBe(true);
});
