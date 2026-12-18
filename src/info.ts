import type { MultiDirectedGraph } from 'graphology';
import { enabledFiles } from './formats';
import type { Settings } from './options';
import { summarise } from './serialise';

/** What the plugin knows about itself, apart from the graph. */
export interface PluginState {
	pluginVersion: string;
	vault: string;
	configDir: string;
	settings: Settings;
	writesHere: boolean;
	/**
	 * ISO 8601 time the graph in memory was built. Not the export's `builtAt`, which
	 * only moves when the content changes.
	 */
	graphBuiltAt: string;
}

/** Where things are, for a caller that cannot find the export. */
export function info(graph: MultiDirectedGraph, state: PluginState) {
	const { settings, pluginVersion, vault, configDir, writesHere, graphBuiltAt } = state;
	return {
		pluginVersion,
		vault,
		configDir,
		outputPath: settings.outputPath,
		formats: enabledFiles(settings),
		writesHere,
		graphBuiltAt,
		counts: summarise(graph).counts,
	};
}
