#!/usr/bin/env node
// Boots the site in headless Chrome and fails on CSP violations, script errors, or missing controls.
// Network-dependent map tiles are NOT required to load; this checks that the app itself starts.
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.ttf': 'font/ttf' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const chrome = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].find(bin => spawnSync(bin, ['--version']).status === 0);
if (!chrome) { console.error('No Chrome found'); process.exit(2); }
// Async spawn: the static server above lives in this process and must keep serving while Chrome runs.
const run = await new Promise(resolve => {
  const child = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--enable-logging=stderr', '--v=0', '--virtual-time-budget=20000', '--dump-dom', url]);
  let stdout = '', stderr = '';
  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
  child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
});
server.close();
const log = run.stderr || '', dom = run.stdout || '';
const problems = [];
if (/Content Security Policy|violates the following|Refused to/i.test(log)) problems.push('CSP violation in console');
if (/Uncaught|SyntaxError/.test(log.replace(/Failed to load resource/g, ''))) problems.push('uncaught script error');
if (/Map could not start|PMTiles library could not load/.test(dom)) problems.push('app failed to start');
for (const marker of ['data-water-class', 'data-building-class', 'data-map-theme']) if (!dom.includes(marker)) problems.push(`controls missing: ${marker}`);
if (problems.length) { console.error(`Smoke test failed:\n- ${problems.join('\n- ')}\n${log.split('\n').filter(l => /CONSOLE|ERROR/.test(l)).slice(0, 20).join('\n')}`); process.exit(1); }
console.log('Smoke test passed.');
