/** The arithmetic behind the graph view's movement, apart from the DOM and sigma. */

/**
 * The hover closes the same share of the remaining way in the same time, in and
 * out, as the core graph does at 120 Hz. See docs/API-NOTES.md, "Core graph calibration".
 */
export const HOVER_TAU_MS = 80;
/** Closer to its goal than this, a value is there. */
const SETTLED = 0.002;
/** The core graph's "text fade threshold", at its default. */
export const TEXT_FADE_MULTIPLIER = 0;
/** Where names sit: centred under their node, as in the core graph, or beside it. */
export type LabelPlacement = 'right' | 'below';
export const LABEL_PLACEMENT = 'below' as LabelPlacement;
/** Wheel zoom and the glide after a pan. */
export const ZOOM_MS = 150;
export const TRANSITION_MS = 300;
export const CAMERA_MS = 300;

/** How visible the rest stays during hover: 1 as normal, 0 gone into the background. */
export const FADED_VISIBILITY = 0.2;

/** Above this many nodes a drag moves only the node, with no live layout. */
export const MAX_PHYSICS_NODES = 1000;
export const MAX_MOBILE_PHYSICS_NODES = 300;

/** A pointer that moves less than this, in pixels, has clicked rather than dragged. */
export const DRAG_THRESHOLD = 4;

const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);

export const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;

export const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

type Rgba = [number, number, number, number];
/** A theme has few colours, and each is mixed once per node and edge per frame. */
const parsed = new Map<string, Rgba | null>();

/** `rgb()`, `rgba()` or `color(srgb …)`, as computed styles give them. */
export function parseColour(text: string): Rgba | null {
	let colour = parsed.get(text);
	if (colour === undefined) {
		if (parsed.size > 1000) parsed.clear();
		parsed.set(text, (colour = readColour(text)));
	}
	return colour;
}

function readColour(text: string): Rgba | null {
	const match = /^(rgba?\(|color\(srgb )([^)]*)\)$/.exec(text.trim());
	if (!match) return null;
	const parts = match[2]!.split(/[\s,/]+/).filter(Boolean).map(Number);
	if (parts.length < 3 || parts.some(Number.isNaN)) return null;
	const scale = match[1]!.startsWith('color') ? 255 : 1;
	const [r, g, b, a = 1] = parts;
	return [r! * scale, g! * scale, b! * scale, a];
}

/** In a frame many nodes and edges ask for the same mixture. */
const mixed = new Map<string, string>();

/** The colour a share `t` of the way from one to the other. */
export function mix(from: string, to: string, t: number): string {
	const key = `${from}|${to}|${t}`;
	let colour = mixed.get(key);
	if (colour === undefined) {
		if (mixed.size > 1000) mixed.clear();
		mixed.set(key, (colour = blend(from, to, t)));
	}
	return colour;
}

function blend(from: string, to: string, t: number): string {
	const a = parseColour(from);
	const b = parseColour(to);
	if (!a || !b) return t < 0.5 ? from : to;
	const [r, g, bl, alpha] = a.map((value, i) => lerp(value, b[i]!, clamp(t)));
	const channels = `${Math.round(r!)}, ${Math.round(g!)}, ${Math.round(bl!)}`;
	return alpha! >= 1 ? `rgb(${channels})` : `rgba(${channels}, ${+alpha!.toFixed(3)})`;
}

