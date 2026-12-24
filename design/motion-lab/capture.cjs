/**
 * Motion Lab 截图脚本：用 Electron 离屏渲染四套方向稿，各出一张 1440×920 预览图。
 * 用法：node_modules/electron/dist/electron.exe design/motion-lab/capture.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const dir = __dirname
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    useContentSize: true,
    show: false,
    backgroundColor: '#06070f',
    webPreferences: { offscreen: true, contextIsolation: true }
  })
  try {
    await win.loadFile(path.join(dir, 'index.html'))
    await win.webContents.executeJavaScript('document.fonts.ready')
    await new Promise((r) => setTimeout(r, 600))
    for (const id of ['aurora', 'bento', 'paper', 'neon']) {
      await win.webContents.executeJavaScript(`window.__showDirection(${JSON.stringify(id)})`)
      await win.webContents.executeJavaScript(`document.body.classList.add('capture')`)
      await new Promise((r) => setTimeout(r, 1500))
      const image = await win.webContents.capturePage()
      const out = path.join(dir, `preview-${id}.png`)
      fs.writeFileSync(out, image.toPNG())
      console.log('captured', out)
    }
    // Bento 的 6 套配色各出一张（preview-bento.png 是默认的柠檬苏打）
    for (const pal of ['lemon', 'mint', 'berry', 'caramel', 'glacier', 'midnight']) {
      await win.webContents.executeJavaScript(`window.__showDirection('bento')`)
      await new Promise((r) => setTimeout(r, 300))
      await win.webContents.executeJavaScript(`document.querySelector('.be-pal-btn[data-pal="${pal}"]').click()`)
      await new Promise((r) => setTimeout(r, 1000))
      const image = await win.webContents.capturePage()
      const out = path.join(dir, pal === 'lemon' ? 'preview-bento.png' : `preview-bento-${pal}.png`)
      fs.writeFileSync(out, image.toPNG())
      console.log('captured', out)
    }
  } finally {
    win.destroy()
  }
  app.exit(0)
})
