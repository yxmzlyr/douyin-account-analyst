#!/usr/bin/env node
/**
 * 不开 git、只走 api.github.com 的发布器。
 *
 * 为什么需要它：这台机器访问 github.com:443 会被间歇性重置（git push 走的就是这个地址），
 * 但 api.github.com 与 uploads.github.com 稳定可达。所以推送与发版都改走 API。
 *
 * 用法：
 *   node scripts/publish-api.mjs code     只推代码
 *   node scripts/publish-api.mjs release  只发 Release（含安装包）
 *   node scripts/publish-api.mjs all      两条都做
 *
 * Token 读取顺序：环境变量 GH_TOKEN → .secrets/gh-token 文件
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OWNER = 'yxmzlyr'
const REPO = 'douyin-account-analyst'
const UPLOAD_HOST = 'https://uploads.github.com'

function readToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim()
  const file = path.join(ROOT, '.secrets', 'gh-token')
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim()
  throw new Error('缺少 GH_TOKEN：请设置环境变量，或把 token 写入 .secrets/gh-token')
}

const TOKEN = readToken()

async function api(method, apiPath, body, { raw = false, absolute = false } = {}) {
  const url = absolute ? apiPath : `https://api.github.com${apiPath}`
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: raw ? 'application/vnd.github+json' : 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'account-analyst-publisher',
      ...(body ? { 'content-type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!res.ok) {
    const msg = data?.message ?? text.slice(0, 200)
    if (res.status === 401) {
      throw new Error(
        `令牌无效或已过期（401 ${msg}）。\n` +
          '  处理：到 https://github.com/settings/tokens 生成一个新 token（勾 public_repo），\n' +
          '       覆盖 .secrets/gh-token 里的内容即可，其它都不用改。'
      )
    }
    throw new Error(`${method} ${apiPath} → ${res.status} ${msg}`)
  }
  return data
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'buffer' })
  return out
    .toString('utf8')
    .split('\u0000')
    .filter(Boolean)
}

/**
 * 空仓库的坑：Git Data API 的 blobs 在没有任何提交的仓库上会返回 409。
 * 解法是先用 Contents API 落一个文件，把 main 建出来，再走完整树覆盖。
 */
async function ensureInitialized() {
  try {
    await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/main`)
    return
  } catch {
    /* 还没分支，继续初始化 */
  }
  console.log('  · 仓库为空，先建一个占位提交把 main 立起来')
  await api('PUT', `/repos/${OWNER}/${REPO}/contents/.seed`, {
    message: 'chore: 初始化仓库',
    content: Buffer.from('seed\n').toString('base64')
  })
}

async function publishCode() {
  const files = trackedFiles()
  console.log(`[1/4] 读取 ${files.length} 个文件…`)
  await ensureInitialized()

  console.log('[2/4] 上传 blob（逐个内容寻址）…')
  const tree = []
  for (const rel of files) {
    const abs = path.join(ROOT, rel)
    const buf = fs.readFileSync(abs)
    const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
      content: buf.toString('base64'),
      encoding: 'base64'
    })
    tree.push({ path: rel.split(path.sep).join('/'), mode: '100644', type: 'blob', sha: blob.sha })
  }

  console.log('[3/4] 建 tree 与 commit…')
  // 123 个条目一次性 POST 会被 GitHub 判 422（tree.sha ... is not a valid blob），
  // 分块 + base_tree 串起来就稳；块大小 20 是实测值，别随手放大
  const chunk = 20
  let baseTree
  for (let i = 0; i < tree.length; i += chunk) {
    const body = { tree: tree.slice(i, i + chunk) }
    if (baseTree) body.base_tree = baseTree
    const t = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, body)
    baseTree = t.sha
  }
  const newTree = { sha: baseTree }
  // 已有历史时必须带上 parent，否则每发一版都会把仓库历史清空
  let parents = []
  try {
    const head = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/main`)
    if (head?.object?.sha) parents = [head.object.sha]
  } catch {
    parents = []
  }
  const message = execFileSync('git', ['log', '-1', '--pretty=%B'], { cwd: ROOT, encoding: 'utf8' }).trim()
  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    message: message || 'chore: 同步源码',
    tree: newTree.sha,
    parents
  })

  console.log('[4/4] 指向 main…')
  try {
    await api('POST', `/repos/${OWNER}/${REPO}/git/refs`, { ref: 'refs/heads/main', sha: commit.sha })
  } catch (err) {
    if (!/already exists|422/i.test(String(err.message))) throw err
    await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/main`, { sha: commit.sha, force: false })
  }
  console.log(`✅ 代码已推送：https://github.com/${OWNER}/${REPO}/commit/${commit.sha}`)
  return commit.sha
}