/** WCAG relative luminance. */
const luminance = ([r, g, b]: Rgba) => {
	const [lr, lg, lb] = [r, g, b].map((byte) => {
		const c = byte / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
};

/** The WCAG contrast of two colours, 1 to 21; null if either cannot be read. */
export function contrast(one: string, other: string): number | null {
	const a = parseColour(one);
	const b = parseColour(other);
	if (!a || !b) return null;
	const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (high! + 0.05) / (low! + 0.05);
}

/**
 * The colour, lightened or darkened only as far as it takes to stand out from the
 * background by `least`.
 */
export function readable(colour: string, background: string, least = 3): string {
	const now = contrast(colour, background);
	if (now === null || now >= least) return colour;
	const white = 'rgb(255, 255, 255)';
	const black = 'rgb(0, 0, 0)';
	const toward =
		contrast(white, background)! > contrast(black, background)! ? white : black;
	let low = 0;
	let high = 1;
	for (let i = 0; i < 12; i++) {
		const middle = (low + high) / 2;
		if (contrast(mix(colour, toward, middle), background)! < least) low = middle;
		else high = middle;
	}
	return mix(colour, toward, high);
}

/** The sRGB bytes a colour paints, or null if it is not a colour. */
export type Paint = (colour: string) => ArrayLike<number> | null;

/**
 * Any CSS colour as `rgb()` or `rgba()`, the only forms besides hex that the
 * renderer reads; it draws anything else black.
 */
export function normaliseColour(raw: string, fallback: string, paint: Paint): string {
	const bytes = paint(raw.trim());
	if (!bytes) return fallback;
	const [r, g, b, a] = [bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!];
	return a === 255
		? `rgb(${r}, ${g}, ${b})`
		: `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
}

/**
 * A value that approaches its goal exponentially. It depends on the time passed
 * only, so it moves the same at 60 and 120 frames a second.
 */
export class Approach {
	goal: number;
	private current: number;
	private at = 0;
	private tau = 0;

	constructor(value = 0) {
		this.current = this.goal = value;
	}

	/** Heads for `goal` from wherever it is. A `tau` of 0 is there at once. */
	to(goal: number, now: number, tau: number): void {
		this.value(now);
		this.goal = goal;
		this.tau = tau;
		this.at = now;
	}

	value(now: number): number {
		const passed = Math.max(now - this.at, 0);
		this.at = Math.max(now, this.at);
		const share = this.tau > 0 ? 1 - Math.exp(-passed / this.tau) : 1;
		this.current += (this.goal - this.current) * share;
		if (Math.abs(this.goal - this.current) < SETTLED) this.current = this.goal;
		return this.current;
	}

	done(now: number): boolean {
		return this.value(now) === this.goal;
	}
}

/** A value between 0 and 1 that eases towards a target, from wherever it is. */
export class Tween {
	private from: number;
	private target: number;
	private start = 0;
	private length = 0;

	constructor(value = 0) {
		this.from = this.target = value;
	}

	get goal(): number {
		return this.target;
	}

	/** `ms` is the time for the whole range; a shorter distance takes less. */
	to(target: number, now: number, ms: number): void {
		this.from = this.value(now);
		this.target = target;
		this.start = now;
		this.length = ms * Math.abs(target - this.from);
	}

	value(now: number): number {
		if (this.done(now)) return this.target;
		return lerp(this.from, this.target, easeOut((now - this.start) / this.length));
	}

	done(now: number): boolean {
		return now - this.start >= this.length;
	}
}

/**
 * The hover: a weight from 0 to 1 for each node that is or was lately hovered.
 * Moving from one node to another lets the first go while the second comes in,
 * each from where it is, so nothing snaps.
 */
export class Hover {
	private layers = new Map<string, Approach>();
	/** The node hovered now. */
	current: string | null = null;

	/**
	 * Every weight approaches at the same rate, so whatever is made of them does
	 * too, each from where it is.
	 */
	to(node: string | null, now: number, tau: number): void {
		this.current = node;
		for (const [key, weight] of this.layers) if (key !== node) weight.to(0, now, tau);
		if (node === null) return;
		let weight = this.layers.get(node);
		if (!weight) this.layers.set(node, (weight = new Approach()));
		weight.to(1, now, tau);
	}

	/** Each node with its weight; those that have faded away are dropped. */
	weights(now: number): [node: string, weight: number][] {
		const weights: [string, number][] = [];
		for (const [key, weight] of this.layers) {
			const value = weight.value(now);
			if (weight.goal === 0 && value === 0) this.layers.delete(key);
			else weights.push([key, value]);
		}
		return weights;
	}

	get idle(): boolean {
		return this.layers.size === 0;
	}

	done(now: number): boolean {
		return [...this.layers.values()].every((weight) => weight.done(now));
	}

	/** Drops what `lit` holds for layers that have faded away. */
	prune(lit: Map<string, unknown>, now: number): void {
		this.weights(now);
		for (const key of lit.keys()) if (!this.layers.has(key)) lit.delete(key);
	}

	/** Forgets nodes that are gone. */
	keep(has: (node: string) => boolean): void {
		for (const key of this.layers.keys()) if (!has(key)) this.layers.delete(key);
		if (this.current !== null && !has(this.current)) this.current = null;
	}
}

/** How a node or edge stands in the hover, each from 0 to 1. */
export interface Stance {
	/** It is the hovered node. */
	focus: number;
	/** It belongs to what is hovered: the node, a neighbour, an edge of it. */
	member: number;
	/** Something is hovered and it is no part of it. */
	faded: number;
}

export function stance(
	weights: [node: string, weight: number][],
	isFocus: (node: string) => boolean,
	isMember: (node: string) => boolean,
): Stance {
	let all = 0;
	let focus = 0;
	let member = 0;
	for (const [node, weight] of weights) {
		all += weight;
		if (isFocus(node)) focus += weight;
		if (isMember(node)) member += weight;
	}
	member = Math.min(member, 1);
	return { focus: Math.min(focus, 1), member, faded: Math.min(all, 1) - member };
}

/**
 * How visible labels are at a zoom, as in the core graph: a ramp over one octave.
 * `scale` is 1 at the fitted view and 2 when zoomed in twice as far.
 */
export const textAlpha = (scale: number, multiplier = TEXT_FADE_MULTIPLIER) =>
	clamp(1 + Math.log2(scale) - multiplier);

/** How opaque arrowheads are at a zoom, as in the core graph. */
export const arrowAlpha = (scale: number) => Math.min(Math.max(scale - 0.3, 0), 0.5);

/** The hovered name shows at any zoom; `opacity` is what fading leaves of it. */
export const labelAlpha = (scale: number, focus: number, opacity: number) =>
	Math.max(textAlpha(scale), focus) * opacity;

/**
 * Whether colours must be asked for again: while something is fading, once after,
 * and whenever the target changes, which with no duration is the only sign.
 */
export class Redraw {
	private active = false;
	private target = '';

	due(active: boolean, target: string): boolean {
		const due = active || this.active || target !== this.target;
		this.active = active;
		this.target = target;
		return due;
	}
}

/** One press on the graph, up to its release: a click, a drag, or neither. */
export class Gesture {
	/** The node being dragged or about to be; null once the drag has ended. */
	node: string | null = null;
	/** Where the press was. */
	from = { x: 0, y: 0 };
	private held = false;
	private moved = false;

	press(node: string | null, at: { x: number; y: number }): void {
		this.node = node;
		this.from = at;
		this.held = node !== null;
		this.moved = false;
	}

	/**
	 * `free`: not ours, so the camera may pan. `held`: on a node but nothing to
	 * move. `start` and `drag`: move the node. All but `free` keep the camera still.
	 */
	move(at: { x: number; y: number }): 'free' | 'held' | 'start' | 'drag' {
		if (!this.held) return 'free';
		if (this.node === null) return 'held';
		if (this.moved) return 'drag';
		if (!isDrag(this.from, at)) return 'held';
		this.moved = true;
		return 'start';
	}

	/** Ends a drag while the button may still be down. Returns the node, if it moved. */
	cancel(): string | null {
		const node = this.moved ? this.node : null;
		this.node = null;
		return node;
	}

	release(): string | null {
		this.held = false;
		return this.cancel();
	}

	/**
	 * A drag ends with a click too. `detail` is the browser's click count, above 1
	 * for the rest of a double-click, which must not open the note again.
	 */
	opens(detail: number): boolean {
		return !this.moved && detail <= 1;
	}
}

/**
 * Asks for animation frames only while there is something to animate, so that a
 * still graph costs nothing.
 */
export class FrameLoop {
	private handle: number | null = null;
	private stopped = false;
	/** Frames run so far. */
	frames = 0;

	constructor(
		private request: (callback: () => void) => number,
		private cancel: (handle: number) => void,
		/** Draws one frame and says whether another is needed. */
		private step: () => boolean,
	) {}

	get running(): boolean {
		return this.handle !== null;
	}

	start(): void {
		if (this.stopped || this.handle !== null) return;
		this.handle = this.request(() => {
			this.handle = null;
			this.frames++;
			if (this.step()) this.start();
		});
	}

	/** For good. */
	stop(): void {
		this.stopped = true;
		if (this.handle !== null) this.cancel(this.handle);
		this.handle = null;
	}
}

export const isDrag = (
	from: { x: number; y: number },
	to: { x: number; y: number },
	threshold = DRAG_THRESHOLD,
) => Math.hypot(to.x - from.x, to.y - from.y) >= threshold;

/** The core graph's smallest node, in its units: device pixels at its scale 1. */
const CORE_RADIUS = 8;
/** Beyond these, nodes and names would be too small or too large to be of use. */
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;

/**
 * A node's radius in core units. Core gives 8, and 9.95 for ten links, which
 * this follows; beyond two observed points it is a guess, so it is kept modest.
 */
export function nodeSize(degree: number): number {
	return Math.min(Math.max(3 * Math.sqrt(degree + 1), CORE_RADIUS), 2 * CORE_RADIUS);
}

/**
 * The core graph's scale for a picture drawn here: device pixels to a world unit.
 * `pxPerUnit` is CSS pixels to a unit; a single node, with no extent, is at 1.
 */
export function coreScale(pxPerUnit: number, pixelRatio: number): number {
	const scale = pxPerUnit * pixelRatio;
	return scale > 0 ? Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE) : 1;
}

/**
 * The scale of a fitted view in a pane of this size, or null with no size to go by.
 * sigma keeps `padding` free on every side; with no room left inside it there is
 * nothing to measure, and nodes are drawn as at core's scale 1.
 */
export function paneScale(
	width: number,
	height: number,
	padding: number,
	measure: () => number,
): number | null {
	if (width <= 1 || height <= 1) return null;
	return Math.min(width, height) <= 2 * padding ? 1 : measure();
}

/** Live layout ticks come at core's rate, whatever the display shows. */
const STEP_MS = 1000 / 50;
/** After a long pause, carry on rather than catch up. */
const MAX_STEPS = 4;

/** How many layout steps are due, so that it settles alike at any frame rate. */
export class Ticks {
	private at: number | null = null;
	private owed = 0;

	reset(): void {
		this.at = null;
		this.owed = 0;
	}

	take(now: number): number {
		this.owed += this.at === null ? 1 : (now - this.at) / STEP_MS;
		this.at = now;
		// Rounded, not floored: frames a hair early must not skip a step.
		const due = Math.round(this.owed);
		this.owed = due > MAX_STEPS ? 0 : this.owed - due;
		return Math.min(due, MAX_STEPS);
	}
}

/** The part of the graph a view is framed on. */
export interface Extent {
	x: [number, number];
	y: [number, number];
}

/** How often the framing takes a new aim, and how it eases there. */
const REFRAME_MS = 250;
const FRAME_TAU_MS = 200;

/** `extent`, widened about its centre to span at least `width` by `height`. */
function atLeast({ x, y }: Extent, width: number, height: number): Extent {
	const widen = ([low, high]: [number, number], least: number): [number, number] => {
		const more = Math.max(least - (high - low), 0) / 2;
		return [low - more, high + more];
	};
	return { x: widen(x, width), y: widen(y, height) };
}

/** Eases the framing after a graph that is still spreading out. */
export class Framing {
	private box: Extent | null = null;
	private goal: Extent | null = null;
	private at = 0;
	private aimed = 0;
	private last = false;

	/**
	 * The box to show now. While the graph moves it is never smaller than `least`;
	 * `null` says it has come to rest, and `done` that the box is all but there.
	 * `snap` jumps to each new aim.
	 */
	step(
		now: number,
		extent: () => Extent,
		least: [number, number] | null,
		snap = false,
	): { box: Extent; aimed: boolean; done: boolean } {
		const rest = least === null;
		const aim = !this.goal || (rest ? !this.last : now - this.aimed >= REFRAME_MS);
		if (aim) {
			this.goal = rest ? extent() : atLeast(extent(), ...least);
			this.aimed = now;
			this.last = rest;
		}
		const goal = this.goal!;
		const share = snap || !this.box ? 1 : 1 - Math.exp(-(now - this.at) / FRAME_TAU_MS);
		this.at = now;
		const from = this.box ?? goal;
		const ease = (axis: 'x' | 'y'): [number, number] => [
			lerp(from[axis][0], goal[axis][0], share),
			lerp(from[axis][1], goal[axis][1], share),
		];
		const box = (this.box = { x: ease('x'), y: ease('y') });
		const span = Math.max(goal.x[1] - goal.x[0], goal.y[1] - goal.y[0]);
		const off = (axis: 'x' | 'y') =>
			Math.max(...[0, 1].map((i) => Math.abs(box[axis][i]! - goal[axis][i]!)));
		return { box, aimed: aim, done: rest && Math.max(off('x'), off('y')) <= span / 500 };
	}
}

/** Follows a press wherever the pointer goes, until the returned function is called. */
export function followPointer(
	target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
	move: (event: MouseEvent) => void,
	up: () => void,
): () => void {
	target.addEventListener('mousemove', move);
	target.addEventListener('mouseup', up);
	return () => {
		target.removeEventListener('mousemove', move);
		target.removeEventListener('mouseup', up);
	};
}

/** Tells a view's first real size, when it is framed, from later changes. */
export class Sizing {
	private seen = '';
	private framed = false;

	reset(): void {
		this.seen = '';
		this.framed = false;
	}

	/** A view in a background tab has no size, or next to none. */
	update(width: number, height: number): 'none' | 'first' | 'resize' {
		const size = width > 1 && height > 1 ? `${width} ${height}` : '';
		const changed = size !== this.seen;
		this.seen = size;
		if (!changed || size === '') return 'none';
		if (this.framed) return 'resize';
		this.framed = true;
		return 'first';
	}
}
