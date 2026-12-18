import type { BasesViewRegistration } from 'obsidian';

/** `Plugin.registerBasesView`, which is missing before Obsidian 1.10. */
export interface BasesHost {
	registerBasesView?: (id: string, registration: BasesViewRegistration) => boolean;
}

/**
 * Registers the view where the app supports it. `registration` is only called then,
 * since it defines a subclass of a class older apps do not have.
 */
export function registerView(
	host: BasesHost,
	id: string,
	registration: () => BasesViewRegistration,
	logError: (message: string, error: unknown) => void,
): boolean {
	if (typeof host.registerBasesView !== 'function') return false;
	try {
		// False means Bases is turned off, which is the user's choice and not an error.
		return host.registerBasesView(id, registration());
	} catch (error) {
		logError('Could not register the graph view', error);
		return false;
	}
}
