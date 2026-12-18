const KEY = 'link-graph:write-on-this-device';

export interface DeviceStorage {
	loadLocalStorage(key: string): unknown;
	saveLocalStorage(key: string, data: unknown): void;
}

export function writesHere(storage: DeviceStorage): boolean {
	return storage.loadLocalStorage(KEY) !== 'off';
}

export function setWritesHere(storage: DeviceStorage, value: boolean): void {
	// Obsidian removes the key for any falsy value, so "off" must be truthy.
	storage.saveLocalStorage(KEY, value ? null : 'off');
}
