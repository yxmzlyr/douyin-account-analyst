import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'

/** 仅用于验收：逐页截图，确认布局、溢出、空态与数据渲染 */
const ROUTES = [
  ['dashboard', '/'],
  ['videos', '/videos'],
  ['diagnose', '/diagnose'],
  ['weight', '/weight'],
  ['positioning', '/positioning'],
  ['compliance', '/compliance'],
  ['knowledge', '/knowledge'],
  ['connect', '/connect'],
  ['settings', '/settings']
] as const

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function captureAll(win: BrowserWindow, outDir: string): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true })
  await wait(1500)
  for (let i = 0; i < ROUTES.length; i += 1) {
    const [name, route] = ROUTES[i]
    win.webContents.send('navigate', route)
    await wait(900)
    const image = await win.webContents.capturePage()
    fs.writeFileSync(path.join(outDir, `${String(i).padStart(2, '0')}-${name}.png`), image.toPNG())

    // 概览页额外滚到底，验证底账（最近作品）区域
    if (name === 'dashboard') {
      // 内容区是 .content 这个内层容器在滚，不是 body
      await win.webContents.executeJavaScript(`document.querySelector('.content')?.scrollTo(0, 99999)`)
      await wait(500)
      const bottom = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '11-dashboard-bottom.png'), bottom.toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('.content')?.scrollTo(0, 0)`)
      await wait(300)
    }

    // 概览页额外展开一次账号菜单，验证切换面板
    if (name === 'dashboard') {
      await win.webContents.executeJavaScript(`document.querySelector('.account-pill')?.click()`)
      await wait(600)
      const menu = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '10-account-menu.png'), menu.toPNG())
      await win.webContents.executeJavaScript(`document.body.click()`)
      await wait(300)
    }

    // 作品列表页额外打开一次详情抽屉，验证弹层布局
    if (name === 'videos') {
      // 点名点第二条（第一条是当天发布、还没有留存数据的那条）
      await win.webContents.executeJavaScript(`(() => {
        const rows = [...document.querySelectorAll('.list .row')]
        const target = rows.find((r) => !/今天/.test(r.textContent || '')) || rows[0]
        target?.click()
        return rows.length
      })()`)
      await wait(700)
      const drawer = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '09-drawer.png'), drawer.toPNG())
    }
  }
}
