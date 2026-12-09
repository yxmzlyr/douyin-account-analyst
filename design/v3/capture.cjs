const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')
const file = path.resolve(__dirname, 'preview.html')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 1120, useContentSize: true, show: false, backgroundColor: '#e9e6df', webPreferences: { offscreen: true, contextIsolation: true } })
  try {
    await win.loadFile(file)
    await win.webContents.executeJavaScript('document.fonts.ready')
    for (const skin of ['console', 'field', 'ledger']) {
      await win.webContents.executeJavaScript(`(() => { const v = variants[${JSON.stringify(skin)}]; document.body.dataset.skin = v.skin; document.body.className = v.skin; document.getElementById('direction').textContent = v.label.toUpperCase(); document.getElementById('name').textContent = v.n; document.getElementById('claim').textContent = v.sub; })()`)
      await new Promise((resolve) => setTimeout(resolve, 250))
      const image = await win.webContents.capturePage()
      const out = path.resolve(__dirname, `preview-${skin}.png`)
      fs.writeFileSync(out, image.toPNG())
      console.log(out)
    }
  } finally { win.destroy() }
  app.exit(0)
})
