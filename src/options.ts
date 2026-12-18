import type { ScopeRules } from './scope';

export interface BuildOptions extends ScopeRules {
	propertyLinks: boolean;
	/** Properties whose links become edges. Empty means all. */
	linkProperties: string[];
	bodyLinks: boolean;
	embeds: boolean;
	unresolved: boolean;
	keepSubpath: boolean;
	labelProperty: string;
	typeProperty: string;
	copyProps: 'none' | 'named' | 'all';
	copyPropNames: string[];
	attachments: boolean;
}

export interface Settings extends BuildOptions {
	outputPath: string;
	pretty: boolean;
	/** The formats to write. At least one is on. */
	formatJson: boolean;
	formatCsv: boolean;
	formatGraphml: boolean;
	formatGexf: boolean;
	waitMs: number;
}

export const DEFAULT_SETTINGS: Settings = {
	outputPath: 'link-graph.json',
	pretty: false,
	formatJson: true,
	formatCsv: false,
	formatGraphml: false,
	formatGexf: false,
	include: [],
	exclude: [],
	propertyLinks: true,
	linkProperties: [],
	bodyLinks: true,
	embeds: false,
	unresolved: true,
	keepSubpath: false,
	labelProperty: 'aliases',
	typeProperty: '',
	copyProps: 'none',
	copyPropNames: [],
	attachments: false,
	waitMs: 2000,
};

export const MAX_WAIT_MS = 600_000;

/** The normalised path, or null if it cannot hold the export. */
export function validOutputPath(
	input: string,
	normalize: (path: string) => string,
): string | null {
	const path = normalize(input.trim());
	const hidden = path.split('/').some((part) => part.startsWith('.'));
	return path.toLowerCase().endsWith('.json') && !hidden ? path : null;
}

export const lines = (text: string) =>
	text
		.split('\n')
		.map((s) => s.trim())
		.filter(Boolean);

/** Settings from data.json, which may have been edited by hand or by sync. */
export function coerceSettings(raw: unknown, normalize: (path: string) => string): Settings {
	const input = (raw ?? {}) as Record<string, unknown>;
	const result: Record<string, unknown> = {};
	for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
		const value = input[key];
		if (Array.isArray(fallback)) {
			// A lone string is kept: dropping an exclusion would expose notes.
			result[key] = Array.isArray(value)
				? value.filter((v): v is string => typeof v === 'string')
				: typeof value === 'string'
					? lines(value)
					: [];
		} else {
			result[key] = typeof value === typeof fallback ? value : fallback;
		}
	}
	const settings = result as unknown as Settings;
	if (!['none', 'named', 'all'].includes(settings.copyProps)) settings.copyProps = 'none';
	settings.waitMs = Number.isFinite(settings.waitMs)
		? Math.min(Math.max(settings.waitMs, 0), MAX_WAIT_MS)
		: DEFAULT_SETTINGS.waitMs;
	const { formatCsv, formatGraphml, formatGexf } = settings;
	if (!(formatCsv || formatGraphml || formatGexf)) settings.formatJson = true;
	settings.outputPath =
		validOutputPath(settings.outputPath, normalize) ?? DEFAULT_SETTINGS.outputPath;
	return settings;
}
