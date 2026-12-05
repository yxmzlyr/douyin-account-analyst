import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { appendLog } from './store'

/** 仅用于验收：逐页截图，确认布局、溢出、空态与数据渲染 */
const ROUTES = [
  ['dashboard', '/'],
  ['videos', '/videos'],
  ['curves', '/curves'],
  ['diagnose', '/diagnose'],
  ['weight', '/weight'],
  ['positioning', '/positioning'],
  ['compliance', '/compliance'],
  ['knowledge', '/knowledge'],
  ['connect', '/connect'],
  ['settings', '/settings']
] as const

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 等数据渲染完再截图。
 * 固定 sleep 在作品多、设备慢时会拍到骨架屏，截出来的图不能当验收证据。
 */
async function waitForData(win: BrowserWindow, timeout = 12000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const ready = await win.webContents
      .executeJavaScript(`Boolean(document.querySelector('.page-title, .list-pane, .fatal'))`)
      .catch(() => false)
    if (ready) return
    await wait(250)
  }
}

/** 复盘台右侧详情是异步取的，等它出标题再截 */
async function waitForDetail(win: BrowserWindow, timeout = 8000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const ready = await win.webContents
      .executeJavaScript(`Boolean(document.querySelector('.d-head .d-title'))`)
      .catch(() => false)
    if (ready) return
    await wait(200)
  }
}

