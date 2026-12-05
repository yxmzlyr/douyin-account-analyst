// redact.mjs — 脱敏 HAR / JSON：只抹敏感值，不动结构
// 用法: node tools/capture/redact.mjs <input> <output>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, dst] = process.argv;
if (!src || !dst) {
  console.error('用法: node tools/capture/redact.mjs <input.json|har> <output>');
  process.exit(1);
}

const SENSITIVE = new Set([
  'cookie', 'set-cookie', 'authorization', 'x-webv2-platform-session',
  'x-webv2-invite', 'password', 'passwd', 'secret', 'api_key', 'apikey',
  'access_token', 'refresh_token', 'id_token', 'phone', 'mobile', 'tel',
  'openid', 'unionid', 'sessionkey', 'session_key',
]);

const MASK_KEYS = new Set(['avatar', 'avatarurl', 'avatar_url', 'headimg', 'head_img']);

let hits = 0;

function walk(node, parentKey = '') {
  if (Array.isArray(node)) return node.map((v) => walk(v, parentKey));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      const kk = k.toLowerCase();
      if (SENSITIVE.has(kk)) {
        out[k] = 'REDACTED';
        hits++;
      } else if (MASK_KEYS.has(kk) && typeof v === 'string') {
        out[k] = v.replace(/https?:\/\/[^\s"]+/g, 'https://example.invalid/avatar.png');
        hits++;
      } else if (kk === 'nickname' || kk === 'nick' || kk === 'name') {
        out[k] = typeof v === 'string' && v.length > 0 ? `测试账号${String(v.length)}` : v;
        hits++;
      } else {
        out[k] = walk(v, k);
      }
    }
    return out;
  }
  return node;
}

const raw = readFileSync(src, 'utf8');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  console.error('不是合法 JSON:', e.message);
  process.exit(2);
}

// HAR 里的响应体是字符串化的 JSON，需要单独钻进 content.text 处理
function redactHar(har) {
  for (const entry of har?.log?.entries ?? []) {
    const text = entry?.response?.content?.text;
    if (typeof text === 'string' && text.trim().startsWith('{')) {
      try {
        entry.response.content.text = JSON.stringify(walk(JSON.parse(text)));
      } catch { /* 非 JSON 响应，原样保留 */ }
    }
    for (const h of entry?.request?.headers ?? []) {
      if (SENSITIVE.has(h.name.toLowerCase())) { h.value = 'REDACTED'; hits++; }
    }
    for (const h of entry?.response?.headers ?? []) {
      if (SENSITIVE.has(h.name.toLowerCase())) { h.value = 'REDACTED'; hits++; }
    }
  }
  return har;
}

const isHar = data && data.log && Array.isArray(data.log.entries);
const result = isHar ? redactHar(walk(data)) : walk(data);

writeFileSync(dst, JSON.stringify(result, null, 2), 'utf8');
console.log(`✅ 已脱敏: ${dst}`);
console.log(`   类型: ${isHar ? 'HAR' : 'JSON'}   抹除/替换: ${hits} 处`);
console.log(`   原始 ${raw.length} 字节 → 输出 ${JSON.stringify(result).length} 字节`);
