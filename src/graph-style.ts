/** How nodes and edges look. No renderer here: it is handed what this returns. */
import { mix, parseColour } from './motion';

export interface Colours {
	node: string;
	line: string;
	text: string;
	dim: string;
	unresolved: string;
	focused: string;
	background: string;
}

/**
 * The width to ask sigma for, in device pixels. Links are to look one device pixel
 * wide at every zoom, as in the core graph, and sigma fades both sides of a line
 * into the background, so this is what puts as much ink down.
 */
export const EDGE_DEVICE_PX = 1.8;
export const edgeWidth = (pixelRatio: number) => EDGE_DEVICE_PX / pixelRatio;

/** Core's arrowhead, in device pixels. */
export const ARROW_DEVICE_PX = { length: 8, width: 7 };

/** How a node looks with nothing hovered; what hovering does is the shaders' work. */
export interface Look {
	colour: string;
	/** How much of it is there, which its label follows. */
	opacity?: number;
}

/** How far toward the background the theme's dim colour sits from the usual one. */
function dimShare({ node, dim, background }: Colours): number {
	const [from, to, end] = [node, dim, background].map(parseColour);
	if (!from || !to || !end) return 0.5;
	const distance = (other: number[]) =>
		Math.hypot(from[0] - other[0]!, from[1] - other[1]!, from[2] - other[2]!);
	const whole = distance(end);
	return whole > 0 ? Math.min(distance(to) / whole, 1) : 0.5;
}

export function nodeLook(
	colours: Colours,
	node: {
		kind: string | undefined;
		/** 1 once a node is fully there. */
		presence: number;
		/** The colour of its group, in place of the usual one. */
		group?: string;
	},
): Look {
	let colour =
		node.kind === 'unresolved'
			? // Core draws these at half opacity.
				mix(colours.unresolved, colours.background, 0.5)
			: node.kind === 'neighbour'
				? // In a group it keeps its colour, dimmed as much as the others are.
					node.group
					? mix(node.group, colours.background, dimShare(colours))
					: colours.dim
				: (node.group ?? colours.node);
	if (node.presence < 1) colour = mix(colour, colours.background, 1 - node.presence);
	return { colour, opacity: node.presence };
}
