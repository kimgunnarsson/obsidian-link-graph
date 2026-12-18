import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORCES, Forces } from '../src/forces';
import { ForcesPanel } from '../src/forces-panel';

const sliders: { change(value: number): void; value: number }[] = [];

vi.mock('obsidian', () => ({
	setIcon: () => {},
	setTooltip: () => {},
	SliderComponent: class {
		sliderEl = { setAttribute: () => {} };
		value = 0;
		change: (value: number) => void = () => {};
		constructor() {
			sliders.push(this);
		}
		setLimits() {
			return this;
		}
		setInstant() {
			return this;
		}
		onChange(callback: (value: number) => void) {
			this.change = callback;
			return this;
		}
		// As Obsidian does, which reports a value set from code too.
		setValue(value: number) {
			this.value = value;
			this.change(value);
			return this;
		}
	},
}));

/** As much of an element as the panel asks for. */
class Fake extends EventTarget {
	children: Fake[] = [];
	attributes: Record<string, string> = {};
	shown = true;
	text = '';
	constructor(
		public doc: EventTarget & { activeElement: unknown },
		options: { text?: string; attr?: Record<string, string> } = {},
	) {
		super();
		this.text = options.text ?? '';
		this.attributes = { ...options.attr };
	}
	createEl(_: string, options?: object): Fake {
		const child = new Fake(this.doc, options);
		this.children.push(child);
		return child;
	}
	createDiv(options?: object): Fake {
		return this.createEl('div', options);
	}
	createSpan(options?: object): Fake {
		return this.createEl('span', options);
	}
	setText(text: string) {
		this.text = text;
	}
	setAttribute(name: string, value: string) {
		this.attributes[name] = value;
	}
	getAttribute(name: string) {
		return this.attributes[name] ?? null;
	}
	contains(other: unknown): boolean {
		return other === this || this.children.some((child) => child.contains(other));
	}
	hide() {
		this.shown = false;
	}
	show() {
		this.shown = true;
	}
	focus() {
		this.doc.activeElement = this;
	}
}

function setUp() {
	sliders.length = 0;
	const doc = Object.assign(new EventTarget(), { activeElement: null as unknown });
	const removed = vi.spyOn(doc, 'removeEventListener');
	const root = new Fake(doc);
	const controls = root.createDiv();
	const changed = vi.fn<(forces: Forces) => void>();
	const closed = vi.fn();
	const panel = new ForcesPanel(root as never, controls as never, changed, closed);
	const button = controls.children[0]!;
	const box = root.children[1]!;
	const reset = box.children.at(-1)!;
	const press = (target: Fake) => target.dispatchEvent(new Event('click'));
	const down = (target: unknown) => {
		const event = new Event('pointerdown');
		Object.defineProperty(event, 'target', { value: target });
		doc.dispatchEvent(event);
	};
	return { panel, button, box, reset, changed, closed, press, down, removed, doc };
}

describe('ForcesPanel', () => {
	it('names its panel, and toggles aria-expanded', () => {
		const { button, box, press } = setUp();
		expect(button.attributes['aria-controls']).toBe(box.attributes.id);
		expect([button.attributes['aria-expanded'], box.shown]).toEqual(['false', false]);
		press(button);
		expect([button.attributes['aria-expanded'], box.shown]).toEqual(['true', true]);
		press(button);
		expect([button.attributes['aria-expanded'], box.shown]).toEqual(['false', false]);
	});

	it('shows values without reporting them as changes', () => {
		const { panel, changed } = setUp();
		panel.show({ ...DEFAULT_FORCES, linkDistance: 90 });
		expect(sliders[3]!.value).toBe(90);
		expect(changed).not.toHaveBeenCalled();
	});

	it('reports a moved slider, and restores the defaults', () => {
		const { panel, reset, changed, press } = setUp();
		panel.show(DEFAULT_FORCES);
		sliders[1]!.change(4);
		expect(changed).toHaveBeenLastCalledWith({ ...DEFAULT_FORCES, repelStrength: 4 });
		press(reset);
		expect(changed).toHaveBeenLastCalledWith(DEFAULT_FORCES);
		expect(changed).toHaveBeenCalledTimes(2);
		expect(sliders[1]!.value).toBe(10);
	});

	it('closes on a press outside, not inside', () => {
		const { panel, button, box, press, down, doc } = setUp();
		press(button);
		down(box.children[0]);
		expect(panel.isOpen).toBe(true);
		doc.activeElement = box.children[0];
		down({});
		expect(panel.isOpen).toBe(false);
		// The focus is not lost with the panel.
		expect(doc.activeElement).toBe(button);
	});

	it('says when it closes, and only then', () => {
		const { panel, button, closed, press, down } = setUp();
		panel.close();
		expect(closed).not.toHaveBeenCalled();
		press(button);
		press(button);
		press(button);
		down({});
		expect(closed).toHaveBeenCalledTimes(2);
	});

	it('stops listening when destroyed', () => {
		const { panel, button, press, down, removed } = setUp();
		press(button);
		panel.destroy();
		expect(removed).toHaveBeenCalledWith('pointerdown', expect.any(Function), { capture: true });
		down({});
		expect(panel.isOpen).toBe(true);
	});
});
