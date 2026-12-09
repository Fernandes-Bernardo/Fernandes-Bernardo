// Minimal Chrome DevTools Protocol driver for the tests. No dependencies:
// it launches an installed Chromium-family browser headless and talks to it
// over Node's built-in WebSocket (Node 22+).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Installed Chromium-family browsers, most dependable first. */
export function browserCandidates() {
  const programFiles = process.env.PROGRAMFILES || 'C:/Program Files';
  const programFiles86 = process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)';
  const list = [
    process.env.CHROME_PATH,
    join(programFiles, 'Google/Chrome/Application/chrome.exe'),
    join(programFiles86, 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const pw = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (existsSync(pw)) {
    for (const d of readdirSync(pw).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
      list.push(join(pw, d, 'chrome-win64', 'chrome.exe'), join(pw, d, 'chrome-linux', 'chrome'));
    }
  }
  return list.filter((c) => c && existsSync(c));
}

export async function launch() {
  const errors = [];
  for (const exe of browserCandidates()) {
    try {
      return await launchWith(exe);
    } catch (e) {
      errors.push(`${exe}: ${e.message}`);
    }
  }
  throw new Error(`No Chromium could be started. Set CHROME_PATH.\n${errors.join('\n')}`);
}

async function launchWith(exe) {
  const dir = mkdtempSync(join(tmpdir(), 'readme-tests-'));
  const proc = spawn(
    exe,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${dir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('browser did not start')), 20000);
    proc.on('error', (e) => (clearTimeout(t), reject(e)));
    proc.on('exit', (c) => (clearTimeout(t), reject(new Error(`browser exited (${c}): ${buf.slice(-400)}`))));
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) clearTimeout(t), resolve(m[1]);
    });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function page({ width = 1400, height = 900, reducedMotion = false } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await s('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }],
    });
    return {
      async html(markup) {
        const { frameTree } = await s('Page.getFrameTree');
        await s('Page.setDocumentContent', { frameId: frameTree.frame.id, html: markup });
        await sleep(150);
      },
      async eval(fn, ...args) {
        const expression = `(${fn})(...${JSON.stringify(args)})`;
        const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      async screenshot(clip) {
        const { data } = await s('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
        return Buffer.from(data, 'base64');
      },
      close: () => send('Target.closeTarget', { targetId }),
    };
  }

  async function close() {
    try {
      await Promise.race([send('Browser.close'), sleep(2000)]);
    } catch {}
    try {
      ws.close();
      proc.kill();
    } catch {}
    await sleep(200);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {}
  }

  return { page, close, exe };
}
