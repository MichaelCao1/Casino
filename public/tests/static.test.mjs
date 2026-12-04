import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, dirname, resolve, relative } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const pub = resolve(here, '..');
const jsDir = join(pub, 'js');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const modules = walk(jsDir).filter((p) => p.endsWith('.mjs'));

test('所有相对 import 指向存在的文件', () => {
  for (const file of modules) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/g)) {
      const target = resolve(dirname(file), m[1]);
      assert.ok(existsSync(target), `${relative(pub, file)} → ${m[1]} 不存在`);
    }
  }
});

test('除入口外的全部模块可在无 DOM 环境加载（校验命名导入导出一致）', async () => {
  for (const file of modules) {
    if (file.endsWith(`${join('js', 'app.mjs')}`)) continue;
    await assert.doesNotReject(import(pathToFileURL(file).href), `${relative(pub, file)} 加载失败`);
  }
});

test('入口的命名导入在目标模块中存在', async () => {
  const src = readFileSync(join(jsDir, 'app.mjs'), 'utf8');
  for (const m of src.matchAll(/import\s+\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g)) {
    const names = m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean);
    const mod = await import(pathToFileURL(resolve(jsDir, m[2])).href);
    for (const n of names) assert.ok(n in mod, `${m[2]} 缺少导出 ${n}`);
  }
  for (const m of src.matchAll(/import\s+\*\s+as\s+\w+\s+from\s+['"](\.\/views\/[^'"]+)['"]/g)) {
    const mod = await import(pathToFileURL(resolve(jsDir, m[1])).href);
    assert.equal(typeof mod.mount, 'function', `${m[1]} 缺少 mount`);
  }
});

test('index.html 引用的本地资源存在', () => {
  const html = readFileSync(join(pub, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) {
    assert.ok(existsSync(join(pub, m[1])), `index.html 引用 ${m[1]} 不存在`);
  }
  assert.match(html, /lang="zh-CN"/);
  assert.match(html, /name="viewport"/);
});

test('渲染器覆盖德州、五子棋、围棋、坦克，其余走通用视图', async () => {
  const { rendererFor } = await import(pathToFileURL(join(jsDir, 'render', 'index.mjs')).href);
  const generic = await import(pathToFileURL(join(jsDir, 'render', 'generic.mjs')).href);
  for (const id of ['holdem', 'gomoku', 'go', 'tanks']) assert.notEqual(rendererFor(id), generic);
  for (const id of ['mj-riichi', 'xiangqi', 'chess', 'blackjack', 'chinese-poker', 'tetris', 'unknown']) assert.equal(rendererFor(id), generic);
  for (const id of ['holdem', 'gomoku', 'tanks', 'chess']) {
    const r = rendererFor(id);
    assert.equal(typeof r.render, 'function');
    assert.equal(typeof r.dock, 'function');
  }
});

test('实机封面必须有回放出处和可读取的图片，待补条目继续使用原厂占位图', async () => {
  const manifest = JSON.parse(readFileSync(join(pub, 'covers', 'manifest.json'), 'utf8'));
  const { capturedCovers } = await import(pathToFileURL(join(jsDir, 'views', 'lobby.mjs')).href);
  const accepted = capturedCovers(manifest);
  for (const [id, entry] of Object.entries(manifest.covers)) {
    if (entry.status !== 'captured') { assert.equal(accepted[id], undefined); continue; }
    assert.ok(accepted[id]?.replayId);
    assert.ok(readFileSync(join(pub, 'covers', entry.file)).length > 100);
  }
  const fake = { covers: { go: { status: 'captured', file: 'go.webp' }, chess: { status: 'captured', file: 'chess.png', replayId: 'r1' }, xiangqi: { status: 'captured', file: '../x.png', replayId: 'r2' } } };
  assert.deepEqual(Object.keys(capturedCovers(fake)), ['chess'], '必须带 replayId 且文件名合法');
});

test('界面文案不含长破折号', () => {
  const files = [...modules, join(pub, 'index.html'), join(pub, 'styles.css')];
  for (const f of files) {
    assert.ok(!readFileSync(f, 'utf8').includes('\u2014'), `${relative(pub, f)} 含有长破折号`);
  }
});