export async function captureAll(win: BrowserWindow, outDir: string): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true })
  await wait(600)
  await waitForData(win)
  await wait(400)

  for (let i = 0; i < ROUTES.length; i += 1) {
    const [name, route] = ROUTES[i]
    win.webContents.send('navigate', route)
    await wait(900)
    const image = await win.webContents.capturePage()
    fs.writeFileSync(path.join(outDir, `${String(i).padStart(2, '0')}-${name}.png`), image.toPNG())

    // 概览：滚到底看"待复盘作品"整块
    if (name === 'dashboard') {
      await win.webContents.executeJavaScript(`window.scrollTo(0, 99999)`)
      await wait(500)
      const bottom = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '10-dashboard-bottom.png'), bottom.toPNG())
      await win.webContents.executeJavaScript(`window.scrollTo(0, 0)`)
      await wait(300)
    }

    // 曲线页：整页依次滚过播放、跳出、完播、留存四张大图
    if (name === 'curves') {
      for (const [idx, top] of [
        [15, 560],
        [16, 1120],
        [17, 1700],
        [18, 2300]
      ] as const) {
        await win.webContents.executeJavaScript(`(() => {
          const box = document.querySelector('.content-flow')
          if (box) box.scrollTop = ${top}
          return Boolean(box)
        })()`)
        await wait(700)
        fs.writeFileSync(path.join(outDir, `${idx}-curves-scroll.png`), (await win.webContents.capturePage()).toPNG())
      }
      await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('.content-flow')
        if (box) box.scrollTop = 0
        return Boolean(box)
      })()`)
      await wait(300)

      /**
       * 只有一次采样的作品：这是"今天刚装上软件"的真实场景。
       * 必须单独拍一张，否则这条路径（首日空态）永远没被验证过。
       * 指定哪条作品由 --capture-video=<awemeId> 传入，不给就跳过。
       */
      const single = process.argv.find((a) => a.startsWith('--capture-video='))?.slice('--capture-video='.length) ?? ''
      if (single) {
        // 直接驱动下拉框，走用户真实操作路径：改 select → 触发 change
        const picked = await win.webContents.executeJavaScript(`(() => {
          const sel = document.querySelector('#curve-video')
          if (!sel) return 'no-select'
          const opt = [...sel.options].find((o) => o.value === ${JSON.stringify(single)})
          if (!opt) return 'no-option'
          sel.value = ${JSON.stringify(single)}
          sel.dispatchEvent(new Event('change', { bubbles: true }))
          return 'ok'
        })()`)
        await wait(1500)
        fs.writeFileSync(path.join(outDir, '19-curves-first-day.png'), (await win.webContents.capturePage()).toPNG())
        await win.webContents.executeJavaScript(`(() => {
          const box = document.querySelector('.content-flow')
          if (box) box.scrollTop = 300
          return Boolean(box)
        })()`)
        await wait(600)
        fs.writeFileSync(path.join(outDir, '19b-curves-first-day-shot.png'), (await win.webContents.capturePage()).toPNG())
        appendLog(`[capture] 首日空态截图: ${picked}`)
        win.webContents.send('navigate', '/curves')
        await wait(900)
      }
    }

    // 复盘台：切到第二条作品，确认切换、选中态与详情内容
    if (name === 'videos') {
      await waitForDetail(win)
      await win.webContents.executeJavaScript(`(() => {
        const items = [...document.querySelectorAll('.list-pane .item')]
        items[Math.min(2, items.length - 1)]?.click()
        return items.length
      })()`)
      await wait(900)
      const shot = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '11-desk-detail.png'), shot.toPNG())

      // 收起筛选到"需关注"，确认列表筛选与选中不冲突
      await win.webContents.executeJavaScript(`(() => {
        const btns = [...document.querySelectorAll('.seg-btn')]
        btns.find((b) => b.textContent.includes('需关注'))?.click()
        return true
      })()`)
      await wait(700)
      const filtered = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '12-desk-filter.png'), filtered.toPNG())

      // 右栏内容较长，滚到底再看：走势图与观众参与度都在折叠线以下
      await win.webContents.executeJavaScript(`(() => {
        const all = [...document.querySelectorAll('.seg-btn')].find((b) => b.textContent.trim().startsWith('全部'))
        all?.click()
        return true
      })()`)
      await wait(500)
      await win.webContents.executeJavaScript(`(() => {
        const body = document.querySelector('.body.scroll')
        const block = [...document.querySelectorAll('.block')].find((b) =>
          b.querySelector('.block-title')?.textContent?.includes('播放与点赞走势')
        )
        if (body && block) body.scrollTop = Math.max(0, block.offsetTop - 70)
        return Boolean(body && block)
      })()`)
      await wait(600)
      fs.writeFileSync(path.join(outDir, '14-desk-chart.png'), (await win.webContents.capturePage()).toPNG())

      await win.webContents.executeJavaScript(`(() => {
        const body = document.querySelector('.body.scroll')
        if (body) body.scrollTop = body.scrollHeight
        return Boolean(body)
      })()`)
      await wait(600)
      fs.writeFileSync(path.join(outDir, '14-desk-side-bottom.png'), (await win.webContents.capturePage()).toPNG())
    }

    // 合规页：填入一段真实文案并点检测，验证命中/边界表述的渲染
    if (name === 'compliance') {
      const demo = '这个3d打印的实验仪器透明观察窗零件，最值得说的是，一件里头安排了好几处结构。这个件悬垂完全不用加支撑，打出来直接就能装配。窗口什么形状，跟着仪器内部空间走。里面的结构看得清不清，装上去对着光比一比就看得明白。这类结构你们平时怎么验证，评论区聊聊。'
      await win.webContents.executeJavaScript(`(() => {
        const ta = document.querySelector('textarea.ta')
        if (!ta) return false
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
        setter.call(ta, ${JSON.stringify(demo)})
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
      await wait(400)
      await win.webContents.executeJavaScript(`(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('开始检测'))
        btn?.click()
        return Boolean(btn)
      })()`)
      await wait(900)
      const shot = await win.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, '13-compliance-check.png'), shot.toPNG())
    }
  }

  // 长提示的排版：读图被拒时会弹出一条 80–100 字的说明，
  // 得确认它在限宽换行后能读、不横向拉满窗口、不挡住关键内容。
  // 这里直接把提示节点插进 DOM：只为验证样式，不依赖界面内部状态。
  const toastText =
    '读到了走势，但没读到纵轴最高刻度。请把左侧纵轴刻度（例如 0 / 500 / 1000 那一列）一起截进来，否则还原不出具体数值。'
  win.webContents.send('navigate', '/curves')
  await wait(1400)
  // 页面切换有过渡动画，过渡中截图会拍到 opacity:0 的空页
  await win.webContents
    .executeJavaScript(`(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))()`)
    .catch(() => null)
  await wait(400)
  await win.webContents
    .executeJavaScript(`(() => {
      document.querySelectorAll('[data-probe-toast]').forEach((n) => n.remove())
      const box = document.createElement('div')
      box.className = 'toast'
      box.setAttribute('data-probe-toast', '1')
      // 样式带 Vue 的 scoped 属性选择器，注入节点必须带上同一个作用域属性，
      // 否则量到的是没有样式的裸 div（宽度会等于整页）
      const app = document.querySelector('.topbar') || document.querySelector('#app')?.firstElementChild
      if (app) {
        for (const a of Array.from(app.attributes)) {
          if (a.name.startsWith('data-v-')) box.setAttribute(a.name, a.value)
        }
      }
      box.textContent = ${JSON.stringify(toastText)}
      document.body.appendChild(box)
      const r = box.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height) }
    })()`)
    .then((m) => console.log('[capture] 长提示尺寸', JSON.stringify(m)))
    .catch((err) => console.log('[capture] 长提示注入失败', String(err)))
  await wait(600)
  fs.writeFileSync(path.join(outDir, '38-long-toast.png'), (await win.webContents.capturePage()).toPNG())
  await win.webContents
    .executeJavaScript(`(() => { document.querySelectorAll('[data-probe-toast]').forEach((n) => n.remove()); return true })()`)
    .catch(() => false)

  // 窄屏：作品页要变成「列表 / 详情」两步，概览要能单列阅读
  win.setSize(1040, 900)
  await wait(500)
  win.webContents.send('navigate', '/videos')
  await wait(900)
  // 先截"只有列表"这一步，再点开一条进详情
  fs.writeFileSync(path.join(outDir, '20-narrow-list.png'), (await win.webContents.capturePage()).toPNG())
  await win.webContents.executeJavaScript(`document.querySelector('.list-pane .item')?.click()`)
  await wait(800)
  fs.writeFileSync(path.join(outDir, '21-narrow-detail.png'), (await win.webContents.capturePage()).toPNG())
  win.webContents.send('navigate', '/')
  await wait(700)
  fs.writeFileSync(path.join(outDir, '22-narrow-overview.png'), (await win.webContents.capturePage()).toPNG())

  // 主体色切换：点侧栏底部的真实按钮，验证浅色主题下的排版与对比度
  win.setSize(1440, 920)
  await wait(500)
  const switched = await win.webContents
    .executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('.theme-opt')].find(
        (b) => b.getAttribute('aria-label') === '浅色主题'
      )
      btn?.click()
      return Boolean(btn)
    })()`)
    .catch(() => false)
  if (switched) {
    await wait(800)
    win.webContents.send('navigate', '/')
    await wait(900)
    fs.writeFileSync(path.join(outDir, '30-light-dashboard.png'), (await win.webContents.capturePage()).toPNG())
    win.webContents.send('navigate', '/videos')
    await wait(1100)
    // 复位筛选与选中：上一步的"需关注"会留下空列表，拍出来验证不了三栏
    await win.webContents.executeJavaScript(`(() => {
      const all = [...document.querySelectorAll('.seg-btn')].find((b) => b.textContent.trim().startsWith('全部'))
      all?.click()
      return Boolean(all)
    })()`)
    await wait(600)
    await win.webContents.executeJavaScript(`document.querySelector('.list-pane .item')?.click()`)
    await wait(1000)
    fs.writeFileSync(path.join(outDir, '31-light-videos.png'), (await win.webContents.capturePage()).toPNG())
    win.webContents.send('navigate', '/settings')
    await wait(900)
    fs.writeFileSync(path.join(outDir, '32-light-settings.png'), (await win.webContents.capturePage()).toPNG())
    win.webContents.send('navigate', '/compliance')
    await wait(900)
    fs.writeFileSync(path.join(outDir, '33-light-compliance.png'), (await win.webContents.capturePage()).toPNG())
    win.webContents.send('navigate', '/curves')
    await wait(1100)
    fs.writeFileSync(path.join(outDir, '35-light-curves.png'), (await win.webContents.capturePage()).toPNG())
    // 02 / 03 两块在浅色主题下的实际绘制：用标题定位而不是固定像素，
    // 免得卡片高度一变就滚过头，标题被吸顶栏压住
    const jumped = await win.webContents
      .executeJavaScript(`(() => {
        const head = [...document.querySelectorAll('.block-title')].find((h) =>
          h.textContent.includes('02 ·')
        )
        const card = head?.closest('.block')
        if (!card) return false
        card.scrollIntoView({ block: 'start' })
        return true
      })()`)
      .catch(() => false)
    await wait(800)
    fs.writeFileSync(path.join(outDir, '36-light-curves-retention.png'), (await win.webContents.capturePage()).toPNG())
    if (jumped) {
      // 再往下走一屏，把 03 和 04 的接缝一起拍进来
      await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('.content-flow')
        if (box) box.scrollTop = box.scrollTop + 620
        return Boolean(box)
      })()`)
      await wait(700)
      fs.writeFileSync(path.join(outDir, '37-light-curves-finish.png'), (await win.webContents.capturePage()).toPNG())
    }

    // 切回深色：既验证双向切换，也把用户偏好还原成默认值（截图会写进 localStorage）
    await win.webContents
      .executeJavaScript(`(() => {
        const btn = [...document.querySelectorAll('.theme-opt')].find(
          (b) => b.getAttribute('aria-label') === '深色主题'
        )
        btn?.click()
        return Boolean(btn)
      })()`)
      .catch(() => false)
    await wait(700)
    win.webContents.send('navigate', '/')
    await wait(800)
    fs.writeFileSync(path.join(outDir, '34-back-to-dark.png'), (await win.webContents.capturePage()).toPNG())
  }
}
