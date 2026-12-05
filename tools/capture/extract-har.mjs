// extract-har.mjs — 从 HAR 剥离 API 响应，存成独立 JSON，并打印请求清单
// 用法: node tools/capture/extract-har.mjs <har> [outDir]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

const [, , src, outDirArg] = process.argv;
if (!src) {
  console.error('用法: node tools/capture/extract-har.mjs <file.har> [outDir]');
  process.exit(1);
}

const outDir = outDirArg || join(dirname(src), 'inbox');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const har = JSON.parse(readFileSync(src, 'utf8'));
const entries = har?.log?.entries ?? [];

const INTEREST = /\/(api\/(web|merchant|platform|pay)\/)/;
const CUSTOM_HDR = /^(x-|authorization|cookie|content-type|referer|origin|user-agent)/i;

const picked = [];
entries.forEach((e, i) => {
  const url = e?.request?.url ?? '';
  if (!INTEREST.test(url)) return;
  const text = e?.response?.content?.text ?? '';
  let body = null;
  let isJson = false;
  if (typeof text === 'string' && text.trim()) {
    try { body = JSON.parse(text); isJson = true; } catch { body = text; }
  }
  picked.push({
    index: i,
    method: e.request.method,
    url,
    status: e.response.status,
    mime: e.response.content.mimeType,
    size: text.length,
    time: e.time,
    headers: (e.request.headers ?? [])
      .filter((h) => CUSTOM_HDR.test(h.name))
      .reduce((a, h) => (a[h.name] = h.value, a), {}),
    body,
    isJson,
  });
});

if (!picked.length) {
  console.error('❌ 没找到任何 /api/ 请求。确认导出 HAR 时过滤条件没把 API 挡掉，或检测根本没提交成功。');
  process.exit(3);
}

const slug = (u) => u.replace(/^https?:\/\/[^/]+/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const manifest = [];

picked.forEach((p, n) => {
  const file = join(outDir, `${String(n).padStart(2, '0')}-${slug(p.url)}.json`);
  writeFileSync(file, JSON.stringify({
    url: p.url, method: p.method, status: p.status,
    headers: p.headers, body: p.body,
  }, null, 2), 'utf8');
  manifest.push({ file, url: p.url, status: p.status, size: p.size });
});

// 打印清单
console.log(`\n抓到 ${picked.length} 条 API 请求 → ${outDir}\n`);
console.log('  #  状态   大小      方法  路径');
console.log('  ' + '-'.repeat(78));
picked.forEach((p, n) => {
  const path = p.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 58);
  console.log(`  ${String(n).padStart(2)}  ${String(p.status).padEnd(4)}  ${String(p.size).padStart(7)}B  ${p.method.padEnd(5)} ${path}`);
});

// 自定义头汇总（判断有没有签名参数）
const hdrSet = new Map();
picked.forEach((p) => Object.entries(p.headers).forEach(([k, v]) => {
  if (!hdrSet.has(k)) hdrSet.set(k, new Set());
  hdrSet.get(k).add(String(v).slice(0, 12));
}));
console.log('\n请求头概况（判断是否有签名/时间戳参数）:');
[...hdrSet.entries()].forEach(([k, vals]) => {
  const sample = [...vals][0];
  console.log(`  ${k.padEnd(30)} ${vals.size > 1 ? `[${vals.size} 种取值]` : sample}`);
});

// 报告数量提示
const reports = picked.filter((p) => /\/reports\//.test(p.url));
console.log(`\n报告响应: ${reports.length} 份` + (reports.length >= 2 ? ' → 可做重复性比对' : ' → 建议再跑 2 次同账号'));
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
