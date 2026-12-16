import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createBrowser } from '../server/browser/capture.js';

// A page like many animated sites: smooth scrolling, and content that only appears once scrolled to.
const PAGE = `<!doctype html><style>html{scroll-behavior:smooth}div{height:900px}p{height:100px}</style>
${'<div></div><p>waiting</p>'.repeat(8)}
<script>
const seen = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) e.target.textContent = 'shown'; }), { threshold: 0.6 });
document.querySelectorAll('p').forEach((p) => seen.observe(p));
</script>`;

test('scroll-triggered content has appeared before the page is read or captured', async () => {
  const server = http.createServer((req, res) => res.end(PAGE)).listen(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-capture-'));
  const browser = createBrowser(dir);
  try {
    const { text } = await browser.readUrl(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(text.match(/shown/g)?.length, 8);
    assert.doesNotMatch(text, /waiting/);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a layout bug is named: which element sticks out, what overlaps', async () => {
  const page = `<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0">
<div class="hero__card" style="width:900px;height:40px;background:#ccc">wide</div>
<p class="hero__title" style="position:absolute;top:100px;left:10px;margin:0">First line of text here</p>
<p class="hero__sub" style="position:absolute;top:104px;left:10px;margin:0">Second line over it</p></body>`;
  const server = http.createServer((req, res) => res.end(page)).listen(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-layout-'));
  const browser = createBrowser(dir);
  try {
    const shots = await browser.capture([`http://127.0.0.1:${server.address().port}/`], dir, 'now', null);
    const phone = shots.find((s) => s.viewport === 'mobile');
    assert.equal(phone.overflow, true);
    assert.match(phone.culprits.join(' '), /hero__card/);
    assert.match(phone.overlaps.join(' '), /hero__title over p\.hero__sub|hero__title over .*hero__sub/);
    const { validateScreens } = await import('../server/validation/validate.js');
    const { diagnose } = await import('../server/diagnose/diagnose.js');
    const checks = validateScreens([], shots);
    assert.ok(checks.some((c) => c.name === 'Layout' && c.status === 'fail'));
    const found = diagnose({ root: dir, texts: checks.filter((c) => c.status === 'fail').map((c) => c.detail) });
    assert.ok(found.some((f) => f.kind === 'layout-overflow' && /hero__card/.test(f.cause)));
    assert.ok(found.some((f) => f.kind === 'layout-overlap'));
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
