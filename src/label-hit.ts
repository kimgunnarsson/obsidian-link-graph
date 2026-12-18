/** Where the labels are, so that pointing at one is pointing at its node. */
import type { Point } from './layout';
import type { LabelPlacement } from './motion';

export interface Rect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/**
 * The size to give sigma for a node of `radius` core units, in a view whose fitted
 * scale is `fitted`. sigma divides it by the square root of its camera ratio.
 */
export const screenSize = (radius: number, fitted: number, pixelRatio: number) =>
	(radius * Math.sqrt(fitted)) / pixelRatio;

/** The width of text is measured at this size and scaled from there. */
export const MEASURE_SIZE = 16;

/**
 * Where a label is drawn and hit, after the core graph. Its units are device
 * pixels at core's scale 1, growing with the square root of the zoom as nodes do:
 * a 16 unit font at radius 8, the top 5 units under the node, and 15 more when
 * hovered.
 *
 * `radius` is the node's on screen, in CSS pixels, and `size` its radius in core
 * units; `width` is the text's at `MEASURE_SIZE`; `lift` runs from 0 to 1 with the
 * hover. The hit area starts at the node's edge, so nothing is lost in between.
 */
export function labelGeometry(
	node: { x: number; y: number; radius: number; size: number },
	pixelRatio: number,
	width: number,
	lift: number,
	placement: LabelPlacement,
) {
	/** One core unit, in CSS pixels. */
	const unit = node.radius / node.size;
	const fontSize = (14 + node.size / 4) * unit;
	const wide = (width * fontSize) / MEASURE_SIZE;
	const below = placement === 'below';
	const gap = node.radius + 5 * unit;
	const shift = 15 * unit * lift;
	const x = below ? node.x : node.x + gap + shift;
	/** The top of the text. */
	const y = below ? node.y + gap + shift : node.y - fontSize / 2;
	const bottom = y + fontSize * 1.25;
	const rect: Rect = below
		? { left: x - wide / 2, top: node.y + node.radius, right: x + wide / 2, bottom }
		: { left: node.x + node.radius, top: y, right: x + wide, bottom };
	const align: 'center' | 'left' = below ? 'center' : 'left';
	/** Core's zoom: its sizes grow with the square root of it. */
	const scale = (unit * pixelRatio) ** 2;
	return { x, y, fontSize, align, scale, rect };
}

const inside = ({ left, top, right, bottom }: Rect, { x, y }: Point) =>
	x >= left && x <= right && y >= top && y <= bottom;

/**
 * The label under a point. `labels` are in drawing order, so the last is on top;
 * `current`, the one already highlighted, wins over any other, as highlighting
 * can change the order.
 */
export function hitLabel(
	at: Point,
	labels: Iterable<[key: string, rect: Rect]>,
	current: string | null,
): string | null {
	let hit: string | null = null;
	for (const [key, rect] of labels) {
		if (!inside(rect, at)) continue;
		if (key === current) return key;
		hit = key;
	}
	return hit;
}

/** Text widths, measured once for each text and font. */
export function textWidths(measure: (text: string, font: string) => number) {
	const known = new Map<string, number>();
	return (text: string, font: string): number => {
		const key = `${font}\n${text}`;
		let width = known.get(key);
		if (width === undefined) {
			if (known.size > 5000) known.clear();
			known.set(key, (width = measure(text, font)));
		}
		return width;
	};
}
