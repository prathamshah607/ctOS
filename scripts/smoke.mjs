#!/usr/bin/env node
// Boots the site in headless Chrome (via the DevTools protocol) and fails on CSP violations, script errors,
// a map worker that cannot load, or missing UI. By default map tiles are NOT required to load; this checks the app
// itself starts. With --tiles (or SMOKE_TILES=1) it also requires every Overture theme's archive to answer for the
// release in app.js, and real tile data for base and divisions, with no map error: the weekly refresh uses this to
// prove a new release works before shipping it.
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const requireTiles = process.argv.includes('--tiles') || process.env.SMOKE_TILES === '1';
const release = fs.readFileSync(path.join(root, 'app.js'), 'utf8').match(/^const VETTED_RELEASE = '([^']+)';$/m)?.[1];
const THEMES = ['base', 'buildings', 'transportation', 'divisions', 'places', 'addresses'];
const tileHits = new Map(); // theme -> count of successful responses for the vetted release
const otherReleases = new Set();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.ttf': 'font/ttf' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = process.env.SMOKE_URL || `http://127.0.0.1:${server.address().port}/`; // SMOKE_URL=https://... tests a deployed site
const bin = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].find(name => spawnSync(name, ['--version']).status === 0);
if (!bin) { console.error('No Chrome found'); process.exit(2); }

const port = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ctos-smoke-'));
const chrome = spawn(bin, ['--headless=new', '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--no-first-run', '--disable-background-networking', '--disable-sync', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { chrome.kill('SIGKILL'); server.close(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp dir; the OS cleans it */ } };
const watchdog = setTimeout(() => { console.error('Smoke test timed out'); cleanup(); process.exit(1); }, 90000);

let target;
for (let attempt = 0; attempt < 60 && !target; attempt++) {
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { /* not up yet */ }
  if (!target) await new Promise(resolve => setTimeout(resolve, 250));
}
if (!target) { console.error('Chrome did not start'); cleanup(); process.exit(2); }

const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let nextId = 1;
const pending = new Map();
const messages = [];
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return; }
  if (message.method === 'Runtime.consoleAPICalled') messages.push(`${message.params.type}: ${message.params.args.map(a => a.value ?? a.description ?? '').join(' ')}`);
  if (message.method === 'Runtime.exceptionThrown') messages.push(`exception: ${message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text}`);
  if (process.env.SMOKE_VERBOSE && message.method === 'Network.loadingFailed') messages.push(`netfail: ${message.params.errorText} ${message.params.blockedReason || ''} ${message.params.corsErrorStatus?.corsError || ''}`);
  if (message.method === 'Network.responseReceived') {
    const hit = message.params.response.url.match(/\/tiles\/([^/]+)\/([a-z_]+)\.pmtiles/);
    if (hit && hit[1] !== release) otherReleases.add(hit[1]);
    if (hit && hit[1] === release && message.params.response.status >= 200 && message.params.response.status < 300) tileHits.set(hit[2], (tileHits.get(hit[2]) || 0) + 1);
  }
  if (process.env.SMOKE_VERBOSE && message.method === 'Network.responseReceived') messages.push(`net ${message.params.response.status} ${message.params.response.url.slice(0, 110)}`);
  if (message.method === 'Log.entryAdded') messages.push(`${message.params.entry.level}: ${message.params.entry.text} ${message.params.entry.url || ''}`);
};
const send = (method, params = {}) => new Promise(resolve => { const id = nextId++; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
await send('Network.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Page.navigate', { url });
const deadline = Date.now() + (requireTiles ? 30000 : 12000);
const tilesLoaded = () => THEMES.every(theme => tileHits.get(theme)) && tileHits.get('base') > 1 && tileHits.get('divisions') > 1;
do await new Promise(resolve => setTimeout(resolve, requireTiles ? 1000 : 12000));
while (requireTiles && !tilesLoaded() && Date.now() < deadline);
if (requireTiles) await new Promise(resolve => setTimeout(resolve, 2000)); // let late map errors surface
const probe = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => ({
  controls: ['[data-class-item="water"]', '[data-class-item="buildings"]', '[data-map-theme]'].filter(s => !document.querySelector(s)),
  canvas: !!document.querySelector('.maplibregl-canvas'),
  status: document.getElementById('map-status')?.textContent || '',
}))()` });
clearTimeout(watchdog);
cleanup();

if (process.env.SMOKE_VERBOSE) console.log(JSON.stringify(probe.result?.result?.value) + '\n' + messages.filter(m => !/Mixing deprecated|GPU stall/.test(m)).join('\n'));
const result = probe.result?.result?.value || { controls: ['(page did not evaluate)'], canvas: false, status: '' };
const problems = [];
const log = messages.join('\n');
if (/Content Security Policy|violates the following|Refused to/i.test(log)) problems.push('CSP violation in console');
if (/Worker failed to load|Failed to fetch worker/i.test(log)) problems.push('map worker failed to load');
if (/^exception:/m.test(log)) problems.push('uncaught script exception');
if (/Map could not start|PMTiles library could not load/.test(result.status)) problems.push(`app failed to start: ${result.status}`);
if (!result.canvas) problems.push('map canvas was never created');
for (const missing of result.controls) problems.push(`control missing: ${missing}`);
if (requireTiles) {
  if (!release) problems.push('VETTED_RELEASE not found in app.js');
  for (const theme of THEMES) if (!tileHits.get(theme)) problems.push(`no ${theme} tiles loaded for ${release}`);
  for (const theme of ['base', 'divisions']) if ((tileHits.get(theme) || 0) < 2) problems.push(`${theme} archive answered but served no tile data for ${release}`);
  if (otherReleases.size) problems.push(`the app requested tiles from ${[...otherReleases].join(', ')} instead of the vetted ${release}`);
  if (/^error: Map error/m.test(log)) problems.push('the map reported an error');
  if (/Some map data did not load/.test(result.status)) problems.push(`map status: ${result.status}`);
}
if (problems.length) {
  console.error(`Smoke test failed:\n- ${problems.join('\n- ')}\n--- console ---\n${messages.filter(m => !/Mixing deprecated filter|GPU stall/.test(m)).slice(0, 25).join('\n')}`);
  process.exit(1);
}
console.log(`Smoke test passed${requireTiles ? `, with tiles from ${release} (${THEMES.map(theme => `${theme} ${tileHits.get(theme)}`).join(', ')})` : ''}.`);
process.exit(0);
