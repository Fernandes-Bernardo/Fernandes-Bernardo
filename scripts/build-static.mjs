// Draws the images that do not change on their own: the header banner (the
// CHOSEN variation) and the stack strip. Run it after editing STACK, the
// profile or a banner:
//   npm run build
// Icons are fetched from Simple Icons at build time and baked into the SVG, so
// the README never loads anything from a third party at view time.

import { writeFile, mkdir } from 'node:fs/promises';
import { THEMES, svg, esc } from './theme.mjs';
import { CHOSEN, buildBanner } from './banner/index.mjs';

const OUT = new URL('../assets/', import.meta.url);

// Edit this list to change the stack. `icon` is a Simple Icons slug.
const STACK = [
  { group: 'Robotics', items: [{ label: 'ROS 2', icon: 'ros' }] },
  {
    group: 'Backend',
    items: [
      { label: 'Java', icon: 'openjdk' },
      { label: 'Spring', icon: 'spring' },
      { label: 'PostgreSQL', icon: 'postgresql' },
    ],
  },
  {
    group: '.NET',
    items: [
      { label: 'C#', icon: 'csharp' },
      { label: '.NET', icon: 'dotnet' },
    ],
  },
  {
    group: 'Tools',
    items: [
      { label: 'Git', icon: 'git' },
      { label: 'GitHub', icon: 'github' },
    ],
  },
];

async function iconPath(slug) {
  const res = await fetch(`https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/${slug}.svg`);
  if (!res.ok) throw new Error(`icon ${slug}: HTTP ${res.status}`);
  const text = await res.text();
  const d = text.match(/<path d="([^"]+)"/);
  if (!d) throw new Error(`icon ${slug}: no path`);
  return d[1];
}

function stackStrip(t, paths) {
  const tile = 120, gap = 12, groupGap = 36, top = 56;
  const total =
    STACK.reduce((n, g) => n + g.items.length * tile + (g.items.length - 1) * gap, 0) + (STACK.length - 1) * groupGap;
  let x = (1200 - total) / 2;
  let body = '';
  for (const g of STACK) {
    body += `<text x="${x}" y="36" font-size="20" class="muted">${esc(g.group)}</text>\n`;
    for (const it of g.items) {
      const s = 48 / 24;
      body += `<rect x="${x}" y="${top}" width="${tile}" height="${tile}" fill="${t.surface}"/>
<path transform="translate(${x + (tile - 48) / 2} ${top + 20}) scale(${s})" d="${paths[it.icon]}" fill="${t.ink}"/>
<text x="${x + tile / 2}" y="${top + 102}" font-size="18" text-anchor="middle">${esc(it.label)}</text>\n`;
      x += tile + gap;
    }
    x += groupGap - gap;
  }
  const list = STACK.map((g) => `${g.group}: ${g.items.map((i) => i.label).join(', ')}`).join('. ');
  return svg({ w: 1200, h: top + tile + 8, t, body, title: `Tech stack. ${list}.` });
}

await mkdir(OUT, { recursive: true });
for (const theme of Object.keys(THEMES)) await writeFile(new URL(`banner-${theme}.svg`, OUT), buildBanner(CHOSEN, theme));
console.log(`banner written: banner-{dark,light}.svg (${CHOSEN})`);

if (!process.argv.includes('--banners-only')) {
  const slugs = [...new Set(STACK.flatMap((g) => g.items.map((i) => i.icon)))];
  const paths = Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, await iconPath(s)])));
  for (const [name, t] of Object.entries(THEMES)) await writeFile(new URL(`stack-${name}.svg`, OUT), stackStrip(t, paths));
  console.log('stack written: stack-{dark,light}.svg');
}
