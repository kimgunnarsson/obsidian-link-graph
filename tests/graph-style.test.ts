import { describe, expect, it } from 'vitest';
import { mix } from '../src/motion';
import { edgeWidth, nodeLook } from '../src/graph-style';

const colours = {
	node: 'rgb(200, 200, 200)',
	line: 'rgb(60, 60, 60)',
	text: 'rgb(255, 255, 255)',
	unresolved: 'rgb(90, 90, 90)',
	dim: 'rgb(100, 100, 100)',
	focused: 'rgb(150, 100, 250)',
	background: 'rgb(0, 0, 0)',
};

const node = { kind: 'entry', presence: 1 };

describe('edgeWidth', () => {
	it('asks for the width that looks one device pixel wide', () => {
		expect([edgeWidth(1), edgeWidth(2)]).toEqual([1.8, 0.9]);
	});
});

describe('nodeLook', () => {
	it('takes its group’s colour', () => {
		const group = { ...node, group: 'rgb(200, 0, 0)' };
		expect(nodeLook(colours, group).colour).toBe('rgb(200, 0, 0)');
	});

	it('comes in from the background', () => {
		const look = nodeLook(colours, { ...node, presence: 0.5 });
		expect(look).toEqual({
			colour: mix(colours.node, colours.background, 0.5),
			opacity: 0.5,
		});
	});

	it('dims a neighbour’s group colour as far as neighbours are dimmed', () => {
		const theme = {
			...colours,
			node: 'rgb(200, 200, 200)',
			dim: 'rgb(110, 110, 110)',
			background: 'rgb(20, 20, 20)',
		};
		const outside = { ...node, kind: 'neighbour', group: 'rgb(220, 20, 120)' };
		expect(nodeLook(theme, outside).colour).toBe('rgb(120, 20, 70)');
	});

	it('dims a group colour by half when the theme’s colours cannot be read', () => {
		const theme = { ...colours, node: 'x', background: 'rgb(0, 0, 0)' };
		const outside = { ...node, kind: 'neighbour', group: 'rgb(200, 100, 50)' };
		expect(nodeLook(theme, outside).colour).toBe('rgb(100, 50, 25)');
	});

});
