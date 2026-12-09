// Builds assets/stats-{dark,light}.svg from GitHub data.
// Runs daily in .github/workflows/stats.yml. If anything fails, it exits with an
// error WITHOUT touching the existing images, so the README keeps showing the
// last good card instead of a broken one.
//
//   GITHUB_TOKEN=... node scripts/stats.mjs     (GraphQL, used by the workflow)
//   node scripts/stats.mjs                      (no token: public pages, for local previews)

import { writeFile, mkdir } from 'node:fs/promises';
import { THEMES, USER, svg, esc } from './theme.mjs';

const OUT = new URL('../assets/', import.meta.url);
// Repositories outside this account whose code is mine; they count toward languages.
const EXTRA_REPOS = ['MinersSkills/Rebuilt_2026'];
const TOKEN = process.env.GITHUB_TOKEN;
const headers = {
  'User-Agent': 'profile-readme-stats',
  Accept: 'application/vnd.github+json',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

async function json(url, init) {
  const res = await fetch(url, { headers, ...init });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function calendarFromGraphQL() {
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{
    weeks{contributionDays{date contributionCount}}}}}}`;
  const r = await json('https://api.github.com/graphql', {
    method: 'POST',
    body: JSON.stringify({ query, variables: { login: USER } }),
  });
  if (r.errors) throw new Error(JSON.stringify(r.errors));
  return r.data.user.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })),
  );
}

async function calendarFromPage() {
  const res = await fetch(`https://github.com/users/${USER}/contributions`, { headers: { 'User-Agent': headers['User-Agent'] } });
  if (!res.ok) throw new Error(`contributions page: HTTP ${res.status}`);
  const html = await res.text();
  const days = [];
  const cell = /data-date="(\d{4}-\d{2}-\d{2})" id="(contribution-day-component-[\d-]+)"/g;
  const tips = Object.fromEntries(
    [...html.matchAll(/for="(contribution-day-component-[\d-]+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]),
  );
  for (const m of html.matchAll(cell)) {
    const tip = tips[m[2]] ?? '';
    const n = tip.match(/^(\d+) contribution/);
    days.push({ date: m[1], count: n ? Number(n[1]) : 0 });
  }
  if (days.length < 300) throw new Error('contributions page: calendar not found');
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

async function languages() {
  const repos = await json(`https://api.github.com/users/${USER}/repos?per_page=100&type=owner`);
  const own = repos.filter((r) => !r.fork && !r.archived);
  const totals = {};
  const urls = [...own.map((r) => r.languages_url), ...EXTRA_REPOS.map((n) => `https://api.github.com/repos/${n}/languages`)];
  for (const url of urls) {
    const langs = await json(url);
    for (const [k, v] of Object.entries(langs)) totals[k] = (totals[k] ?? 0) + v;
  }
  const stars = own.reduce((n, r) => n + r.stargazers_count, 0);
  return { totals, repos: own.length, stars };
}

function streaks(days) {
  const today = new Date().toISOString().slice(0, 10);
  const past = days.filter((d) => d.date <= today);
  let longest = 0, run = 0;
  for (const d of past) {
    run = d.count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let i = past.length - 1;
  if (i >= 0 && past[i].count === 0) i--; // today not counted yet: keep yesterday's streak
  let current = 0;
  while (i >= 0 && past[i].count > 0) current++, i--;
  const active = past.filter((d) => d.count > 0).length;
  return { current, longest, active, total: past.reduce((n, d) => n + d.count, 0) };
}

function weeks(days) {
  const out = [];
  for (let i = 0; i < days.length; i += 7) out.push(days.slice(i, i + 7).reduce((n, d) => n + d.count, 0));
  return out.slice(-52);
}

function card(t, data) {
  const { s, wk, langs, repos, stars } = data;
  const fmt = (n) => n.toLocaleString('en-US');
  const stats = [
    [fmt(s.total), 'contributions, last year'],
    [`${s.active}`, 'active days, last year'],
    [`${s.longest} ${s.longest === 1 ? 'day' : 'days'}`, 'longest streak'],
    [`${repos}`, `public repos · ${stars} ${stars === 1 ? 'star' : 'stars'}`],
  ];
  let body = '';
  stats.forEach(([v, label], i) => {
    const x = 56 + i * 276;
    body += `<text x="${x}" y="96" font-size="56" font-weight="600" letter-spacing="-1" class="num">${esc(v)}</text>
<text x="${x + 2}" y="132" font-size="20" class="muted">${esc(label)}</text>\n`;
  });

  // Weekly contributions, last 52 weeks. The current week is the accent.
  const left = 56, right = 1144, top = 172, h = 84, g = 4;
  const bw = (right - left - g * (wk.length - 1)) / wk.length;
  const max = Math.max(1, ...wk);
  wk.forEach((v, i) => {
    const bh = v === 0 ? 3 : Math.max(6, (v / max) * h);
    const fill = i === wk.length - 1 ? t.accent : v === 0 ? t.surface : t.faint;
    body += `<rect x="${(left + i * (bw + g)).toFixed(1)}" y="${(top + h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${fill}"/>\n`;
  });
  body += `<text x="${left}" y="${top + h + 30}" font-size="18" class="muted">52 weeks ago</text>
<text x="${right}" y="${top + h + 30}" font-size="18" class="muted" text-anchor="end">this week</text>\n`;

  // Languages by code size across own repositories.
  const total = Object.values(langs).reduce((a, b) => a + b, 0) || 1;
  const sorted = Object.entries(langs).sort((a, b) => b[1] - a[1]);
  const top4 = sorted.slice(0, 4);
  const rest = sorted.slice(4).reduce((n, [, v]) => n + v, 0);
  if (rest) top4.push(['Other', rest]);
  const tones = [t.ink, t.muted, t.faint, t.surface2, t.surface];
  const ly = 316;
  let x = left;
  const barW = 1088;
  top4.forEach(([, v], i) => {
    const w = (v / total) * barW;
    body += `<rect x="${x.toFixed(1)}" y="${ly}" width="${Math.max(0, w - 3).toFixed(1)}" height="12" fill="${tones[i]}"/>\n`;
    x += w;
  });
  let lx = left;
  top4.forEach(([name, v], i) => {
    const label = `${name} ${Math.round((v / total) * 100)}%`;
    body += `<rect x="${lx}" y="${ly + 34}" width="14" height="14" fill="${tones[i]}"/>
<text x="${lx + 22}" y="${ly + 47}" font-size="20">${esc(label)}</text>\n`;
    lx += 22 + label.length * 10.6 + 30;
  });
  const updated = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  body += `<text x="${right}" y="${ly + 47}" font-size="18" class="muted" text-anchor="end">updated ${esc(updated)}</text>`;

  const title = `GitHub activity: ${stats.map(([v, l]) => `${v} ${l}`).join(', ')}. Languages: ${top4
    .map(([n, v]) => `${n} ${Math.round((v / total) * 100)}%`)
    .join(', ')}.`;
  return svg({ w: 1200, h: 396, t, body, title });
}

try {
  const days = TOKEN ? await calendarFromGraphQL() : await calendarFromPage();
  const { totals, repos, stars } = await languages();
  const data = { s: streaks(days), wk: weeks(days), langs: totals, repos, stars };
  await mkdir(OUT, { recursive: true });
  for (const [name, t] of Object.entries(THEMES)) await writeFile(new URL(`stats-${name}.svg`, OUT), card(t, data));
  console.log('stats written', data.s, { repos, stars });
} catch (err) {
  console.error('stats not updated, keeping the previous images:', err.message);
  process.exit(1);
}
