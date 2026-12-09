const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 1000, useContentSize: true, show: false, backgroundColor: '#eff1f4', webPreferences: { offscreen: true, contextIsolation: true } })
  try {
    await win.loadFile(path.resolve(__dirname, 'preview.html'))
    await win.webContents.executeJavaScript('document.fonts.ready')
    for (const skin of ['modern', 'studio', 'pro']) {
      await win.webContents.executeJavaScript(`(() => { document.body.dataset.skin = ${JSON.stringify(skin)}; document.body.className = ${JSON.stringify(skin)}; })()`)
      await new Promise((resolve) => setTimeout(resolve, 250))
      const out = path.resolve(__dirname, `preview-${skin}.png`)
      fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG())
      console.log(out)
    }
  } finally { win.destroy() }
  app.exit(0)
})
