/**
 * The layout forces, as the core graph has them. See docs/API-NOTES.md, "Forces
 * calibration". Positions are in core's world units.
 */
import {
	forceCollide,
	forceLink,
	forceManyBody,
	forceSimulation,
	forceX,
	forceY,
	Simulation,
} from 'd3-force';

/** Slider positions, as `graph.json` holds them, not the forces themselves. */
export interface Forces {
	centerStrength: number;
	repelStrength: number;
	linkStrength: number;
	linkDistance: number;
}

export type ForceKey = keyof Forces;

/** The sliders with core's ranges, steps and defaults. */
export const SLIDERS: readonly {
	key: ForceKey;
	name: string;
	min: number;
	max: number;
	/** What an arrow key moves by. */
	step: number;
	initial: number;
	digits: number;
}[] = [
	{
		key: 'centerStrength',
		name: 'Center force',
		min: 0,
		max: 1,
		step: 0.01,
		initial: 0.518713248970312,
		digits: 2,
	},
	{
		key: 'repelStrength',
		name: 'Repel force',
		min: 0,
		max: 20,
		step: 0.1,
		initial: 10,
		digits: 2,
	},
	{ key: 'linkStrength', name: 'Link force', min: 0, max: 1, step: 0.01, initial: 1, digits: 2 },
	{
		key: 'linkDistance',
		name: 'Link distance',
		min: 30,
		max: 500,
		step: 1,
		initial: 250,
		digits: 0,
	},
];

/** Ours from the saved values: defaults where there are none, kept in range. */
export function readForces(get: (key: string) => unknown): Forces {
	return Object.fromEntries(
		SLIDERS.map(({ key, min, max, initial }) => {
			const value = get(key);
			const number = typeof value === 'number' && Number.isFinite(value) ? value : initial;
			return [key, Math.min(Math.max(number, min), max)];
		}),
	) as unknown as Forces;
}

export const DEFAULT_FORCES: Forces = readForces(() => undefined);

export const sameForces = (a: Forces, b: Forces) => SLIDERS.every(({ key }) => a[key] === b[key]);

/** How long the sliders must rest before their values are written. */
export const SAVE_MS = 300;

/**
 * Holds slider values back until they rest, so that a drag does not rewrite the
 * base file over and over.
 */
export class Saver {
	private readonly pending = new Map<string, number>();
	private timer: number | null = null;

	constructor(
		private write: (key: ForceKey, value: number) => void,
		private later: (callback: () => void) => number,
		private cancel: (timer: number) => void,
	) {}

	set(key: ForceKey, value: number): void {
		this.pending.set(key, value);
		if (this.timer !== null) this.cancel(this.timer);
		this.timer = this.later(() => this.flush());
	}

	/** Saved values, with those still to be written laid over them. */
	over(get: (key: string) => unknown): (key: string) => unknown {
		return (key) => this.pending.get(key) ?? get(key);
	}

	/** Writes what is waiting, now. */
	flush(): void {
		if (this.timer !== null) this.cancel(this.timer);
		this.timer = null;
		for (const [key, value] of this.pending) this.write(key as ForceKey, value);
		this.pending.clear();
	}
}

/** Core's curve for the centre and link sliders: 0 to 0, about 0.52 to 0.1, 1 to 1. */
export const curve = (slider: number) => (0.01 ** (1 - slider) - 0.01) / 0.99;

/** Many-body strength: the cube of the slider, never weaker than 1. */
export const repulsion = (slider: number) => -Math.max(slider ** 3, 1);

/** Alpha after a slider moves or a node is taken. */
export const REHEAT = 0.3;
/** d3's defaults, which are core's too. */
const ALPHA_MIN = 0.001;
const ALPHA_DECAY = 1 - ALPHA_MIN ** (1 / 300);
const REPEL_MIN_DISTANCE = 30;
const COLLIDE_RADIUS = 60;
const COLLIDE_STRENGTH = 0.5;

/** Ticks for a layout from scratch: fewer for big graphs, to keep the wait short. */
export const settleTicks = (order: number) =>
	order <= 1000 ? 300 : Math.max(Math.round(3e5 / order), 60);

/**
 * Work that can be cut into pieces: each call goes on until `over` says time is up,
 * and returns true once all is done. How it is cut up does not change the result.
 */
export type Work = (over: () => boolean) => boolean;

/** Long enough to get somewhere, short enough to leave the frame to others. */
const SLICE_MS = 8;

/** Does work in slices, one a frame, so that input is never held up for long. */
export class Chunks {
	private handle: number | null = null;

	constructor(
		private request: (callback: () => void) => number,
		private drop: (handle: number) => void,
		private now: () => number,
	) {}

	get running(): boolean {
		return this.handle !== null;
	}

	/**
	 * The first slice is done at once; small work needs no other. A slice that throws
	 * is the last.
	 */
	run(work: Work, done: () => void, failed: (error: unknown) => void): void {
		this.cancel();
		const slice = () => {
			this.handle = null;
			const end = this.now() + SLICE_MS;
			try {
				if (work(() => this.now() >= end)) done();
				else this.handle = this.request(slice);
			} catch (error) {
				failed(error);
			}
		};
		slice();
	}

	cancel(): void {
		if (this.handle !== null) this.drop(this.handle);
		this.handle = null;
	}
}

export interface Body {
	key: string;
	x?: number;
	y?: number;
	vx?: number;
	vy?: number;
	fx?: number | null;
	fy?: number | null;
}

interface Spring {
	source: string | Body;
	target: string | Body;
	/** Core's share for a link: less between well-connected notes. */
	share: number;
}

