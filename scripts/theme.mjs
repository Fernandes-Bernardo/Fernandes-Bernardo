// Shared look for every SVG this repo draws. Each image ships in a dark and a
// light version; the README picks one with <picture> so it follows GitHub's theme.

export const USER = 'Fernandes-Bernardo';

export const THEMES = {
  dark: {
    ground: '#10161d',
    surface: '#18212b',
    surface2: '#222d39',
    ink: '#e8edf2',
    muted: '#93a0ae',
    faint: '#3a4756',
    accent: '#f2a93b',
  },
  light: {
    ground: '#eef1f4',
    surface: '#e1e6ec',
    surface2: '#d2d9e1',
    ink: '#131a22',
    muted: '#56616e',
    faint: '#b4bec9',
    accent: '#a85a00',
  },
};

export const FONT =
  "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function svg({ w, h, title, body, t, attrs = {}, css = '' }) {
  const data = Object.entries(attrs)
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}"${data}>
<title>${esc(title)}</title>
<style>
  text { font-family: ${FONT}; fill: ${t.ink}; }
  .muted { fill: ${t.muted}; }
  .accent { fill: ${t.accent}; }
  .num { font-variant-numeric: tabular-nums; }${css}
  .still { display: none; }
  @media (prefers-reduced-motion: reduce) { .move { display: none; } .still { display: inline; } }
</style>
<rect width="${w}" height="${h}" fill="${t.ground}"/>
${body}
</svg>
`;
}
