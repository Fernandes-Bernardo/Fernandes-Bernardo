// The README and the candidate layouts in modelos/ must never show a broken or
// third-party image, must read well without images, and must follow the theme.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const docs = [
  'README.md',
  ...(existsSync(new URL('modelos/', root)) ? readdirSync(new URL('modelos/', root)).filter((f) => f.endsWith('.md')).map((f) => `modelos/${f}`) : []),
];

for (const doc of docs) {
  describe(doc, () => {
    const md = readFileSync(new URL(doc, root), 'utf8');
    // Paths in the candidates are written as they will be in README.md, relative to the repo root.
    const sources = [
      ...[...md.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]),
      ...[...md.matchAll(/<source\b[^>]*\bsrcset="([^"]+)"/g)].map((m) => m[1]),
      ...[...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]),
    ];

    test('opens with the banner, which names the person in its alt text', () => {
      assert.match(md.trimStart(), /^<picture>/);
      const firstAlt = md.match(/<img\b[^>]*\balt="([^"]*)"/)?.[1] ?? '';
      assert.match(firstAlt, /Bernardo Fernandes/);
    });

    test('serves every image from this repository, so no outside service can break it', () => {
      assert.ok(sources.length > 0);
      for (const s of sources) assert.doesNotMatch(s, /^(?:https?:)?\/\//, `remote image: ${s}`);
    });

    test('points only at images that exist', () => {
      for (const s of sources) assert.ok(existsSync(new URL(s, root)), `missing: ${s}`);
    });

    test('describes every image for people who cannot see it', () => {
      for (const tag of md.match(/<img\b[^>]*>/g) ?? []) assert.match(tag, /\balt="[^"]{12,}"/, tag);
    });

    test('gives every image a dark and a light version that follow the GitHub theme', () => {
      for (const pic of md.match(/<picture>[\s\S]*?<\/picture>/g) ?? []) {
        const dark = pic.match(/<source\b[^>]*media="\(prefers-color-scheme: dark\)"[^>]*srcset="([^"]+)"/)?.[1];
        const light = pic.match(/<img\b[^>]*src="([^"]+)"/)?.[1];
        assert.ok(dark && light, `picture needs both versions:\n${pic}`);
        assert.notEqual(dark, light);
        assert.equal(dark.replace('-dark', ''), light.replace('-light', ''), 'dark and light should be the same image');
      }
      const loose = md.replace(/<picture>[\s\S]*?<\/picture>/g, '').match(/<img\b[^>]*>/g) ?? [];
      assert.deepEqual(loose, [], 'every image sits in a <picture>');
    });

    test('links only to secure addresses', () => {
      const links = [...md.matchAll(/\]\(([^)\s]+)\)|href="([^"]+)"/g)].map((m) => m[1] ?? m[2]);
      for (const l of links) assert.match(l, /^(?:https:\/\/|mailto:|#)/, l);
    });

    test('keeps headings plain: no emoji, no decoration', () => {
      for (const h of md.match(/^#{1,6} .*$/gm) ?? []) assert.doesNotMatch(h, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, h);
    });
  });
}
