'use strict';
const Canvas = require('./Canvas');
const Renderer = require('./Renderer');
const LabelBuffer = require('./LabelBuffer');
const config = require('./config');

function draw(label) {
  const renderer = Object.create(Renderer.prototype);
  renderer.canvas = new Canvas(160, 40);
  renderer.labelBuffer = new LabelBuffer();
  renderer._seen = {};
  renderer.width = 160;
  renderer.height = 40;

  const feature = {
    style: {type: 'symbol'},
    label,
    layer: 'place_label',
    color: 7,
    points: [{x: 60, y: 12}],
  };
  renderer._drawFeature({zoom: 10, position: {x: 0, y: 0}}, feature, 1);
  expect(feature.label).toBe(label);
  return renderer.canvas.frame().replace(/\x1b\[[0-9;]*m/g, ''); // eslint-disable-line no-control-regex
}

describe('visual RTL map labels', () => {
  afterEach(() => {
    config.visualRtl = false;
  });

  test('preserves logical order by default', () => {
    expect(draw('\u062a\u0647\u0631\u0627\u0646')).toContain('\u062a\u0647\u0631\u0627\u0646');
  });

  // The optional shaper supports Node 18 and up.
  if (Number(process.versions.node.split('.')[0]) >= 18) {
    test('shapes and reorders Persian text before drawing', () => {
      config.visualRtl = true;
      expect(draw('\u062a\u0647\u0631\u0627\u0646')).toContain('\ufee5\ufe8d\ufeae\ufeec\ufe97');
      expect(draw('\u067e\u0698\u0648\u0647\u0634\u06af\u0627\u0647')).toContain('\ufee9\ufe8e\ufb95\ufeb8\ufeeb\ufeed\ufb8b\ufb58');
    });

    test('preserves the order of numbers and English', () => {
      config.visualRtl = true;
      expect(draw('\u062e\u06cc\u0627\u0628\u0627\u0646 12')).toContain('12 \ufee5\ufe8e\ufe91\ufe8e\ufbff\ufea7');
      expect(draw('University')).toContain('University');
    });
  }
});
