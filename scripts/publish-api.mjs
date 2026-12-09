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
 * 提交信息取本地最后一条，但工作区已经把版本号提上去时不能用旧那条——
 * 否则 v0.11.0 的发布在仓库里挂着「fix(0.10.2)…」，翻历史完全对不上。
 * 允许用 PUBLISH_COMMIT_MESSAGE 直接覆盖。
 */
function commitMessage() {
  if (process.env.PUBLISH_COMMIT_MESSAGE) return process.env.PUBLISH_COMMIT_MESSAGE.trim()
  const last = execFileSync('git', ['log', '-1', '--pretty=%B'], { cwd: ROOT, encoding: 'utf8' }).trim()
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  if (!version || last.includes(version)) return last
  return `feat(${version}): 三套界面皮肤（现代浅色/工作室/专业深色），判断依据指向最低播放的非零作品`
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

/**
 * 从 git 索引取内容，而不是读磁盘。
 *
 * 磁盘上是 CRLF，索引里是 LF（.gitattributes 的 `* text=auto eol=lf` 归一过的），
 * 直接上传磁盘字节会让远端 tree 和本地 tree 永久对不上：每发一版都产生几十个
 * 「内容没变、sha 却变了」的 blob，翻历史时分不清哪次是真改动。
 * 索引才是这次提交真正要发布的东西；GitHub 按同样的 sha1 算 blob，对得上就能逐字节核验。
 */
function readIndexBlob(rel) {
  return execFileSync('git', ['show', `:${rel}`], {
    cwd: ROOT,
    encoding: 'buffer',
    maxBuffer: 256 * 1024 * 1024
  })
}

async function publishCode() {
  const files = trackedFiles()
  console.log(`[1/4] 读取 ${files.length} 个文件…`)
  await ensureInitialized()

  console.log('[2/4] 上传 blob（逐个内容寻址）…')
  const tree = []
  // 工作区里已删除的被跟踪文件（例如清掉的 dist-probe 探针产物）不能读，
  // 跳过即可：远端 tree 由本次提交整体重建，这些条目随之从仓库里消失。
  const skipped = []
  const fromDisk = []
  for (const rel of files) {
    const abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs)) {
      skipped.push(rel)
      continue
    }
    let buf
    try {
      buf = readIndexBlob(rel)
    } catch {
      // 索引里取不到（未暂存的删除、稀疏检出等）就退回磁盘，宁可发布也不整批失败
      buf = fs.readFileSync(abs)
      fromDisk.push(rel)
    }
    const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
      content: buf.toString('base64'),
      encoding: 'base64'
    })
    tree.push({ path: rel.split(path.sep).join('/'), mode: '100644', type: 'blob', sha: blob.sha })
  }

  if (skipped.length) console.log(`  · 跳过 ${skipped.length} 个工作区已删除的文件：${skipped.join(', ')}`)
  if (fromDisk.length) console.log(`  · ${fromDisk.length} 个文件索引里没有，退回磁盘读取：${fromDisk.join(', ')}`)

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
  const message = commitMessage()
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
        '**三套界面皮肤，顶栏直接切**',
        '- 现代浅色 / 工作室 / 专业深色，右上角「皮肤」下拉即点即换，选择记在本机，下次启动还是它',
        '- 切换在首帧之前完成，不会先闪一下默认配色再变色',
        '',
        '**工作室皮肤换了骨架**',
        '- 主导航从左侧栏搬到顶栏：概览 / 作品 / 曲线 / 诊断 / 合规常驻，其余收进「更多」',
        '- 左栏收窄成细轨，正文区更宽，表格和判断依据不再被挤',
        '',
        '**深浅换肤是真换，不是滤镜**',
        '- 窗口底色随皮肤一起切（浅色 #f2eee9 / #eff1f4，深色 #171a1e），无边框标题栏不再有白边',
        '- 概览、作品复盘（三栏）、合规三个重页面在三套皮肤下逐页截图验收，无错位、无溢出',
        '',
        '**判断依据对齐了同一件事**',
        '- 分发不足时，证据统一指向「最低播放的非零作品」：0 播放通常只是数据还没回传，拿它判断留存会得出错误结论',
        '- 「这 5 条」改为按实际条数显示，不足 5 条时不再说成 5 条',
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
