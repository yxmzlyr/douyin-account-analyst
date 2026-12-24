/* Motion Lab · 交互脚本（无依赖，file:// 直接打开可用） */
(() => {
  'use strict'

  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s))

  /* ════════════════ 演示数据（与现役演示账号一致） ════════════════ */
  const PLAY30 = [3400, 3800, 3100, 4200, 4600, 3900, 4400, 5000, 4500, 5200, 5800, 5100, 5600, 6100, 5700, 6000, 6200, 7100, 6400, 8800, 9400, 10600, 9800, 9100, 11200, 12600, 11800, 13400, 14100, 15600]
  const EXIT30 = [46, 47, 45, 44, 48, 45, 43, 44, 42, 43, 45, 44, 46, 43, 42, 41, 44, 42, 41, 40, 41, 43, 42, 40, 39, 41, 38, 39, 37, 38]
  const FINISH30 = [40, 41, 42, 41, 43, 42, 44, 43, 45, 44, 43, 45, 46, 44, 45, 42, 45, 44, 46, 49, 48, 47, 50, 48, 49, 47, 50, 48, 51, 50]

  const SER = {
    play: { label: '播放量', short: '播放', sub: '每日播放量', vals: PLAY30 },
    exit: { label: '2 秒跳出', short: '2 秒跳出', sub: '每日 2 秒跳出率', vals: EXIT30 },
    finish: { label: '5 秒完播', short: '5 秒完播', sub: '每日 5 秒完播率', vals: FINISH30 }
  }

  const WORKS = [
    {
      title: '开头放了 15 秒空镜，数据直接掉到 700', date: '12/15', dateLong: '12 月 15 日', dur: '32s',
      play: 18400, playText: '1.8 万', exit: 62, f5: 22, score: 53.2, tag: '需复盘', tone: 'bad',
      advice: '开场第 3 秒才出现零件，前 2 秒没有任何信息。把成品画面提前到第一帧，再用同一版中段素材发一条对照。'
    },
    {
      title: '首帧给结果的 3 个写法，第 2 个最反直觉', date: '12/12', dateLong: '12 月 12 日', dur: '41s',
      play: 41200, playText: '4.1 万', exit: 31, f5: 64, score: 92.7, tag: '稳定', tone: 'good',
      advice: '开场直接给成品，2 秒跳出只有 31%。这条的钩子可以当模板复用，下一条只换案例、不换结构。'
    },
    {
      title: '完播率别再横向比了，先看你的时长', date: '12/11', dateLong: '12 月 11 日', dur: '36s',
      play: 26700, playText: '2.7 万', exit: 50, f5: 57, score: 78.4, tag: '稳定', tone: 'good',
      advice: '完播率要跟时长一起看：这条 36 秒、5 秒完播 57%，属于正常波动。先不用改，继续观察两条。'
    },
    {
      title: '新号前 5 条，决定系统怎么认识你', date: '12/09', dateLong: '12 月 9 日', dur: '45s',
      play: 22000, playText: '2.2 万', exit: 37, f5: 51, score: 86.1, tag: '稳定', tone: 'good',
      advice: '新号前 5 条决定系统怎么认识你。这条垂直度够，继续保持同一赛道，不要急着换选题。'
    },
    {
      title: '断崖掉播放的三个原因，别一上来就换号', date: '12/05', dateLong: '12 月 5 日', dur: '34s',
      play: 6100, playText: '6,100', exit: 58, f5: 28, score: 57.8, tag: '需复盘', tone: 'bad',
      advice: '标题写了「断崖掉播放」，但开头没有给出证据。要么把证据放到最前面，要么把标题改回具体现象。'
    },
    {
      title: '这是最好用的剪辑顺序，100% 提升完播', date: '12/03', dateLong: '12 月 3 日', dur: '52s',
      play: 9600, playText: '9,600', exit: 45, f5: 41, score: 69.0, tag: '待核对', tone: 'warn',
      advice: '标题里「100% 提升完播」属于绝对化表述，容易被平台判定为夸大。换成「我这样剪，完播从 41% 到 57%」更稳。'
    }
  ]

  /* 日期标签：以 2026-12-16 为最后一天往前推 30 天 */
  const LABELS = (() => {
    const out = []
    const end = new Date(2026, 11, 16)
    for (let i = 29; i >= 0; i--) {
      const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i)
      out.push(`${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`)
    }
    return out
  })()

  const DIRS = ['aurora', 'bento', 'paper', 'neon']
  let current = 'aurora'

  /* ════════════════ 轻提示 ════════════════ */
  let toastTimer = 0
  function toast(msg) {
    const el = $('#toast')
    if (!el) return
    el.textContent = msg
    el.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400)
  }

  /* ════════════════ 通用：数字滚动 ════════════════ */
  function fmtFor(el, v) {
    const kind = el.dataset.fmt || 'int'
    if (kind === 'wan') return (v / 10000).toFixed(1) + ' 万'
    if (kind === 'float') return v.toFixed(Number(el.dataset.dec || 1))
    if (kind === 'plain') return String(Math.round(v))
    return Math.round(v).toLocaleString('en-US')
  }

  function animateCounts(root) {
    $$('[data-count]', root).forEach((el) => {
      if (el.closest('.overlay')) return
      const target = Number(el.dataset.count)
      if (!Number.isFinite(target)) return
      const suffix = el.dataset.suffix || ''
      const token = (el.__tk = (el.__tk || 0) + 1)
      const t0 = performance.now()
      const dur = 900
      function step(now) {
        if (el.__tk !== token) return
        const p = Math.min(1, (now - t0) / dur)
        const e = 1 - Math.pow(1 - p, 3)
        el.textContent = fmtFor(el, target * e) + suffix
        if (p < 1) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
  }

  /* ════════════════ 通用：SVG 折线图 ════════════════ */
  let chartSeq = 0
  function smoothPath(pts) {
    if (!pts.length) return ''
    if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i]
      const p1 = pts[i]
      const p2 = pts[i + 1]
      const p3 = pts[i + 2] || p2
      const c1x = p1.x + (p2.x - p0.x) / 6
      const c1y = p1.y + (p2.y - p0.y) / 6
      const c2x = p2.x - (p3.x - p1.x) / 6
      const c2y = p2.y - (p3.y - p1.y) / 6
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    }
    return d
  }

  function renderChart(host, values, opts = {}) {
    const W = Math.max(160, Math.round(host.clientWidth) || opts.w || 600)
    const H = Math.max(80, Math.round(host.clientHeight) || opts.h || 200)
    const padL = opts.padL ?? 4
    const padR = opts.padR ?? 4
    const padT = opts.padT ?? 14
    const padB = opts.padB ?? 22
    const lo = Math.min(...values)
    const hi = Math.max(...values)
    const span = (hi - lo) || 1
    const padY = opts.padY ?? 0.16
    const min = opts.min ?? lo - span * padY
    const max = opts.max ?? hi + span * padY
    const range = (max - min) || 1
    const xs = values.map((_, i) => padL + (W - padL - padR) * (i / (values.length - 1)))
    const ys = values.map((v) => padT + (H - padT - padB) * (1 - (v - min) / range))
    const pts = xs.map((x, i) => ({ x, y: ys[i] }))
    const line = smoothPath(pts)
    const area = `${line} L ${xs[xs.length - 1].toFixed(1)} ${(H - padB).toFixed(1)} L ${xs[0].toFixed(1)} ${(H - padB).toFixed(1)} Z`
    const gid = `mc${++chartSeq}`
    const gc = opts.grid ?? 4
    let grid = ''
    for (let i = 0; i < gc; i++) {
      const y = padT + (H - padT - padB) * (i / (gc - 1))
      grid += `<line class="gridline" x1="${padL}" x2="${W - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`
    }
    let dots = ''
    if (opts.dots !== false) {
      dots = pts.map((p, i) => `<circle class="dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${opts.dotR ?? 2.5}" fill="${opts.dotFill || opts.strokeTo || opts.stroke || 'currentColor'}" style="animation-delay:${(0.28 + i * 0.03).toFixed(2)}s"/>`).join('')
    }
    let labels = ''
    if (opts.labels && opts.labels.length) {
      const n = opts.labels.length
      const idxs = opts.labelIdx || (n <= 7 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1])
      labels = idxs.filter((v, i, a) => a.indexOf(v) === i).map((i) => {
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
        return `<text class="axis" x="${xs[i].toFixed(1)}" y="${H - 4}" text-anchor="${anchor}">${opts.labels[i]}</text>`
      }).join('')
    }
    const sFrom = opts.strokeFrom || opts.stroke || '#7c6cff'
    const sTo = opts.strokeTo || opts.stroke || sFrom
    host.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${opts.aria || '趋势图'}">
      <defs>
        <linearGradient id="${gid}f" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${opts.fill || sFrom}" stop-opacity="${opts.fillOpacity ?? 0.28}"/>
          <stop offset="1" stop-color="${opts.fill || sFrom}" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="${gid}s" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${sFrom}"/>
          <stop offset="1" stop-color="${sTo}"/>
        </linearGradient>
      </defs>
      <g class="grid">${grid}</g>
      <path class="area" d="${area}" fill="url(#${gid}f)"/>
      <path class="line" pathLength="1" d="${line}" stroke="url(#${gid}s)"/>
      <g class="dots">${dots}</g>
      ${labels}
    </svg>`
    host.__meta = { W, H, padL, padR, padT, padB, xs, ys }
    host.__values = values
  }

  /* ════════════════ 01 · AURORA GLASS ════════════════ */
  const au = $('.w-aurora')
  const stateAu = { metric: 'play', range: 14 }

  const auTotal = $('[data-au-total]', au)
  if (auTotal) auTotal.removeAttribute('data-count')

  function syncAu() {
    $$('[data-au-metric] button', au).forEach((b) => b.classList.toggle('on', b.dataset.m === stateAu.metric))
    $$('[data-au-range] button', au).forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === stateAu.range))
  }

  function auValues() {
    const n = stateAu.range
    return SER[stateAu.metric].vals.slice(30 - n)
  }

  function auSummary(metric, values) {
    if (metric === 'play') {
      const total = values.reduce((a, b) => a + b, 0)
      return { main: total.toLocaleString('en-US'), fmt: (v) => Math.round(v).toLocaleString('en-US'), unit: '次播放', delta: '↑ 8.4% 较上周期', good: true }
    }
    const avg = values.reduce((a, b) => a + b, 0) / values.length
    return {
      main: avg.toFixed(1) + '%',
      fmt: (v) => v.toFixed(1) + '%',
      unit: metric === 'exit' ? '窗口均值 · 越低越好' : '窗口均值',
      delta: metric === 'exit' ? '↓ 2.1pt 较上周期' : '↑ 3.2pt 较上周期',
      good: true
    }
  }

  function tweenText(el, target, fmt) {
    if (!el) return
    const token = (el.__tk = (el.__tk || 0) + 1)
    const t0 = performance.now()
    const dur = 680
    function step(now) {
      if (el.__tk !== token) return
      const p = Math.min(1, (now - t0) / dur)
      const e = 1 - Math.pow(1 - p, 3)
      el.textContent = fmt(target * e)
      if (p < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  function drawAurora() {
    const host = $('[data-au-chart]', au)
    if (!host || !host.clientWidth) return
    const { metric, range } = stateAu
    const vals = auValues()
    const labels = LABELS.slice(30 - range)
    const s = SER[metric]
    const colors = {
      play: { strokeFrom: '#7c6cff', strokeTo: '#4cc9f0', fill: '#7c6cff', fillOpacity: 0.32, dotFill: '#9fd8ff' },
      exit: { strokeFrom: '#f0abfc', strokeTo: '#fb7185', fill: '#e879f9', fillOpacity: 0.22, dotFill: '#fbcfe8' },
      finish: { strokeFrom: '#34d399', strokeTo: '#7dd3fc', fill: '#34d399', fillOpacity: 0.24, dotFill: '#a7f3d0' }
    }[metric]
    renderChart(host, vals, { ...colors, labels, grid: 4, padB: 22, padT: 12, aria: `${s.label} 近 ${range} 天走势` })

    const sum = auSummary(metric, vals)
    const totalSum = vals.reduce((a, b) => a + b, 0)
    // 播放量看合计；跳出率 / 完播率看窗口均值
    tweenText(auTotal, metric === 'play' ? totalSum : totalSum / vals.length, sum.fmt)
    $('[data-au-unit]', au).textContent = sum.unit
    const delta = $('[data-au-delta]', au)
    delta.textContent = sum.delta
    delta.className = sum.good ? 'up' : 'warn'
    $('[data-au-sub]', au).textContent = `近 ${range} 天 · ${s.sub}`
    const legend = $('.au-legend', au)
    if (legend) legend.innerHTML = `<i></i>${s.label} · 近 ${range} 天窗口`
  }

  $$('[data-au-metric] button', au).forEach((b) =>
    b.addEventListener('click', () => {
      stateAu.metric = b.dataset.m
      syncAu()
      drawAurora()
    })
  )
  $$('[data-au-range] button', au).forEach((b) =>
    b.addEventListener('click', () => {
      stateAu.range = Number(b.dataset.r)
      syncAu()
      drawAurora()
    })
  )

  // 光标聚光
  const auSpot = $('.au-spot', au)
  au.addEventListener('pointermove', (e) => {
    const r = au.getBoundingClientRect()
    if (auSpot) auSpot.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px) translate(-50%, -50%)`
  })

  // 四项维度展开
  const auBdBtn = $('[data-au-breakdown-toggle]', au)
  const auBd = $('[data-au-breakdown]', au)
  if (auBdBtn && auBd) {
    auBdBtn.addEventListener('click', () => {
      const open = auBd.classList.toggle('open')
      auBdBtn.textContent = open ? '收起四项维度 ↑' : '展开四项维度 ↓'
    })
  }

  // 待复盘列表
  const auList = $('[data-au-works]', au)
  function renderAuroraWorks() {
    if (!auList) return
    auList.innerHTML = WORKS.slice(0, 4).map((w, i) => `
      <button type="button" class="au-work" data-open-work="${i}">
        <span class="au-work-t"><b>${w.title}</b><small>${w.date} · ${w.dur} · ${w.playText} 播放</small></span>
        <span class="au-work-m"><em>2 秒跳出 ${w.exit}%</em><em>5 秒完播 ${w.f5}%</em></span>
        <span class="au-work-tag ${w.tone}">${w.tag}</span>
      </button>`).join('')
  }

  /* ════════════════ 02 · BENTO BLOOM ════════════════ */
  const be = $('.w-bento')
  const stateBe = { metric: 'play', filter: 'all', palette: 'lemon' }

  function drawBento() {
    const host = $('[data-be-chart]', be)
    if (!host || !host.clientWidth) return
    const m = stateBe.metric
    const vals = SER[m].vals.slice(16)
    const labels = LABELS.slice(16)
    // 折线 / 面积颜色跟着当前配色（CSS 变量）走
    const cs = getComputedStyle(be)
    const readVar = (name, fallback) => cs.getPropertyValue(name).trim() || fallback
    const lineColor = readVar('--be-text', '#14150F')
    const fillColor = m === 'play' ? readVar('--be-lime', '#D8F25E') : m === 'exit' ? readVar('--be-coral', '#FF9778') : readVar('--be-lilac', '#C9B8FF')
    const colors = { strokeFrom: lineColor, strokeTo: lineColor, fill: fillColor, fillOpacity: m === 'exit' ? 0.55 : 0.68, dotFill: lineColor }
    renderChart(host, vals, { ...colors, labels, labelIdx: [0, 4, 9, 13], dots: true, dotR: 2.6, grid: 3, padB: 20, padT: 10, aria: `${SER[m].label}近 14 天走势` })
    const sumEl = $('[data-be-total]', be)
    const deltaEl = $('[data-be-delta]', be)
    if (m === 'play') {
      const total = vals.reduce((a, b) => a + b, 0)
      sumEl.textContent = (total / 10000).toFixed(1) + ' 万'
      deltaEl.textContent = '↑ 8.4% 较上周期 · 近 14 天'
    } else {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length
      sumEl.textContent = avg.toFixed(1) + '%'
      deltaEl.textContent = (m === 'exit' ? '↓ 2.1pt 较上周期' : '↑ 3.2pt 较上周期') + ' · 近 14 天'
    }
  }
  $$('[data-be-metric] button', be).forEach((b) =>
    b.addEventListener('click', () => {
      stateBe.metric = b.dataset.m
      $$('[data-be-metric] button', be).forEach((x) => x.classList.toggle('on', x === b))
      drawBento()
    })
  )

  const beRows = $('[data-be-works]', be)
  function renderBentoWorks() {
    if (!beRows) return
    const f = stateBe.filter
    const list = WORKS.map((w, i) => ({ ...w, i })).filter((w) => f === 'all' || (f === 'bad' ? w.tone === 'bad' : f === 'good' ? w.tone === 'good' : true))
    beRows.innerHTML = list.map((w, k) => `
      <button type="button" class="be-row" data-open-work="${w.i}" data-tag="${w.tone}" style="animation-delay:${(k * 0.04).toFixed(2)}s">
        <span class="be-dot"></span>
        <span class="be-row-title">${w.title}</span>
        <span class="be-row-meta">${w.playText} 播放 · 跳出 ${w.exit}%</span>
        <span class="be-row-tag ${w.tone}">${w.tag}</span>
      </button>`).join('')
  }
  $$('[data-be-filter] button', be).forEach((b) =>
    b.addEventListener('click', () => {
      stateBe.filter = b.dataset.f
      $$('[data-be-filter] button', be).forEach((x) => x.classList.toggle('on', x === b))
      renderBentoWorks()
    })
  )

  // 配色切换：换 data-palette，卡片颜色通过 CSS 变量过渡，图表按新配色重绘
  function applyBentoPalette(key) {
    const valid = ['lemon', 'mint', 'berry', 'caramel', 'glacier', 'midnight']
    stateBe.palette = valid.includes(key) ? key : 'lemon'
    be.dataset.palette = stateBe.palette
    $$('[data-be-palette] button', be).forEach((x) => x.classList.toggle('on', x.dataset.pal === stateBe.palette))
    drawBento()
  }
  $$('[data-be-palette] button', be).forEach((b) => b.addEventListener('click', () => applyBentoPalette(b.dataset.pal)))

  // 卡片倾斜 + 跟随高光
  $$('.be-tile[data-tilt]', be).forEach((tile) => {
    tile.addEventListener('pointermove', (e) => {
      const r = tile.getBoundingClientRect()
      const px = (e.clientX - r.left) / r.width
      const py = (e.clientY - r.top) / r.height
      tile.style.setProperty('--ry', ((px - 0.5) * 5.5).toFixed(2) + 'deg')
      tile.style.setProperty('--rx', ((0.5 - py) * 4.2).toFixed(2) + 'deg')
      tile.style.setProperty('--ty', '-3px')
      tile.style.setProperty('--px', (px * 100).toFixed(0) + '%')
      tile.style.setProperty('--py', (py * 100).toFixed(0) + '%')
    })
    tile.addEventListener('pointerleave', () => {
      tile.style.removeProperty('--rx')
      tile.style.removeProperty('--ry')
      tile.style.removeProperty('--ty')
    })
  })

  /* ════════════════ 03 · PAPER MOTION ════════════════ */
  const paper = $('.w-paper')
  const statePa = { metric: 'play' }

  function drawPaper() {
    const host = $('[data-pa-chart]', paper)
    if (!host || !host.clientWidth) return
    const m = statePa.metric
    const vals = SER[m].vals.slice(16)
    const labels = LABELS.slice(16)
    renderChart(host, vals, {
      stroke: '#C4492C', strokeTo: '#C4492C', fill: '#C4492C', fillOpacity: 0.08,
      labels, labelIdx: [0, 4, 9, 13], dots: false, grid: 4, padB: 22, padT: 12, aria: `${SER[m].label}近 14 天走势`
    })
    const total = $('[data-pa-total]', paper)
    const unit = $('[data-pa-unit]', paper)
    const delta = $('[data-pa-delta]', paper)
    if (m === 'play') {
      total.textContent = vals.reduce((a, b) => a + b, 0).toLocaleString('en-US')
      unit.textContent = '次播放'
      delta.textContent = '↑ 8.4% 较上周期'
    } else {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length
      total.textContent = avg.toFixed(1) + '%'
      unit.textContent = '14 天均值'
      delta.textContent = m === 'exit' ? '↓ 2.1pt 较上周期' : '↑ 3.2pt 较上周期'
    }
  }
  $$('[data-pa-metric] button', paper).forEach((b) =>
    b.addEventListener('click', () => {
      statePa.metric = b.dataset.m
      $$('[data-pa-metric] button', paper).forEach((x) => x.classList.toggle('on', x === b))
      drawPaper()
    })
  )

  const paTrack = $('[data-pa-track]', paper)
  const paPrev = $('[data-pa-prev]', paper)
  const paNext = $('[data-pa-next]', paper)

  function renderPaperWorks() {
    if (!paTrack) return
    paTrack.innerHTML = WORKS.map((w, i) => `
      <button type="button" class="pa-work" data-open-work="${i}">
        <span class="pa-work-top"><span>No.0${i + 1}　${w.date}</span><span class="pa-work-go">→</span></span>
        <h3>${w.title}</h3>
        <div class="pa-work-metrics">
          <span>播放<b>${w.playText}</b></span>
          <span>2 秒跳出<b>${w.exit}%</b></span>
          <span>5 秒完播<b>${w.f5}%</b></span>
        </div>
        <span class="pa-work-tag">${w.tag} · ${w.dur}</span>
      </button>`).join('')
  }

  function updatePaArrows() {
    if (!paTrack || !paPrev || !paNext) return
    const max = paTrack.scrollWidth - paTrack.clientWidth
    paPrev.disabled = paTrack.scrollLeft <= 4
    paNext.disabled = paTrack.scrollLeft >= max - 4
  }
  if (paTrack) {
    paPrev?.addEventListener('click', () => paTrack.scrollBy({ left: -366, behavior: 'smooth' }))
    paNext?.addEventListener('click', () => paTrack.scrollBy({ left: 366, behavior: 'smooth' }))
    paTrack.addEventListener('scroll', updatePaArrows, { passive: true })
  }

  $$('.pa-check', paper).forEach((btn) =>
    btn.addEventListener('click', () => btn.classList.toggle('on'))
  )

  const paScrollBtn = $('[data-pa-scroll]', paper)
  if (paScrollBtn) {
    paScrollBtn.addEventListener('click', () => {
      document.getElementById('pa-trend')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  /* ════════════════ 04 · NEON LEDGER ════════════════ */
  const ne = $('.w-neon')
  const stateNe = { metric: 'play' }

  function neFmtValue(m, v) {
    return m === 'play' ? Math.round(v).toLocaleString('en-US') : v.toFixed(1) + '%'
  }

  function onNeMove(e) {
    const host = e.currentTarget
    const meta = host.__meta
    const vals = host.__values
    if (!meta || !vals) return
    const r = host.getBoundingClientRect()
    const x = Math.min(Math.max(e.clientX - r.left, meta.padL), meta.W - meta.padR)
    const frac = (x - meta.padL) / ((meta.W - meta.padL - meta.padR) || 1)
    const idx = Math.min(vals.length - 1, Math.max(0, Math.round(frac * (vals.length - 1))))
    const px = meta.xs[idx]
    const py = meta.ys[idx]
    const cross = host.querySelector('.ne-cross')
    if (!cross) return
    cross.classList.add('show')
    const line = cross.querySelector('.ne-cross-line')
    const dot = cross.querySelector('.ne-cross-dot')
    const tip = cross.querySelector('.ne-tip')
    line.style.left = px + 'px'
    dot.style.left = px + 'px'
    dot.style.top = (py + 1) + 'px'
    tip.style.left = Math.min(Math.max(px, 52), meta.W - 52) + 'px'
    tip.style.top = py + 'px'
    const m = stateNe.metric
    tip.querySelector('span').textContent = LABELS[16 + idx] + ' · ' + SER[m].short
    tip.querySelector('b').textContent = neFmtValue(m, vals[idx])
  }

  function drawNeon() {
    const host = $('[data-ne-chart]', ne)
    if (!host || !host.clientWidth) return
    const m = stateNe.metric
    const vals = SER[m].vals.slice(16)
    const labels = LABELS.slice(16)
    renderChart(host, vals, {
      strokeFrom: '#C8FF3D', strokeTo: '#5CE1E6', fill: '#C8FF3D', fillOpacity: 0.16,
      labels, labelIdx: [0, 4, 9, 13], dots: true, dotR: 2.4, dotFill: '#C8FF3D', grid: 4, padB: 22, padT: 12, aria: `${SER[m].label}近 14 天走势`
    })
    const cross = document.createElement('div')
    cross.className = 'ne-cross'
    cross.innerHTML = '<i class="ne-cross-line"></i><i class="ne-cross-dot"></i><div class="ne-tip"><span></span><b></b></div>'
    host.appendChild(cross)
    if (!host.__neBound) {
      host.__neBound = true
      host.addEventListener('pointermove', onNeMove)
      host.addEventListener('pointerleave', () => host.querySelector('.ne-cross')?.classList.remove('show'))
    }
    const totalEl = $('[data-ne-total]', ne)
    const deltaEl = $('[data-ne-delta]', ne)
    if (m === 'play') {
      const total = vals.reduce((a, b) => a + b, 0)
      totalEl.textContent = (total / 10000).toFixed(1) + ' 万次播放'
      deltaEl.textContent = '↑ 8.4% 较上周期'
    } else {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length
      totalEl.textContent = '均值 ' + avg.toFixed(1) + '%'
      deltaEl.textContent = m === 'exit' ? '↓ 2.1pt 较上周期' : '↑ 3.2pt 较上周期'
    }
    $('[data-ne-sub]', ne).textContent = `近 14 天 · ${SER[m].sub}`
  }
  $$('[data-ne-metric] button', ne).forEach((b) =>
    b.addEventListener('click', () => {
      stateNe.metric = b.dataset.m
      $$('[data-ne-metric] button', ne).forEach((x) => x.classList.toggle('on', x === b))
      drawNeon()
    })
  )

  const neRows = $('[data-ne-rows]', ne)
  function renderNeonRows() {
    if (!neRows) return
    neRows.innerHTML = WORKS.map((w, i) => `
      <button type="button" class="ne-row" data-open-work="${i}">
        <span class="ne-idx">${String(i + 1).padStart(2, '0')}</span>
        <span class="ne-title">${w.title}</span>
        <span class="ne-v">${w.playText}</span>
        <span class="ne-v${w.exit >= 55 ? ' ne-vwarn' : ''}">${w.exit}%</span>
        <span class="ne-v">${w.f5}%</span>
        <span class="ne-tag ${w.tone}">${w.tag}</span>
      </button>`).join('')
  }

  /* ════════════════ 作品详情浮层 ════════════════ */
  function closeOverlays() {
    $$('.overlay.open').forEach((o) => o.classList.remove('open'))
  }

  function openWork(i) {
    const w = WORKS[i]
    if (!w) return
    closeOverlays()
    if (current === 'aurora') {
      const ov = $('.au-drawer', au)
      $('[data-d-title]', ov).textContent = w.title
      $('[data-d-metrics]', ov).innerHTML = [
        ['播放', w.playText], ['2 秒跳出', w.exit + '%'], ['5 秒完播', w.f5 + '%'], ['作品分', w.score.toFixed(1)]
      ].map(([k, v]) => `<div class="au-d-met"><span>${k}</span><b>${v}</b></div>`).join('')
      $('[data-d-advice]', ov).textContent = w.advice
      ov.classList.add('open')
    } else if (current === 'bento') {
      const ov = $('.be-modal', be)
      $('[data-be-title]', ov).textContent = w.title
      $('[data-be-metrics]', ov).innerHTML = [
        ['播放', w.playText], ['2 秒跳出', w.exit + '%'], ['5 秒完播', w.f5 + '%'], ['作品分', w.score.toFixed(1)]
      ].map(([k, v]) => `<div class="be-m-met"><span>${k}</span><b>${v}</b></div>`).join('')
      $('[data-be-advice]', ov).textContent = w.advice
      ov.classList.add('open')
    } else if (current === 'paper') {
      const ov = $('.pa-modal', paper)
      $('[data-pa-date]', ov).textContent = w.dateLong + ' · ' + w.dur
      $('[data-pa-title]', ov).textContent = w.title
      $('[data-pa-metrics]', ov).innerHTML = [
        ['播放', w.playText], ['2 秒跳出', w.exit + '%'], ['5 秒完播', w.f5 + '%'], ['作品分', w.score.toFixed(1)]
      ].map(([k, v]) => `<div class="pa-m-met"><span>${k}</span><b>${v}</b></div>`).join('')
      $('[data-pa-advice]', ov).textContent = w.advice
      ov.classList.add('open')
    } else if (current === 'neon') {
      const ov = $('.ne-drawer', ne)
      $('[data-ne-d-date]', ov).textContent = w.dateLong + ' · ' + w.dur
      $('[data-ne-d-title]', ov).textContent = w.title
      $('[data-ne-d-metrics]', ov).innerHTML = [
        ['播放', w.playText], ['2 秒跳出', w.exit + '%'], ['5 秒完播', w.f5 + '%'], ['作品分', w.score.toFixed(1)]
      ].map(([k, v]) => `<div class="ne-d-met"><span>${k}</span><b>${v}</b></div>`).join('')
      $('[data-ne-d-advice]', ov).textContent = w.advice
      ov.classList.add('open')
    }
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      closeOverlays()
      return
    }
    if (e.target.classList && e.target.classList.contains('overlay')) {
      closeOverlays()
      return
    }
    const opener = e.target.closest('[data-open-work]')
    if (opener) {
      e.preventDefault()
      openWork(Number(opener.dataset.openWork))
      return
    }
    const t = e.target.closest('[data-toast]')
    if (t) {
      toast(t.dataset.toast)
    }
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOverlays()
  })

  /* ════════════════ 方向切换 ════════════════ */
  function redraw(id) {
    if (id === 'aurora') drawAurora()
    else if (id === 'bento') drawBento()
    else if (id === 'paper') {
      drawPaper()
      updatePaArrows()
    } else if (id === 'neon') drawNeon()
  }

  function activate(id) {
    if (id === 'aurora') {
      syncAu()
      drawAurora()
      animateCounts(au)
    } else if (id === 'bento') {
      be.dataset.palette = stateBe.palette
      drawBento()
      renderBentoWorks()
      animateCounts(be)
    } else if (id === 'paper') {
      paper.classList.remove('in')
      void paper.offsetWidth
      paper.classList.add('in')
      drawPaper()
      renderPaperWorks()
      updatePaArrows()
      animateCounts(paper)
    } else if (id === 'neon') {
      drawNeon()
      animateCounts(ne)
    }
  }

  function showDirection(id) {
    if (!DIRS.includes(id)) id = 'aurora'
    current = id
    document.body.dataset.dir = id
    $$('.world').forEach((w) => w.classList.toggle('active', w.dataset.w === id))
    $$('.labbar .lab-btn').forEach((b) => b.classList.toggle('on', b.dataset.dir === id))
    closeOverlays()
    try {
      history.replaceState(null, '', '#' + id)
    } catch (err) {
      location.hash = id
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (current === id) activate(id)
    }))
  }
  window.__showDirection = showDirection

  $$('.labbar .lab-btn').forEach((b) => b.addEventListener('click', () => showDirection(b.dataset.dir)))
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const i = DIRS.indexOf(current)
      const next = DIRS[(i + (e.key === 'ArrowRight' ? 1 : -1) + DIRS.length) % DIRS.length]
      showDirection(next)
    }
  })

  let resizeTimer = 0
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => redraw(current), 160)
  })

  /* ════════════════ 启动 ════════════════ */
  renderAuroraWorks()
  renderNeonRows()
  // Bento / Paper 的作品在 activate 里会渲染；这里先渲染一次，保证截图/切换前没有空白态
  renderBentoWorks()
  renderPaperWorks()

  const initial = (location.hash || '').replace('#', '')
  showDirection(DIRS.includes(initial) ? initial : 'aurora')
})()
