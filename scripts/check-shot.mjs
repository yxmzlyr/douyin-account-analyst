#!/usr/bin/env node
/**
 * 读图链路自测的启动器。
 *
 * 被测代码在 Electron 主进程里（要摸 electron 的 safeStorage 与 node:sqlite），
 * 所以不能直接用 node 跑，得用项目自带的 electron 起一个无界面实例，
 * 走 --shot-test 分支。数据目录指向临时目录，绝不碰用户的真实数据。
 *
 * 用法：npm run check:shot
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')

/** electron 的二进制路径：装了 devDependency 就在 node_modules 里 */
const candidates = [
  path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
  path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron')
]
const bin = candidates.find((p) => fs.existsSync(p))
if (!bin) {
  console.error('找不到 electron 可执行文件，先 npm install。')
  process.exit(1)
}

const dataDir = path.join(os.tmpdir(), `analyst-shot-test-${Date.now()}`, 'AccountAnalyst')
fs.mkdirSync(dataDir, { recursive: true })

/** 环境里有 ELECTRON_RUN_AS_NODE 时 electron 会当纯 node 跑，起不了 app */
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(
  bin,
  ['.', '--shot-test', `--data-dir=${dataDir}`, '--disable-gpu', '--no-sandbox'],
  { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] }
)

let out = ''
child.stdout.on('data', (c) => (out += c))
child.stderr.on('data', (c) => {
  // Electron 自身的 deprecation 噪声与断言结果无关，滤掉免得干扰读结果
  const text = String(c)
  if (!text.includes('deprecated')) out += text
})

child.on('close', (code) => {
  const lines = out.split('\n').filter((l) => l.includes('PASS') || l.includes('FAIL') || l.includes('自测：'))
  console.log(lines.join('\n') || out.trim())
  const failed = lines.filter((l) => l.includes('FAIL')).length
  try {
    fs.rmSync(path.dirname(dataDir), { recursive: true, force: true })
  } catch {
    /* 临时目录清不掉不影响结论 */
  }
  process.exit(failed === 0 && code === 0 ? 0 : 1)
})