/**
 * A d3 simulation that only moves when told to. Its random numbers are d3's own
 * seeded generator, so the same nodes in the same order move the same way.
 */
export class Physics {
	private readonly bodies = new Map<string, Body>();
	private readonly simulation: Simulation<Body, undefined>;
	private readonly springs: Spring[];

	/** Ticks left of a layout from the start. */
	private left = 0;

	/** Nodes without a position get d3's spiral. */
	constructor(
		nodes: Body[],
		links: { source: string; target: string }[],
		forces: Forces,
	) {
		const degree = new Map<string, number>();
		for (const { source, target } of links) {
			degree.set(source, (degree.get(source) ?? 0) + 1);
			degree.set(target, (degree.get(target) ?? 0) + 1);
		}
		this.springs = links.map(({ source, target }) => ({
			source,
			target,
			share: 1 / Math.min(degree.get(source)!, degree.get(target)!),
		}));
		for (const node of nodes) this.bodies.set(node.key, { ...node });
		this.simulation = forceSimulation([...this.bodies.values()])
			// Its own timer would tick apart from our frames.
			.stop()
			.force('x', forceX<Body>(0))
			.force('y', forceY<Body>(0))
			.force('charge', forceManyBody<Body>().distanceMin(REPEL_MIN_DISTANCE))
			.force('link', forceLink<Body, Spring>(this.springs).id(({ key }) => key))
			.force('collide', forceCollide<Body>(COLLIDE_RADIUS).strength(COLLIDE_STRENGTH))
			.alpha(0);
		this.set(forces);
	}

	set({ centerStrength, repelStrength, linkStrength, linkDistance }: Forces): void {
		const centre = curve(centerStrength);
		const link = curve(linkStrength);
		const force = <T>(name: string) => this.simulation.force(name) as unknown as T;
		force<ReturnType<typeof forceX>>('x').strength(centre);
		force<ReturnType<typeof forceY>>('y').strength(centre);
		force<ReturnType<typeof forceManyBody>>('charge').strength(repulsion(repelStrength));
		force<ReturnType<typeof forceLink<Body, Spring>>>('link')
			.distance(linkDistance)
			.strength((spring) => link * spring.share);
	}

	get alpha(): number {
		return this.simulation.alpha();
	}

	/** Whether there is movement to come. */
	get running(): boolean {
		return (
			this.opening ||
			this.alpha >= ALPHA_MIN ||
			this.simulation.alphaTarget() >= ALPHA_MIN
		);
	}

	/** Whether a layout from the start is under way, not yet disturbed. */
	get opening(): boolean {
		return this.left > 0;
	}

	reheat(): void {
		// From here on it is live motion, which cools as d3 does.
		if (this.opening) {
			this.left = 0;
			this.simulation.alphaDecay(ALPHA_DECAY);
		}
		this.simulation.alpha(Math.max(this.alpha, REHEAT));
	}

	/**
	 * Runs as many ticks as asked, fewer if `over` says time is up, or until it
	 * comes to rest, which ends any pins.
	 */
	step(ticks: number, over: () => boolean = () => false): void {
		for (let i = 0; i < ticks && this.running; i++) {
			this.tick();
			if (over()) break;
		}
		if (!this.running) this.unfix();
	}

	private tick(): void {
		this.simulation.tick();
		if (this.left > 0 && --this.left === 0) {
			this.simulation.alphaDecay(ALPHA_DECAY).alpha(0);
			this.unfix();
		}
	}

	/** Lets every node move again. */
	unfix(): void {
		for (const body of this.bodies.values()) body.fx = body.fy = null;
	}

	/** From where the nodes are to rest, as the motion would take them. */
	cooling(): Work {
		this.reheat();
		return (over) => {
			while (this.running) {
				this.simulation.tick();
				if (over()) break;
			}
			return !this.running;
		};
	}

	/**
	 * A layout from the start, of so many ticks. Nodes that were fixed for it are
	 * let go when it is done. The same ticks can be taken by `step` instead.
	 */
	settling(ticks: number): Work {
		// Fewer ticks still have to cool all the way.
		const decay = ticks < 300 ? 1 - ALPHA_MIN ** (1 / ticks) : ALPHA_DECAY;
		this.simulation.alphaDecay(decay).alpha(1);
		this.left = ticks;
		return (over) => {
			while (this.opening) {
				this.tick();
				if (over()) break;
			}
			return !this.opening;
		};
	}

	/** A whole layout in one go. */
	settle(ticks: number): void {
		this.settling(ticks)(() => false);
	}

	/** Keeps a node where it is, or where it is put, whatever pulls at it. */
	fix(key: string, at?: { x: number; y: number }): void {
		const body = this.bodies.get(key);
		if (!body) return;
		const { x, y } = at ?? (body as Required<Body>);
		body.fx = body.x = x;
		body.fy = body.y = y;
	}

	/** A node is taken: it follows `fix`, and the rest stays lively around it. */
	hold(key: string, at: { x: number; y: number }): void {
		// A drag moves the graph as a whole, whatever was being held still.
		this.unfix();
		this.fix(key, at);
		this.simulation.alphaTarget(REHEAT);
		this.reheat();
	}

	/** Lets a held node go; the movement dies away. */
	release(key: string): void {
		const body = this.bodies.get(key);
		if (body) body.fx = body.fy = null;
		this.simulation.alphaTarget(0);
	}

	at(key: string): { x: number; y: number } | undefined {
		const body = this.bodies.get(key);
		return body && { x: body.x!, y: body.y! };
	}
}