function pickDistDir() {
  if (process.env.DIST_DIR) return path.join(ROOT, process.env.DIST_DIR)
  const dirs = fs
    .readdirSync(ROOT)
    .filter((d) => /^dist-app-.+/.test(d) && fs.existsSync(path.join(ROOT, d, 'latest.yml')))
    .map((d) => ({ d, mtime: fs.statSync(path.join(ROOT, d, 'latest.yml')).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  if (!dirs.length) throw new Error('没有找到任何含 latest.yml 的 dist-app-* 目录')
  return path.join(ROOT, dirs[0].d)
}

function readLatestYml() {
  const dir = pickDistDir()
  const yml = path.join(dir, 'latest.yml')
  if (!fs.existsSync(yml)) throw new Error('找不到 dist-app-0.2.1-final/latest.yml，请先打包')
  const version = /^version:\s*(.+)$/m.exec(fs.readFileSync(yml, 'utf8'))?.[1]?.trim()
  const assets = fs
    .readdirSync(dir)
    .filter((f) => /\.(exe|blockmap|yml)$/.test(f) && f !== 'builder-debug.yml')
    .map((f) => path.join(dir, f))
  return { version, assets }
}

async function publishRelease() {
  const { version, assets } = readLatestYml()
  const tag = `v${version}`
  console.log(`[1/3] 准备 Release ${tag}，附件 ${assets.length} 个…`)

  let release = null
  try {
    release = await api('GET', `/repos/${OWNER}/${REPO}/releases/tags/${tag}`)
  } catch {
    release = null
  }
  if (!release) {
    release = await api('POST', `/repos/${OWNER}/${REPO}/releases`, {
      tag_name: tag,
      name: `账号分析工作台 ${version}`,
      body: [
        '## 本次更新',
        '',
        '**新增：账号级数据面（数据总览 / 粉丝 / 首页总览 v2）**',
        '- 同步时额外拉三组账号级指标：播放、封面点击率、主页访问、投稿量、粉丝净增/取关/回访等 30 项',
        '- 首页总览 v2 带逐日序列，概览页新增「搜索入口」：账号搜索 / 作品搜索（PC 端没有流量来源面板，这是唯一能反映搜索流量的入口）',
        '',
        '**新增：平台侧审核扫描**',
        '- 复用作品列表的 status / status_value / risk_infos，统计下架、禁推、限流、审核中',
        '- 合规分改为「本地文案检测」与「平台处罚记录」取更严的那个：平台处罚是事实，文案命中是预测',
        '- 作品列表新增「被限」标记与筛选；合规页可展开逐条明细（含平台给的原因）',
        '',
        '**建议引擎接上平台事实**',
        '- 有处罚时，概览页「02 优先建议」改为「先处理 N 条被平台处理的作品，再谈优化」，优先级 120 压过合规 100',
        '- 按钮直连「被处理的作品」列表；只有风险提示时给低一档的提示类建议；审核中不催人',
        '',
        '**权重六维补上真实来源**',
        '- 涨粉效率用账号面板的窗口数据（同窗口、平台口径，缺了才退回本地 30 天推算，绝不混用）',
        '- 内容留存力新增封面点击率，作品缺留存指标时用账号级均值兜底并标注「（账号级）」',
        '',
        '**工程**',
        '- 新增三个纯逻辑断言：`npm run check`（权重 18 / 审核 27 / 建议 14，共 59 项）',
        '- 演示数据补齐面板与审核记录，界面验收不再依赖真实账号',
        '',
        '安装包下载后直接覆盖安装，本机数据与登录态自动保留。'
      ].join('\n'),
      draft: false,
      prerelease: false
    })
    console.log(`  ✓ 已创建 Release ${tag}`)
  } else {
    console.log(`  · Release ${tag} 已存在，改为补传附件`)
  }

  console.log('[2/3] 上传附件…')
  const existing = new Set((release.assets ?? []).map((a) => a.name))
  for (const file of assets) {
    const name = path.basename(file)
    if (existing.has(name)) {
      console.log(`  · 跳过 ${name}（已存在）`)
      continue
    }
    const buf = fs.readFileSync(file)
    const res = await fetch(
      `${UPLOAD_HOST}/repos/${OWNER}/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/octet-stream',
          'content-length': String(buf.length),
          'user-agent': 'account-analyst-publisher'
        },
        body: buf
      }
    )
    if (!res.ok) {
      const text = await res.text()
      throw new Error(`上传 ${name} 失败：${res.status} ${text.slice(0, 160)}`)
    }
    console.log(`  ✓ ${name}（${(buf.length / 1048576).toFixed(1)} MB）`)
  }

  console.log('[3/3] 校验更新源…')
  const feed = `https://github.com/${OWNER}/${REPO}/releases/latest/download/latest.yml`
  const check = await fetch(feed, { redirect: 'follow' }).catch(() => null)
  console.log(`  ${feed} → ${check ? check.status : '不可达'}`)
  console.log(`✅ 发布完成：https://github.com/${OWNER}/${REPO}/releases/tag/${tag}`)
}

/**
 * 令牌自检：GitHub 会在每个响应头里带上到期时间
 * （github-authentication-token-expiration），直接读它比记日子可靠。
 */
async function checkToken() {
  const res = await fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${TOKEN}`, 'user-agent': 'account-analyst-publisher' }
  })
  if (!res.ok) {
    console.log(`❌ 令牌不可用（HTTP ${res.status}）`)
    console.log('   到 https://github.com/settings/tokens 重新生成一个，勾 public_repo，覆盖 .secrets/gh-token')
    return
  }
  const me = await res.json()
  const expiry = res.headers.get('github-authentication-token-expiration')
  const scopes = res.headers.get('x-oauth-scopes') || '(未声明)'
  console.log(`账号    : ${me.login}`)
  console.log(`权限    : ${scopes}`)
  if (!expiry) {
    console.log('到期    : 无到期时间（长期有效，风险更高）')
    return
  }
  const at = new Date(expiry.replace(' UTC', 'Z').replace(' ', 'T'))
  const days = Math.floor((at.getTime() - Date.now()) / 86_400_000)
  console.log(`到期    : ${at.toLocaleString('zh-CN')}（还剩 ${days} 天）`)
  if (days <= 7) console.log('⚠️  快到期了：重新生成一个覆盖 .secrets/gh-token 即可，不影响已发布的版本')
  else console.log('✅ 正常。到期只会影响“发新版”，不影响仓库、已发布版本和用户自动更新')
}

const mode = process.argv[2] ?? 'all'
try {
  if (mode === 'token') await checkToken()
  if (mode === 'code' || mode === 'all') await publishCode()
  if (mode === 'release' || mode === 'all') await publishRelease()
} catch (err) {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
