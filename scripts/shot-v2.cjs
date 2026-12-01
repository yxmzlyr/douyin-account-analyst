// 设计稿截图核对工具：npx electron scripts/shot-v2.cjs design/v2/*.html
// 按 1240x880 视口截图，输出到 .capture/v2/<name>.png
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')

const files = process.argv.slice(2).filter((a) => a.toLowerCase().endsWith('.html'))

app.whenReady().then(async () => {
  if (!files.length) {
    console.error('no html input')
    app.exit(2)
    return
  }
  const outDir = path.resolve(__dirname, '..', '.capture', 'v2')
  fs.mkdirSync(outDir, { recursive: true })

  for (const rel of files) {
    const abs = path.resolve(rel)
    const name = path.basename(abs, '.html')
    const win = new BrowserWindow({
      width: 1240,
      height: 880,
      useContentSize: true,
      show: false,
      backgroundColor: '#e6e6e3',
      webPreferences: { offscreen: true, contextIsolation: true },
    })
    try {
      await win.loadFile(abs)
      await new Promise((r) => setTimeout(r, 700))
      const metrics = await win.webContents.executeJavaScript(`(() => {
        const s = document.getElementById('screen')
        const b = document.body
        return {
          screen: s ? { w: s.scrollWidth, h: s.scrollHeight, cw: s.clientWidth, ch: s.clientHeight } : null,
          body: { sw: b.scrollWidth, sh: b.scrollHeight },
          overflowX: b.scrollWidth > window.innerWidth,
          docH: document.documentElement.scrollHeight,
        }
      })()`)
      if (process.env.TALL === '1') {
        const h = await win.webContents.executeJavaScript('document.documentElement.scrollHeight')
        win.setContentSize(1240, Math.min(Math.max(h, 880), 5000))
        await new Promise((r) => setTimeout(r, 500))
      }
      const img = await win.webContents.capturePage()
      const out = path.join(outDir, name + '.png')
      fs.writeFileSync(out, img.toPNG())
      console.log(JSON.stringify({ name, out, metrics }))
    } catch (e) {
      console.error(name, 'FAILED', e && e.message)
    } finally {
      win.destroy()
    }
  }
  app.exit(0)
})
