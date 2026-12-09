// Properties of the generated SVG files themselves: what GitHub will accept in
// an <img>, what stays consistent across themes, and the tells that make a
// banner look machine-made. These run without a browser.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNERS, buildBanner } from '../scripts/banner/index.mjs';
import { THEMES } from '../scripts/theme.mjs';

const KB = 1024;
const hexes = (s) => [...s.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase());

test('there are three banner variations to choose from', () => {
  assert.deepEqual([...BANNERS].sort(), ['mission', 'slam', 'xdrive']);
});

for (const id of BANNERS) {
  describe(`banner "${id}"`, () => {
    const dark = buildBanner(id, 'dark');
    const light = buildBanner(id, 'light');

    test('builds the same bytes every time (no unseeded randomness to churn git diffs)', () => {
      assert.equal(buildBanner(id, 'dark'), dark);
    });

    test('dark and light versions differ only in colour', () => {
      const tokenize = (svg, theme) => {
        const byHex = Object.fromEntries(Object.entries(THEMES[theme]).map(([k, v]) => [v.toLowerCase(), `{${k}}`]));
        return svg.replace(/#[0-9a-fA-F]{6}\b/g, (h) => byHex[h.toLowerCase()] ?? h);
      };
      assert.equal(tokenize(dark, 'dark'), tokenize(light, 'light'));
    });

    for (const [theme, svg] of [['dark', dark], ['light', light]]) {
      test(`${theme}: paints only with the palette`, () => {
        const palette = new Set(Object.values(THEMES[theme]).map((c) => c.toLowerCase()));
        const stray = [...new Set(hexes(svg))].filter((h) => !palette.has(h));
        assert.deepEqual(stray, []);
        // fill="freeze" is SMIL's "hold the last frame" mode, not a colour.
        const named = [...svg.matchAll(/\b(?:fill|stroke)="(?!#|none\b|url\(|freeze\b|remove\b)([^"]+)"/g)].map((m) => m[1]);
        assert.deepEqual(named, [], 'colours must come from the palette, not CSS names');
      });
    }

    test('is self-contained, so GitHub can serve it inside an <img>', () => {
      assert.doesNotMatch(dark, /<script|<foreignObject|<image\b|@import|url\(\s*['"]?https?:/i);
      const links = [...dark.matchAll(/(?:href|src)="([^"#][^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(links, []);
    });

    test('has none of the generic-animation tells', () => {
      assert.doesNotMatch(dark, /<(?:linear|radial)Gradient/, 'no gradients');
      assert.doesNotMatch(dark, /<filter|filter=|drop-shadow|feGaussianBlur/, 'no glows or blurs');
      assert.doesNotMatch(dark, /rotate="auto"/, 'a robot turns on its own axis, it does not glide along a tangent');
      assert.doesNotMatch(dark, /monospace|Courier|Consolas|Menlo/i, 'no monospace costume');
      assert.doesNotMatch(dark, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'no emoji');
      for (const [, list] of dark.matchAll(/keySplines="([^"]+)"/g)) {
        for (const spline of list.split(';')) {
          const [, y1, , y2] = spline.trim().split(/[\s,]+/).map(Number);
          assert.ok(y1 >= 0 && y1 <= 1 && y2 >= 0 && y2 <= 1, `no bounce or elastic easing: ${spline}`);
        }
      }
    });

    test('stays light enough to load with the profile page', () => {
      assert.ok(Buffer.byteLength(dark) < 170 * KB, `${(Buffer.byteLength(dark) / KB).toFixed(0)} KB`);
      const animations = dark.match(/<(?:animate|animateTransform|animateMotion|set)\b/g)?.length ?? 0;
      assert.ok(animations <= 1100, `${animations} animation elements`);
    });

    test('names the person in its accessible title', () => {
      assert.match(dark, /<title>[^<]*Bernardo Fernandes[^<]*<\/title>/);
      assert.match(dark, /role="img"/);
    });
  });
}
