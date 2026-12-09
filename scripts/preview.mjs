// Dev helper, not part of the profile: writes preview/seek/<variant>-<theme>.html,
// one banner per page with a seek harness (?t=N freezes that moment), for
// frame-by-frame review with the svg-animation skill's seek-shot and contact-sheet.
import { mkdir, writeFile } from 'node:fs/promises';
import { BANNERS, buildBanner } from './banner/index.mjs';
import { THEMES } from './theme.mjs';

const out = new URL('../preview/', import.meta.url);
await mkdir(new URL('seek/', out), { recursive: true });

for (const id of BANNERS) {
  for (const theme of Object.keys(THEMES)) {
    await writeFile(
      new URL(`seek/${id}-${theme}.html`, out),
      `<!doctype html>
<meta charset="utf-8">
<title>${id} ${theme}</title>
<style>html,body{margin:0;background:${THEMES[theme].ground}}body{width:1200px}svg{display:block}</style>
${buildBanner(id, theme)}
<script>
  const t = new URLSearchParams(location.search).get("t");
  if (t !== null) { const svg = document.querySelector("svg"); svg.pauseAnimations(); svg.setCurrentTime(parseFloat(t)); }
  window.__ready = true;
</script>
`,
    );
  }
}
console.log('seek pages:', BANNERS.map((id) => `preview/seek/${id}-{dark,light}.html`).join(', '));
