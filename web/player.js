// BLOODBOY player bridge.
// Blood UI (Wasm) paints the console shell and controls through host.js.
// This file steps the emulator every animation frame, paints the 160x144
// framebuffer on #game, forwards the keyboard, and loads ROM files.

const GAME_W = 160
const GAME_H = 144
const FB_BYTES = GAME_W * GAME_H * 4

const fitEl = document.getElementById('fit')
const stageEl = document.getElementById('stage')
const gameEl = document.getElementById('game')
const gctx = gameEl.getContext('2d', { alpha: false })
const fileInput = document.getElementById('rom-file')
const savInput = document.getElementById('sav-file')
const stateInput = document.getElementById('state-file')
const remapEl = document.getElementById('remap')
const mobileScreen = document.getElementById('mobile-screen')
const mobileCtx = mobileScreen ? mobileScreen.getContext('2d', { alpha: false }) : null
const mobileRomEl = document.getElementById('mobile-rom')
const mobileBar = document.getElementById('mobile-bar')

// Game Boy button bits on the joypad byte.
const CONTROL_SPEC = [
  { id: 'right', bit: 0x01, label: 'D-Pad Right', key: 'ArrowRight', pad: 15 },
  { id: 'left', bit: 0x02, label: 'D-Pad Left', key: 'ArrowLeft', pad: 14 },
  { id: 'up', bit: 0x04, label: 'D-Pad Up', key: 'ArrowUp', pad: 12 },
  { id: 'down', bit: 0x08, label: 'D-Pad Down', key: 'ArrowDown', pad: 13 },
  { id: 'a', bit: 0x10, label: 'A', key: 'KeyZ', pad: 0 },
  { id: 'b', bit: 0x20, label: 'B', key: 'KeyX', pad: 1 },
  { id: 'select', bit: 0x40, label: 'Select', key: 'ShiftLeft', pad: 8 },
  { id: 'start', bit: 0x80, label: 'Start', key: 'Enter', pad: 9 },
]
const CONTROLS_KEY = 'bloodboy:controls'
let controls = loadControls()
let KEYMAP = {}
let remapCapture = null

function defaultControls() {
  const o = {}
  for (const a of CONTROL_SPEC) o[a.id] = { key: a.key, pad: a.pad }
  return o
}

function loadControls() {
  const o = defaultControls()
  try {
    const raw = localStorage.getItem(CONTROLS_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      for (const a of CONTROL_SPEC) {
        const v = saved && saved[a.id]
        if (v && typeof v.key === 'string' && v.key) o[a.id].key = v.key
        if (v && Number.isInteger(v.pad) && v.pad >= 0 && v.pad < 32) o[a.id].pad = v.pad
      }
    }
  } catch {}
  return o
}

function saveControls() {
  try { localStorage.setItem(CONTROLS_KEY, JSON.stringify(controls)) } catch {}
}

function rebuildKeymap() {
  const m = {}
  for (const a of CONTROL_SPEC) {
    const k = controls[a.id] && controls[a.id].key
    if (k) m[k] = a.bit
  }
  if (controls.select && controls.select.key === 'ShiftLeft') m.ShiftRight = 0x40
  KEYMAP = m
}
rebuildKeymap()

function keyLabel(code) {
  if (!code) return 'NONE'
  return String(code).replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '').toUpperCase()
}

function isRemapOpen() {
  return !!remapEl && !remapEl.hidden
}

function renderRemap() {
  const rows = document.getElementById('remap-rows')
  if (!rows) return
  rows.textContent = ''
  for (const a of CONTROL_SPEC) {
    const row = document.createElement('div')
    row.className = 'row'
    const name = document.createElement('span')
    name.textContent = a.label
    const kb = document.createElement('button')
    kb.type = 'button'
    const capturingKey = remapCapture && remapCapture.id === a.id && remapCapture.type === 'key'
    kb.textContent = capturingKey ? 'PRESS KEY...' : keyLabel(controls[a.id].key)
    if (capturingKey) kb.classList.add('capturing')
    kb.addEventListener('click', () => {
      remapCapture = { id: a.id, type: 'key' }
      held.clear()
      pendingMask = 0
      syncButtons()
      renderRemap()
    })
    const pad = document.createElement('button')
    pad.type = 'button'
    const capturingPad = remapCapture && remapCapture.id === a.id && remapCapture.type === 'pad'
    pad.textContent = capturingPad ? 'PRESS BUTTON...' : `PAD ${controls[a.id].pad}`
    if (capturingPad) pad.classList.add('capturing')
    pad.addEventListener('click', () => {
      remapCapture = { id: a.id, type: 'pad' }
      held.clear()
      pendingMask = 0
      syncButtons()
      renderRemap()
    })
    row.appendChild(name)
    row.appendChild(kb)
    row.appendChild(pad)
    rows.appendChild(row)
  }
}

function openRemap() {
  if (!remapEl) return
  remapEl.hidden = false
  remapCapture = null
  held.clear()
  padMask = 0
  pendingMask = 0
  syncButtons()
  renderRemap()
}

function closeRemap() {
  if (!remapEl) return
  remapCapture = null
  remapEl.hidden = true
  syncButtons()
}

function captureKey(code) {
  if (!remapCapture || remapCapture.type !== 'key') return
  controls[remapCapture.id].key = code
  saveControls()
  rebuildKeymap()
  remapCapture = null
  renderRemap()
}

function capturePad(idx) {
  if (!remapCapture || remapCapture.type !== 'pad') return
  controls[remapCapture.id].pad = idx
  saveControls()
  remapCapture = null
  renderRemap()
}

const remapCloseBtn = document.getElementById('remap-close')
if (remapCloseBtn) remapCloseBtn.addEventListener('click', closeRemap)
const remapResetBtn = document.getElementById('remap-reset')
if (remapResetBtn) remapResetBtn.addEventListener('click', () => {
  controls = defaultControls()
  saveControls()
  rebuildKeymap()
  remapCapture = null
  renderRemap()
})

const held = new Set()
let buttons = 0
let heldMask = 0
let padMask = 0
let fastHeld = false
let mutedState = false
let volumeIdx = 3
try {
  const savedVol = parseInt(localStorage.getItem('bloodboy:volume') || '3', 10)
  if (savedVol >= 0 && savedVol <= 3) volumeIdx = savedVol
} catch {}
let framesRun = 0

function audioGain() {
  return mutedState ? 0 : (volumeIdx + 1) * 0.2
}
let lastRunning = null
let lastMuteLabel = null

function setFast(on) {
  if (fastHeld === on) return
  fastHeld = on
  if (started && typeof ex.gb_set_fast === 'function') ex.gb_set_fast(handle, on)
}
// Quick taps can start and end between two animation frames. Latch every press
// into pending so the next emulated frame always samples it at least once.
let pendingMask = 0

// On-screen buttons for touch devices. Each active pointer holds one bit.
const touchPointers = new Map()
const touchCounts = new Map()
function touchMask() {
  let mask = 0
  for (const [bit, count] of touchCounts) {
    if (count > 0) mask |= bit
  }
  return mask
}

function syncButtons() {
  let mask = 0
  for (const code of held) mask |= KEYMAP[code] || 0
  heldMask = mask
  buttons = heldMask | pendingMask | padMask | touchMask()
}

// Gamepads with remappable button indices (default standard mapping) and stick.
let lastPadButtons = new Set()
function pollGamepads() {
  let mask = 0
  try {
    const pads = navigator.getGamepads ? navigator.getGamepads() : []
    const currentButtons = new Set()
    for (const gp of pads) {
      if (!gp || !gp.connected) continue
      const b = gp.buttons || []
      const pressed = i => !!(b[i] && (b[i].pressed || b[i].value > 0.5))
      if (isRemapOpen()) {
        for (let i = 0; i < b.length; i++) {
          if (pressed(i)) {
            currentButtons.add(i)
            if (!lastPadButtons.has(i) && remapCapture && remapCapture.type === 'pad') capturePad(i)
          }
        }
        continue
      }
      for (const a of CONTROL_SPEC) {
        const idx = controls[a.id] ? controls[a.id].pad : -1
        if (idx >= 0 && pressed(idx)) mask |= a.bit
      }
      const ax = (gp.axes && gp.axes[0]) || 0
      const ay = (gp.axes && gp.axes[1]) || 0
      if (ax < -0.5) mask |= 0x02
      if (ax > 0.5) mask |= 0x01
      if (ay < -0.5) mask |= 0x04
      if (ay > 0.5) mask |= 0x08
    }
    lastPadButtons = currentButtons
  } catch {}
  if (isRemapOpen()) mask = 0
  if (mask !== padMask) {
    pendingMask |= mask & ~padMask
    padMask = mask
    if (mask) ensureAudio()
    syncButtons()
  }
}

const touchEl = document.getElementById('touch')
if (touchEl) {
  for (const btn of touchEl.querySelectorAll('button[data-bit]')) {
    const bit = parseInt(btn.dataset.bit, 16)
    const down = e => {
      e.preventDefault()
      try { btn.setPointerCapture(e.pointerId) } catch {}
      touchPointers.set(e.pointerId, bit)
      touchCounts.set(bit, (touchCounts.get(bit) || 0) + 1)
      pendingMask |= bit
      btn.classList.add('down')
      ensureAudio()
      syncButtons()
    }
    const up = e => {
      if (touchPointers.get(e.pointerId) !== bit) return
      touchPointers.delete(e.pointerId)
      const left = Math.max(0, (touchCounts.get(bit) || 1) - 1)
      touchCounts.set(bit, left)
      if (left === 0) btn.classList.remove('down')
      syncButtons()
    }
    btn.addEventListener('pointerdown', down)
    btn.addEventListener('pointerup', up)
    btn.addEventListener('pointercancel', up)
    btn.addEventListener('lostpointercapture', up)
    btn.addEventListener('contextmenu', e => e.preventDefault())
  }
}

function updateTouchClass() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches
  if (coarse || 'ontouchstart' in window) document.body.classList.add('touch-on')
}
updateTouchClass()
window.addEventListener('touchstart', () => {
  if (!document.body.classList.contains('touch-on')) {
    document.body.classList.add('touch-on')
    applyLayout()
  }
}, { passive: true, once: true })

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable === true
}

window.addEventListener('keydown', e => {
  if (remapCapture) {
    e.preventDefault()
    if (e.code === 'Escape') {
      remapCapture = null
      renderRemap()
      return
    }
    if (remapCapture.type === 'key') captureKey(e.code)
    return
  }
  if (e.code === 'Escape' && isRemapOpen()) {
    closeRemap()
    return
  }
  if (e.code === 'Escape' && isLinkOpen()) {
    closeLinkDialog()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (/^F[1-4]$/.test(e.code)) {
    e.preventDefault()
    const slot = Number(e.code.slice(1))
    setStateSlot(slot)
    if (e.shiftKey) loadState(slot)
    else saveState(slot)
    return
  }
  if (e.code === 'F5') {
    e.preventDefault()
    saveState(stateSlot)
    return
  }
  if (e.code === 'F9') {
    e.preventDefault()
    loadState(stateSlot)
    return
  }
  if (e.code === 'Tab') {
    if (isTypingTarget(e.target)) return
    e.preventDefault()
    setFast(true)
    return
  }
  const bit = KEYMAP[e.code]
  if (!bit) return
  if (isTypingTarget(e.target)) return
  // Let Enter activate a focused Blood UI button instead of pressing Start.
  if (e.code === 'Enter' && e.target instanceof Element && e.target.tagName === 'BUTTON') return
  e.preventDefault()
  held.add(e.code)
  pendingMask |= bit
  syncButtons()
}, { passive: false })

window.addEventListener('keyup', e => {
  if (e.code === 'Tab') { setFast(false); return }
  if (!KEYMAP[e.code]) return
  held.delete(e.code)
  syncButtons()
})

window.addEventListener('blur', () => {
  held.clear()
  pendingMask = 0
  setFast(false)
  syncButtons()
})

// Fit the 960x640 stage to the viewport with a uniform scale. On narrow
// portrait screens use the mobile layout instead: a large game canvas with
// buttons underneath and the touch pad at the bottom.
function fitStage() {
  const margin = window.innerWidth < 720 ? 8 : 22
  const touchOn = document.body.classList.contains('touch-on')
  const availW = Math.max(240, window.innerWidth - margin * 2)
  const availH = Math.max(160, window.innerHeight - margin * 2 - (touchOn ? 128 : 0))
  const scale = Math.min(1, availW / 960, availH / 640)
  stageEl.style.transform = `scale(${scale})`
  fitEl.style.width = `${Math.floor(960 * scale)}px`
  fitEl.style.height = `${Math.floor(640 * scale)}px`
}

function isMobileLayout() {
  return window.innerHeight > window.innerWidth && window.innerWidth < 900
}

function applyLayout() {
  const mobile = isMobileLayout()
  document.body.classList.toggle('mobile-mode', mobile)
  if (mobile) {
    stageEl.style.transform = ''
    fitEl.style.width = ''
    fitEl.style.height = ''
    return
  }
  fitStage()
}
window.addEventListener('resize', applyLayout)
window.addEventListener('orientationchange', applyLayout)
applyLayout()

let host = null
let ex = null
let handle = 0n
let fbPtr = 0
let audioPtr = 0
let img = null
let imgBuffer = null
let lastImage = -1
let started = false

// ---------------------------------------------------------------------------
// Audio: the Wasm core buffers 44.1 kHz stereo i16 samples. A small
// AudioWorklet pulls them from its ring buffer for low latency; older browsers
// fall back to a ScriptProcessor. The AudioContext starts on the first gesture.
// ---------------------------------------------------------------------------
const AUDIO_CAP = 32768 // i16 values (16384 stereo frames)
const AUDIO_RING = 4096
const ringL = new Float32Array(AUDIO_RING)
const ringR = new Float32Array(AUDIO_RING)
let ringRead = 0
let ringWrite = 0
let ringCount = 0
let lastL = 0
let lastR = 0
let audio = null
let audioPeak = 0
let audioStats = { queued: 0, peak: 0 }
let scriptAcc = 1
let audioPrimed = false

function startScriptProcessor(a) {
  if (!a || a.proc || a.worklet) return
  const proc = a.ctx.createScriptProcessor(1024, 0, 2)
  const step = 44100 / (a.ctx.sampleRate || 44100)
  scriptAcc = 0
  proc.onaudioprocess = e => {
    const l = e.outputBuffer.getChannelData(0)
    const r = e.outputBuffer.getChannelData(1)
    for (let i = 0; i < l.length; i++) {
      if (ringCount > 0) {
        scriptAcc += step
        while (scriptAcc >= 1 && ringCount > 0) {
          lastL = ringL[ringRead]
          lastR = ringR[ringRead]
          ringRead = (ringRead + 1) % AUDIO_RING
          ringCount--
          scriptAcc -= 1
        }
        if (ringCount === 0) scriptAcc = 0
      } else {
        scriptAcc = 0
      }
      l[i] = lastL
      r[i] = lastR
    }
  }
  proc.connect(a.gain)
  a.proc = proc
}

function ensureAudio() {
  if (audio) {
    if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {})
    return audio
  }
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  let ctx
  try {
    // The core outputs 44.1 kHz; ask for the same rate with low interaction latency.
    ctx = new AC({ sampleRate: 44100, latencyHint: 'interactive' })
  } catch {
    try { ctx = new AC({ latencyHint: 'interactive' }) } catch { ctx = new AC() }
  }
  const gain = ctx.createGain()
  gain.gain.value = audioGain()
  gain.connect(ctx.destination)
  const a = { ctx, gain, proc: null, worklet: null }
  audio = a
  audioPrimed = false
  try { if (typeof ex.gb_audio_clear === 'function') ex.gb_audio_clear(handle) } catch {}
  if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function' && typeof AudioWorkletNode === 'function') {
    ctx.audioWorklet.addModule('audio-worklet.js').then(() => {
      if (audio !== a || a.worklet) return
      try {
        const node = new AudioWorkletNode(ctx, 'bloodboy-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        })
        node.port.onmessage = e => {
          const d = e.data
          if (d && d.type === 'stats') {
            audioStats.queued = d.queued
            if (d.peak > audioStats.peak) audioStats.peak = d.peak
          }
        }
        node.connect(gain)
        a.worklet = node
        audioPrimed = false
        try { if (typeof ex.gb_audio_clear === 'function') ex.gb_audio_clear(handle) } catch {}
        setInterval(() => {
          if (audio && audio.worklet) audio.worklet.port.postMessage({ type: 'stats' })
        }, 200)
      } catch (err) {
        console.warn('BLOODBOY: AudioWorklet failed, using ScriptProcessor:', err)
        startScriptProcessor(a)
      }
    }).catch(err => {
      console.warn('BLOODBOY: AudioWorklet unavailable, using ScriptProcessor:', err)
      startScriptProcessor(a)
    })
  } else {
    startScriptProcessor(a)
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return a
}
window.addEventListener('pointerdown', () => { ensureAudio() })
window.addEventListener('keydown', () => { ensureAudio() })

function drainAudio() {
  if (!audioPtr || !audio || typeof ex.gb_audio_read !== 'function') return
  // Wait for the worklet/processor so no samples are dropped while it loads.
  if (!audio.worklet && !audio.proc) return
  if (!audioPrimed) {
    audioPrimed = true
    try { if (typeof ex.gb_audio_clear === 'function') ex.gb_audio_clear(handle) } catch {}
  }
  const n = ex.gb_audio_read(handle, audioPtr, AUDIO_CAP) >>> 0
  if (n < 2) return
  const view = new Int16Array(ex.memory.buffer, audioPtr, n & ~1)
  if (audio.worklet) {
    const frames = view.length >> 1
    const l = new Float32Array(frames)
    const r = new Float32Array(frames)
    for (let j = 0; j < frames; j++) {
      const sl = view[j * 2] / 32768
      const sr = view[j * 2 + 1] / 32768
      l[j] = sl
      r[j] = sr
      const peak = Math.max(Math.abs(sl), Math.abs(sr))
      if (peak > audioPeak) audioPeak = peak
    }
    audio.worklet.port.postMessage({ type: 'samples', l, r }, [l.buffer, r.buffer])
    return
  }
  for (let i = 0; i + 1 < view.length; i += 2) {
    const l = view[i] / 32768
    const r = view[i + 1] / 32768
    const peak = Math.max(Math.abs(l), Math.abs(r))
    if (peak > audioPeak) audioPeak = peak
    if (ringCount >= AUDIO_RING) {
      ringRead = (ringRead + 1) % AUDIO_RING
      ringCount--
    }
    ringL[ringWrite] = l
    ringR[ringWrite] = r
    ringWrite = (ringWrite + 1) % AUDIO_RING
    ringCount++
  }
}

function audioLatency() {
  if (!audio) return { latencyMs: null, queuedMs: null, baseMs: null, outputMs: null }
  const worklet = !!audio.worklet
  const queued = worklet ? audioStats.queued : ringCount
  const ctx = audio.ctx
  const sr = ctx.sampleRate || 44100
  const base = ctx.baseLatency || 0
  const out = ctx.outputLatency || 0
  const queuedMs = queued / sr * 1000
  return {
    latencyMs: Math.round((queuedMs + (base + out) * 1000) * 10) / 10,
    queuedMs: Math.round(queuedMs * 10) / 10,
    baseMs: Math.round(base * 10000) / 10,
    outputMs: Math.round(out * 10000) / 10,
  }
}

window.__bloodboyDebug = {
  audio() {
    const lat = audioLatency()
    if (!audio) return { state: 'none', queued: ringCount, peak: audioPeak, mode: 'none', muted: mutedState, gain: audioGain(), latencyMs: null }
    const worklet = !!audio.worklet
    const queued = worklet ? audioStats.queued : ringCount
    const peak = worklet ? Math.max(audioPeak, audioStats.peak) : audioPeak
    return { state: audio.ctx.state, queued, peak, mode: worklet ? 'worklet' : 'script', muted: mutedState, gain: audio.gain.gain.value, sampleRate: audio.ctx.sampleRate, ...lat }
  },
  save() {
    let stored = false
    try { stored = currentRomName ? localStorage.getItem(SAVE_PREFIX + currentRomName) !== null : false } catch {}
    return { rom: currentRomName, size: saveSize(), stored }
  },
  input() {
    return { buttons, padMask, touchMask: touchMask(), touchOn: document.body.classList.contains('touch-on') }
  },
  perf() {
    let emulated = 0
    try { if (started && typeof ex.gb_frame_count === 'function') emulated = Number(ex.gb_frame_count(handle)) } catch {}
    return { frames: framesRun, emulated, fast: fastHeld, muted: mutedState }
  },
  state() {
    let running = true
    try { if (started && typeof ex.gb_is_running === 'function') running = !!ex.gb_is_running(handle) } catch {}
    return { running, muted: mutedState, fast: fastHeld, rom: currentRomName, saveSize: started ? saveSize() : 0 }
  },
  rtc() {
    const b = readRtcBytes()
    return b ? Array.from(b) : null
  },
  stateSlot() {
    const slots = []
    for (let s = 1; s <= STATE_SLOTS; s++) {
      let saved = false, bytes = 0
      try {
        const raw = currentRomName ? localStorage.getItem(stateKey(currentRomName, s)) : null
        if (raw) { saved = true; bytes = atob(raw).length }
      } catch {}
      slots.push({ slot: s, saved, bytes })
    }
    let auto = false
    try { auto = !!(currentRomName && localStorage.getItem(autoKey(currentRomName))) } catch {}
    const cur = slots[stateSlot - 1] || { saved: false, bytes: 0 }
    return { rom: currentRomName, slot: stateSlot, saved: cur.saved, bytes: cur.bytes, slots, auto }
  },
  controls() {
    return { keymap: { ...KEYMAP }, controls: JSON.parse(JSON.stringify(controls)), remapOpen: isRemapOpen() }
  },
  link() {
    let pending = 0
    try { if (started && typeof ex.gb_link_pending === 'function') pending = ex.gb_link_pending(handle) >>> 0 } catch {}
    return { enabled: linkOn, pending, channel: !!linkChannel, stats: { ...linkStats } }
  },
  saveState(slot) { return saveState(slot || stateSlot) },
  loadState(slot) { return loadState(slot || stateSlot) },
  exportState() { return exportState() },
  setStateSlot(slot) { setStateSlot(slot); return stateSlot },
  saveNow() { saveAutoState(); return true },
}

function setError(message) {
  const el = document.getElementById('error')
  if (!el) return
  if (message) {
    el.hidden = false
    el.textContent = message
  } else {
    el.hidden = true
    el.textContent = ''
  }
}

// ---------------------------------------------------------------------------
// Battery saves: cartridge RAM is kept in localStorage, keyed by the ROM name.
// The core exposes save RAM through gb_has_battery / gb_save_size /
// gb_save_read / gb_save_write.
// ---------------------------------------------------------------------------
const SAVE_PREFIX = 'bloodboy:save:'
let currentRomName = ''
let lastSavedB64 = null
let lastSaveAt = 0

function bytesToBase64(u8) {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function base64ToBytes(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function saveSize() {
  if (!started || typeof ex.gb_save_size !== 'function') return 0
  if (typeof ex.gb_has_battery === 'function' && !ex.gb_has_battery(handle)) return 0
  return ex.gb_save_size(handle) >>> 0
}

function readSaveBytes() {
  const n = saveSize()
  if (!n) return null
  const ptr = ex.blood_alloc(n, 16) >>> 0
  if (!ptr) return null
  try {
    const got = ex.gb_save_read(handle, ptr, n) >>> 0
    return new Uint8Array(ex.memory.buffer, ptr, got).slice()
  } finally {
    ex.blood_free(ptr, n)
  }
}

function writeSaveBytes(bytes) {
  const n = saveSize()
  if (!n || !bytes || !bytes.length) return false
  const len = Math.min(n, bytes.length)
  const ptr = ex.blood_alloc(len, 16) >>> 0
  if (!ptr) return false
  try {
    new Uint8Array(ex.memory.buffer, ptr, len).set(bytes.subarray(0, len))
    return !!ex.gb_save_write(handle, ptr, len)
  } finally {
    ex.blood_free(ptr, len)
  }
}

function rtcSupported() {
  return typeof ex.gb_rtc_enabled === 'function' && typeof ex.gb_rtc_read === 'function' && typeof ex.gb_rtc_write === 'function' && ex.gb_rtc_enabled(handle)
}

function readRtcBytes() {
  if (!rtcSupported()) return null
  const ptr = ex.blood_alloc(5, 1) >>> 0
  if (!ptr) return null
  try {
    const got = ex.gb_rtc_read(handle, ptr, 5) >>> 0
    return got >= 5 ? new Uint8Array(ex.memory.buffer, ptr, 5).slice() : null
  } finally {
    ex.blood_free(ptr, 5)
  }
}

function writeRtcBytes(bytes) {
  if (!rtcSupported() || !bytes || bytes.length < 5) return false
  const ptr = ex.blood_alloc(5, 1) >>> 0
  if (!ptr) return false
  try {
    const view = new Uint8Array(ex.memory.buffer, ptr, 5)
    for (let i = 0; i < 5; i++) view[i] = bytes[i] & 0xFF
    return !!ex.gb_rtc_write(handle, ptr, 5)
  } finally {
    ex.blood_free(ptr, 5)
  }
}

// Add elapsed real seconds to an MBC3 RTC register set while the clock runs.
function addRtcSeconds(v, seconds) {
  const dh = v[4]
  if ((dh & 0x40) !== 0) return v
  let day = v[3] | ((dh & 1) << 8)
  let carry = dh & 0x80
  let secs = v[0] + v[1] * 60 + v[2] * 3600 + seconds
  day += Math.floor(secs / 86400)
  secs %= 86400
  const h = Math.floor(secs / 3600)
  secs %= 3600
  const m = Math.floor(secs / 60)
  const s = secs % 60
  if (day > 511) {
    day &= 511
    carry = 0x80
  }
  return [s, m, h, day & 0xFF, (dh & 0x40) | carry | ((day >> 8) & 1)]
}

function exportSave() {
  const bytes = readSaveBytes()
  if (!bytes) {
    setError('This cartridge has no battery save.')
    return
  }
  setError('')
  const base = currentRomName.replace(/\.[^.]+$/, '') || 'save'
  const blob = new Blob([bytes], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${base}.sav`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  const st = document.getElementById('status')
  if (st) st.textContent = `Exported ${base}.sav`
}

function importSaveFile(file) {
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const bytes = new Uint8Array(reader.result)
      const n = saveSize()
      if (!n) {
        setError('This cartridge has no battery save.')
        return
      }
      if (!writeSaveBytes(bytes)) {
        setError('Could not import the save file.')
        return
      }
      setError('')
      lastSavedB64 = null
      flushSave()
      if (typeof ex.gb_reset === 'function') ex.gb_reset(handle)
      refreshUI(true)
      const st = document.getElementById('status')
      if (st) st.textContent = `Imported ${file.name}`
    } catch (err) {
      setError(`Could not import ${file.name}: ${err?.message ?? err}`)
    }
  }
  reader.onerror = () => setError(`Could not read ${file.name}`)
  reader.readAsArrayBuffer(file)
}

// First time an RTC cartridge starts without saved clock data, seed the clock
// from the device's local time. Games that set the clock themselves overwrite it.
function seedRtcFromDevice() {
  if (!rtcSupported()) return false
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const epoch = new Date(2000, 0, 1).getTime()
  let day = Math.floor((midnight - epoch) / 86400000)
  day = ((day % 512) + 512) % 512
  const seeded = [now.getSeconds(), now.getMinutes(), now.getHours(), day & 0xFF, (day >> 8) & 1]
  return writeRtcBytes(seeded)
}

// ---------------------------------------------------------------------------
// Save states: four quick slots per ROM in localStorage, plus file export/import
// and an automatic close-time slot. F5/F9 use the current slot, F1-F4 save that
// slot and Shift+F1-F4 load it. The core exposes the full state via gb_state_save.
// ---------------------------------------------------------------------------
const STATE_PREFIX = 'bloodboy:state:'
const STATE_MAX = 262144
const STATE_SLOTS = 4
let stateSlot = 1
try {
  const savedSlot = parseInt(localStorage.getItem('bloodboy:slot') || '1', 10)
  if (savedSlot >= 1 && savedSlot <= STATE_SLOTS) stateSlot = savedSlot
} catch {}

function stateKey(rom, slot) {
  return `${STATE_PREFIX}${rom}:${slot}`
}

function autoKey(rom) {
  return `${STATE_PREFIX}${rom}:auto`
}

function setStateSlot(slot) {
  if (slot < 1 || slot > STATE_SLOTS) return
  stateSlot = slot
  try { localStorage.setItem('bloodboy:slot', String(slot)) } catch {}
  try { if (started && typeof ex.gb_set_state_slot === 'function') ex.gb_set_state_slot(handle, slot) } catch {}
  refreshMobileUI()
}

function readStateBytes() {
  if (!started || !currentRomName) return null
  if (typeof ex.gb_state_save !== 'function') {
    setError('Save states are not available in this build.')
    return null
  }
  const ptr = ex.blood_alloc(STATE_MAX, 16) >>> 0
  if (!ptr) {
    setError('Out of Wasm memory while saving state.')
    return null
  }
  try {
    const n = ex.gb_state_save(handle, ptr, STATE_MAX) >>> 0
    if (!n) {
      setError('Could not save state.')
      return null
    }
    return new Uint8Array(ex.memory.buffer, ptr, n).slice()
  } finally {
    ex.blood_free(ptr, STATE_MAX)
  }
}

function applyStateBytes(bytes) {
  if (!started || !currentRomName || !bytes) return false
  if (typeof ex.gb_state_load !== 'function') {
    setError('Save states are not available in this build.')
    return false
  }
  if (!bytes.length || bytes.length > STATE_MAX) {
    setError('The save state has an invalid size.')
    return false
  }
  const ptr = ex.blood_alloc(bytes.length, 16) >>> 0
  if (!ptr) {
    setError('Out of Wasm memory while loading state.')
    return false
  }
  try {
    new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes)
    if (!ex.gb_state_load(handle, ptr, bytes.length)) {
      setError('Could not load save state.')
      return false
    }
    setError('')
    lastRunning = null
    refreshMobileUI()
    refreshUI(true)
    return true
  } finally {
    ex.blood_free(ptr, bytes.length)
  }
}

function saveState(slot = stateSlot) {
  if (!started || !currentRomName) return false
  try {
    const bytes = readStateBytes()
    if (!bytes) return false
    localStorage.setItem(stateKey(currentRomName, slot), bytesToBase64(bytes))
    setError('')
    const st = document.getElementById('status')
    if (st) st.textContent = `Saved state slot ${slot} (${bytes.length} bytes)`
    return true
  } catch (err) {
    setError(`Could not save state: ${err?.message ?? err}`)
    return false
  }
}

function loadState(slot = stateSlot) {
  if (!started || !currentRomName) return false
  let raw = null
  try {
    raw = localStorage.getItem(stateKey(currentRomName, slot))
    if (!raw && slot === 1) raw = localStorage.getItem(STATE_PREFIX + currentRomName)
  } catch {}
  if (!raw) {
    setError(`No save state in slot ${slot} for this ROM yet.`)
    return false
  }
  let bytes
  try { bytes = base64ToBytes(raw) } catch {
    setError('The save state is corrupted.')
    return false
  }
  if (!applyStateBytes(bytes)) return false
  const st = document.getElementById('status')
  if (st) st.textContent = `Loaded state slot ${slot}`
  return true
}

function exportState() {
  if (!started || !currentRomName) return false
  try {
    const bytes = readStateBytes()
    if (!bytes) return false
    setError('')
    const base = currentRomName.replace(/\.[^.]+$/, '') || 'state'
    const blob = new Blob([bytes], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${base}.slot${stateSlot}.state`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    const st = document.getElementById('status')
    if (st) st.textContent = `Exported state slot ${stateSlot}`
    return true
  } catch (err) {
    setError(`Could not export state: ${err?.message ?? err}`)
    return false
  }
}

function importStateFile(file) {
  if (!file || !started || !currentRomName) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const bytes = new Uint8Array(reader.result)
      if (!applyStateBytes(bytes)) return
      try { localStorage.setItem(stateKey(currentRomName, stateSlot), bytesToBase64(bytes)) } catch {}
      const st = document.getElementById('status')
      if (st) st.textContent = `Imported ${file.name} -> slot ${stateSlot}`
    } catch (err) {
      setError(`Could not import ${file.name}: ${err?.message ?? err}`)
    }
  }
  reader.onerror = () => setError(`Could not read ${file.name}`)
  reader.readAsArrayBuffer(file)
}

function saveAutoState() {
  if (!started || !currentRomName) return
  if (localStorage.getItem('bloodboy:autosave') === '0') return
  try {
    const bytes = readStateBytes()
    if (!bytes) return
    localStorage.setItem(autoKey(currentRomName), bytesToBase64(bytes))
  } catch {}
}

function restoreAutoState() {
  if (!started || !currentRomName) return false
  if (localStorage.getItem('bloodboy:autosave') === '0') return false
  let raw = null
  try { raw = localStorage.getItem(autoKey(currentRomName)) } catch {}
  if (!raw) return false
  try {
    const bytes = base64ToBytes(raw)
    if (!applyStateBytes(bytes)) return false
    const st = document.getElementById('status')
    if (st) st.textContent = 'Resumed auto-save'
    return true
  } catch {
    return false
  }
}

function restoreBattery(name) {
  try {
    const raw = localStorage.getItem(SAVE_PREFIX + name)
    if (!raw) {
      if (seedRtcFromDevice()) flushSave()
      return
    }
    if (raw.charAt(0) === '{') {
      const data = JSON.parse(raw)
      if (data.ram) writeSaveBytes(base64ToBytes(data.ram))
      if (data.rtc) {
        let v = base64ToBytes(data.rtc)
        const elapsed = data.at ? Math.max(0, Math.floor((Date.now() - data.at) / 1000)) : 0
        if (elapsed > 0) v = addRtcSeconds(v, elapsed)
        writeRtcBytes(v)
      }
    } else {
      // Older saves stored only the RAM as base64.
      writeSaveBytes(base64ToBytes(raw))
    }
  } catch (err) {
    console.warn('BLOODBOY: could not restore battery save:', err)
  }
}

function flushSave() {
  if (!started || !currentRomName) return
  try {
    const bytes = readSaveBytes()
    if (!bytes) return
    const rtc = readRtcBytes()
    const payload = JSON.stringify({
      ram: bytesToBase64(bytes),
      rtc: rtc ? bytesToBase64(rtc) : null,
      at: Date.now(),
    })
    if (payload === lastSavedB64 && !rtc) return
    localStorage.setItem(SAVE_PREFIX + currentRomName, payload)
    lastSavedB64 = payload
  } catch (err) {
    console.warn('BLOODBOY: could not save battery data:', err)
  }
}

function saveOnClose() {
  flushSave()
  saveAutoState()
}
window.addEventListener('pagehide', saveOnClose)
window.addEventListener('beforeunload', saveOnClose)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveOnClose()
})

function applyMute(m) {
  if (mutedState === m) return
  mutedState = m
  if (audio) audio.gain.gain.value = audioGain()
  try { localStorage.setItem('bloodboy:muted', m ? '1' : '0') } catch {}
  refreshMobileUI()
}

function applyVolume(v) {
  if (v < 0 || v > 3 || volumeIdx === v) return
  volumeIdx = v
  if (audio) audio.gain.gain.value = audioGain()
  try { localStorage.setItem('bloodboy:volume', String(v)) } catch {}
}

function syncModelState() {
  if (!started) return
  try {
    if (typeof ex.gb_audio_muted === 'function') applyMute(!!ex.gb_audio_muted(handle))
    if (typeof ex.gb_volume === 'function') applyVolume(ex.gb_volume(handle) >>> 0)
  } catch (err) {}
}

function refreshMobileUI() {
  if (!started || !mobileBar) return
  let running = true
  try { if (typeof ex.gb_is_running === 'function') running = !!ex.gb_is_running(handle) } catch {}
  if (running !== lastRunning) {
    lastRunning = running
    const b = mobileBar.querySelector('[data-mact="pause"]')
    if (b) b.textContent = running ? 'PAUSE' : 'RESUME'
  }
  if (mutedState !== lastMuteLabel) {
    lastMuteLabel = mutedState
    const b = mobileBar.querySelector('[data-mact="mute"]')
    if (b) b.textContent = mutedState ? 'SOUND OFF' : 'SOUND ON'
  }
  if (currentRomName && mobileRomEl && mobileRomEl.textContent !== currentRomName.toUpperCase()) {
    mobileRomEl.textContent = currentRomName.toUpperCase()
  }
  const slotBtn = mobileBar.querySelector('[data-mact="slot"]')
  const slotText = `SLOT ${stateSlot}`
  if (slotBtn && slotBtn.textContent !== slotText) slotBtn.textContent = slotText
}

if (mobileBar) {
  mobileBar.addEventListener('click', e => {
    const btn = e.target instanceof Element ? e.target.closest('button[data-mact]') : null
    if (!btn || !started) return
    const act = btn.dataset.mact
    ensureAudio()
    if (act === 'load') {
      fileInput.value = ''
      fileInput.click()
    } else if (act === 'pause') {
      if (typeof ex.gb_toggle_pause === 'function') ex.gb_toggle_pause(handle)
      refreshUI(true)
    } else if (act === 'reset') {
      if (typeof ex.gb_reset === 'function') ex.gb_reset(handle)
      refreshUI(true)
    } else if (act === 'mute') {
      const m = !mutedState
      if (typeof ex.gb_set_muted === 'function') ex.gb_set_muted(handle, m)
      applyMute(m)
    } else if (act === 'export') {
      exportSave()
    } else if (act === 'import') {
      savInput.value = ''
      savInput.click()
    } else if (act === 'save_state') {
      saveState(stateSlot)
    } else if (act === 'load_state') {
      loadState(stateSlot)
    } else if (act === 'slot') {
      setStateSlot(stateSlot >= STATE_SLOTS ? 1 : stateSlot + 1)
    } else if (act === 'export_state') {
      exportState()
    } else if (act === 'import_state') {
      if (stateInput) { stateInput.value = ''; stateInput.click() }
    } else if (act === 'fullscreen') {
      toggleFullscreen()
    } else if (act === 'link') {
      openLinkDialog()
    } else if (act === 'vol') {
      if (typeof ex.gb_cycle_volume === 'function') ex.gb_cycle_volume(handle)
      refreshUI(true)
    } else if (act === 'fast') {
      if (typeof ex.gb_toggle_fast === 'function') ex.gb_toggle_fast(handle)
      refreshUI(true)
    } else if (act === 'model') {
      if (typeof ex.gb_cycle_model === 'function') ex.gb_cycle_model(handle)
      refreshUI(true)
    }
  })
}
if (stateInput) {
  stateInput.addEventListener('change', () => {
    const file = stateInput.files && stateInput.files[0]
    if (file) importStateFile(file)
  })
}
if (savInput) {
  savInput.addEventListener('change', () => {
    const file = savInput.files && savInput.files[0]
    if (file) importSaveFile(file)
  })
}

function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(err => setError(`Fullscreen failed: ${err?.message ?? err}`))
    } else {
      setError('Fullscreen is not supported by this browser.')
    }
  } catch (err) {
    setError(`Fullscreen failed: ${err?.message ?? err}`)
  }
}
document.addEventListener('fullscreenchange', () => {
  applyLayout()
  requestAnimationFrame(applyLayout)
})

function updateAppCache() {
  const st = document.getElementById('status')
  if (st) st.textContent = 'Updating app cache...'
  if (typeof window.bloodboyRefreshCache === 'function') window.bloodboyRefreshCache()
  else location.reload()
}

// ---------------------------------------------------------------------------
// Link cable: BroadcastChannel between two tabs plus WebRTC for other devices.
// ---------------------------------------------------------------------------
let linkOn = false
let linkChannel = null
let linkRequest = null
let linkRequestId = 0
let linkStats = { sent: 0, acks: 0, recv: 0 }
let linkPeer = null
let linkDc = null
let linkCoreSet = null
const linkEl = document.getElementById('link')
const linkOutEl = document.getElementById('link-out')
const linkInEl = document.getElementById('link-in')
const linkStatusEl = document.getElementById('link-status')
const LINK_ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }] }

function isLinkOpen() {
  return !!linkEl && !linkEl.hidden
}

function setLinkStatus(msg) {
  if (linkStatusEl) linkStatusEl.textContent = `${msg}  ·  sent ${linkStats.sent} / ack ${linkStats.acks} / recv ${linkStats.recv}`
}

function handleLinkData(m) {
  if (!m || !started || !ex) return
  try {
    if (m.type === 'req') {
      if (typeof ex.gb_link_pending !== 'function' || ex.gb_link_pending(handle) !== 1) return
      const out = ex.gb_link_out(handle) >>> 0
      if (ex.gb_link_deliver(handle, m.out & 0xFF)) {
        linkStats.recv++
        postLink({ type: 'ack', id: m.id, out })
      }
    } else if (m.type === 'ack') {
      if (!linkRequest || linkRequest.id !== m.id) return
      if (typeof ex.gb_link_pending !== 'function' || ex.gb_link_pending(handle) !== 2) return
      if (ex.gb_link_deliver(handle, m.out & 0xFF)) { linkStats.acks++; linkRequest = null }
    }
  } catch (err) {
    console.warn('BLOODBOY link message failed:', err)
  }
}

function onLinkMessage(event) {
  handleLinkData(event.data)
}

function postLink(m) {
  if (linkDc && linkDc.readyState === 'open') {
    try { linkDc.send(JSON.stringify(m)); return true } catch {}
  }
  if (linkChannel) {
    try { linkChannel.postMessage(m); return true } catch {}
  }
  return false
}

function linkClosePeer() {
  linkRequest = null
  if (linkDc) {
    linkDc.onopen = null
    linkDc.onclose = null
    linkDc.onerror = null
    linkDc.onmessage = null
    try { linkDc.close() } catch {}
    linkDc = null
  }
  if (linkPeer) {
    linkPeer.onconnectionstatechange = null
    linkPeer.ondatachannel = null
    try { linkPeer.close() } catch {}
    linkPeer = null
  }
  if (linkOutEl) linkOutEl.value = ''
}

function encodeSignal(obj) {
  try { return btoa(JSON.stringify(obj)) } catch { return '' }
}

function decodeSignal(text) {
  try {
    const obj = JSON.parse(atob(String(text).trim()))
    if (!obj || typeof obj.sdp !== 'string') return null
    if (obj.type !== 'offer' && obj.type !== 'answer') return null
    return obj
  } catch { return null }
}

function waitForIce(pc, timeoutMs = 5000) {
  return new Promise(resolve => {
    if (pc.iceGatheringState === 'complete') { resolve(); return }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') finish()
    })
    setTimeout(finish, timeoutMs)
  })
}

function setupLinkDc(dc) {
  linkDc = dc
  dc.onopen = () => setLinkStatus('Connected. Link traffic uses WebRTC.')
  dc.onclose = () => setLinkStatus('Connection closed.')
  dc.onerror = () => setLinkStatus('Connection error.')
  dc.onmessage = e => {
    try { handleLinkData(JSON.parse(e.data)) } catch {}
  }
}

async function createLinkOffer() {
  if (typeof RTCPeerConnection !== 'function') {
    setError('WebRTC is not supported by this browser.')
    return
  }
  linkClosePeer()
  try {
    const pc = new RTCPeerConnection(LINK_ICE)
    linkPeer = pc
    pc.onconnectionstatechange = () => setLinkStatus(`Connection: ${pc.connectionState}`)
    setupLinkDc(pc.createDataChannel('bloodboy-link'))
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitForIce(pc)
    if (linkOutEl) linkOutEl.value = encodeSignal({ type: 'offer', sdp: pc.localDescription.sdp })
    setLinkStatus('Offer ready. Send the code to the other player.')
  } catch (err) {
    setError(`Link offer failed: ${err?.message ?? err}`)
  }
}

async function connectLinkCode() {
  if (typeof RTCPeerConnection !== 'function') {
    setError('WebRTC is not supported by this browser.')
    return
  }
  const sig = decodeSignal(linkInEl ? linkInEl.value : '')
  if (!sig) {
    setLinkStatus('Paste a valid code first.')
    return
  }
  try {
    if (sig.type === 'answer') {
      if (!linkPeer || !linkPeer.localDescription) {
        setLinkStatus('Create an offer first, then paste the answer code.')
        return
      }
      await linkPeer.setRemoteDescription({ type: 'answer', sdp: sig.sdp })
      setLinkStatus('Connecting...')
      return
    }
    linkClosePeer()
    const pc = new RTCPeerConnection(LINK_ICE)
    linkPeer = pc
    pc.onconnectionstatechange = () => setLinkStatus(`Connection: ${pc.connectionState}`)
    pc.ondatachannel = e => setupLinkDc(e.channel)
    await pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp })
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    await waitForIce(pc)
    if (linkOutEl) linkOutEl.value = encodeSignal({ type: 'answer', sdp: pc.localDescription.sdp })
    setLinkStatus('Answer ready. Send this code back to the player who made the offer.')
  } catch (err) {
    setError(`Link connect failed: ${err?.message ?? err}`)
  }
}

function resetLinkPairing() {
  linkClosePeer()
  if (linkInEl) linkInEl.value = ''
  setLinkStatus('Pairing reset. Create an offer or paste a remote code.')
}

function applyCoreLink(on) {
  if (linkCoreSet === on) return
  linkCoreSet = on
  try { if (started && typeof ex.gb_set_link === 'function') ex.gb_set_link(handle, on) } catch {}
}

function openLinkDialog() {
  if (!linkEl) return
  linkEl.hidden = false
  held.clear()
  pendingMask = 0
  padMask = 0
  syncButtons()
  applyCoreLink(true)
  refreshUI(true)
  const connected = linkDc && linkDc.readyState === 'open'
  setLinkStatus(connected ? 'Connected. Link traffic uses WebRTC.' : 'Link on. Two tabs on this device connect automatically.')
}

function closeLinkDialog() {
  if (linkEl) linkEl.hidden = true
  held.clear()
  pendingMask = 0
  padMask = 0
  syncButtons()
}

function setLinkMode(on) {
  if (linkOn === on) {
    applyCoreLink(on)
    return
  }
  linkOn = on
  linkRequest = null
  linkStats = { sent: 0, acks: 0, recv: 0 }
  applyCoreLink(on)
  if (on) {
    if (typeof BroadcastChannel === 'function') {
      linkChannel = new BroadcastChannel('bloodboy-link-v1')
      linkChannel.onmessage = onLinkMessage
    } else {
      setError('Link cable needs BroadcastChannel support in this browser.')
    }
    setLinkStatus('Link on. Two tabs on this device connect automatically.')
  } else {
    if (linkChannel) {
      try { linkChannel.close() } catch {}
      linkChannel = null
    }
    linkClosePeer()
    setLinkStatus('Link off.')
    if (linkEl) linkEl.hidden = true
  }
}

function syncLink() {
  if (!started || !ex) return
  let want = false
  try { if (typeof ex.gb_link_on === 'function') want = !!ex.gb_link_on(handle) } catch {}
  setLinkMode(want)
  if (!linkOn) return
  try {
    const pending = typeof ex.gb_link_pending === 'function' ? (ex.gb_link_pending(handle) >>> 0) : 0
    if (pending === 2) {
      if (!linkRequest) {
        linkRequestId = (linkRequestId + 1) >>> 0
        linkRequest = { id: linkRequestId, out: ex.gb_link_out(handle) & 0xFF }
      }
      linkStats.sent++
      postLink({ type: 'req', id: linkRequest.id, out: linkRequest.out })
    } else {
      linkRequest = null
    }
  } catch (err) {}
}

const linkCloseBtn = document.getElementById('link-close')
if (linkCloseBtn) linkCloseBtn.addEventListener('click', closeLinkDialog)
const linkOfferBtn = document.getElementById('link-offer')
if (linkOfferBtn) linkOfferBtn.addEventListener('click', () => { createLinkOffer() })
const linkConnectBtn = document.getElementById('link-connect')
if (linkConnectBtn) linkConnectBtn.addEventListener('click', () => { connectLinkCode() })
const linkResetBtn = document.getElementById('link-reset')
if (linkResetBtn) linkResetBtn.addEventListener('click', resetLinkPairing)

function readAndLoad(file) {
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      loadRomBytes(new Uint8Array(reader.result), file.name || 'game.gb')
    } catch (err) {
      setError(`Could not load ${file.name}: ${err?.message ?? err}`)
    }
  }
  reader.onerror = () => setError(`Could not read ${file.name}`)
  reader.readAsArrayBuffer(file)
}

function loadRomBytes(bytes, name) {
  if (!host || !bytes) return
  if (bytes.length < 336) {
    setError('That file is too small to be a Game Boy ROM.')
    return
  }
  flushSave()
  const nameBytes = new TextEncoder().encode(String(name).slice(0, 48))
  const dataPtr = ex.blood_alloc(bytes.length, 16) >>> 0
  const namePtr = ex.blood_alloc(Math.max(nameBytes.length, 1), 1) >>> 0
  if (!dataPtr || !namePtr) {
    if (dataPtr) ex.blood_free(dataPtr, bytes.length)
    if (namePtr) ex.blood_free(namePtr, Math.max(nameBytes.length, 1))
    setError('Out of Wasm memory while loading the ROM.')
    return
  }
  try {
    new Uint8Array(ex.memory.buffer, dataPtr, bytes.length).set(bytes)
    if (nameBytes.length) new Uint8Array(ex.memory.buffer, namePtr, nameBytes.length).set(nameBytes)
    const ok = ex.gb_load_rom(handle, dataPtr, bytes.length, namePtr, nameBytes.length)
    if (!ok) {
      setError('The ROM could not be loaded.')
      return
    }
    setError('')
    currentRomName = String(name).slice(0, 48)
    lastSavedB64 = null
    restoreBattery(currentRomName)
    try { lastSavedB64 = localStorage.getItem(SAVE_PREFIX + currentRomName) } catch { lastSavedB64 = null }
    lastRunning = null
    refreshMobileUI()
    document.title = `BLOODBOY · ${name}`
    refreshUI(true)
    restoreAutoState()
    if (typeof ex.gb_state_slot === 'function') ex.gb_set_state_slot(handle, stateSlot)
  } finally {
    ex.blood_free(dataPtr, bytes.length)
    ex.blood_free(namePtr, Math.max(nameBytes.length, 1))
  }
}

async function loadDefaultRom() {
  try {
    const res = await fetch('roms/tobu.gb')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    loadRomBytes(bytes, 'tobu.gb')
  } catch (err) {
    console.warn('BLOODBOY: default ROM unavailable:', err)
    const el = document.getElementById('error')
    if (el) {
      el.hidden = false
      el.textContent = 'Default ROM (roms/tobu.gb) not found. Use LOAD ROM to pick a .gb or .gbc file.'
    }
  }
}

function ensureImageData() {
  const buf = ex.memory.buffer
  if (img && buf === imgBuffer) return
  const view = new Uint8ClampedArray(buf, fbPtr, FB_BYTES)
  img = new ImageData(view, GAME_W, GAME_H)
  imgBuffer = buf
}

// The host sizes every #surface canvas to the full 960x640 surface. Keep #game
// at the native 160x144 instead and let CSS scale it 3x with nearest pixels.
function ensureGameCanvas() {
  if (gameEl.width !== GAME_W) gameEl.width = GAME_W
  if (gameEl.height !== GAME_H) gameEl.height = GAME_H
}

function refreshUI(force = false) {
  if (!started) return
  try {
    if (force || typeof ex.gb_invalidate === 'function') ex.gb_invalidate(handle)
    if (host.kick) host.kick()
  } catch (err) {
    console.warn('BLOODBOY UI refresh failed:', err)
  }
}

function frame(now) {
  requestAnimationFrame(frame)
  if (!started) return
  let flags = 0
  try {
    pollGamepads()
    // Poll the Load ROM and save buttons first so they work before a cart exists.
    if (ex.gb_take_load_request(handle)) {
      fileInput.value = ''
      fileInput.click()
    }
    if (typeof ex.gb_take_export_request === 'function' && ex.gb_take_export_request(handle)) exportSave()
    if (typeof ex.gb_take_import_request === 'function' && ex.gb_take_import_request(handle)) {
      savInput.value = ''
      savInput.click()
    }
    if (typeof ex.gb_take_save_state_request === 'function' && ex.gb_take_save_state_request(handle)) saveState(stateSlot)
    if (typeof ex.gb_take_load_state_request === 'function' && ex.gb_take_load_state_request(handle)) loadState(stateSlot)
    if (typeof ex.gb_take_export_state_request === 'function' && ex.gb_take_export_state_request(handle)) exportState()
    if (typeof ex.gb_take_import_state_request === 'function' && ex.gb_take_import_state_request(handle)) {
      if (stateInput) { stateInput.value = ''; stateInput.click() }
    }
    if (typeof ex.gb_take_fullscreen_request === 'function' && ex.gb_take_fullscreen_request(handle)) toggleFullscreen()
    if (typeof ex.gb_take_remap_request === 'function' && ex.gb_take_remap_request(handle)) openRemap()
    if (typeof ex.gb_take_link_pair_request === 'function' && ex.gb_take_link_pair_request(handle)) openLinkDialog()
    if (typeof ex.gb_take_update_request === 'function' && ex.gb_take_update_request(handle)) updateAppCache()
    if (typeof ex.gb_state_slot === 'function') {
      const uiSlot = ex.gb_state_slot(handle) >>> 0
      if (uiSlot >= 1 && uiSlot <= STATE_SLOTS && uiSlot !== stateSlot) {
        stateSlot = uiSlot
        try { localStorage.setItem('bloodboy:slot', String(stateSlot)) } catch {}
      }
    }
    syncLink()
    flags = ex.gb_step_render(handle, now, buttons, fbPtr, FB_BYTES) >>> 0
    syncModelState()
    syncLink()
    drainAudio()
    if (flags & 8) {
      framesRun++
      pendingMask = 0
      syncButtons()
    }
    refreshMobileUI()
  } catch (err) {
    console.error('BLOODBOY frame failed:', err)
    return
  }
  if (flags & 4) {
    ensureImageData()
    ensureGameCanvas()
    gctx.putImageData(img, 0, 0)
    if (mobileCtx && document.body.classList.contains('mobile-mode')) {
      mobileCtx.drawImage(gameEl, 0, 0)
    }
  }
  if (now - lastSaveAt > 3000) {
    lastSaveAt = now
    flushSave()
  }
}

function attach(h) {
  if (started || !h || !h.wasm || !h.handle) return
  host = h
  ex = h.wasm
  handle = h.handle
  fbPtr = ex.blood_alloc(FB_BYTES, 16) >>> 0
  audioPtr = ex.blood_alloc(AUDIO_CAP * 2, 16) >>> 0
  if (!fbPtr || !audioPtr) {
    setError('Out of Wasm memory while allocating buffers.')
    return
  }
  started = true
  try { mutedState = localStorage.getItem('bloodboy:muted') === '1' } catch { mutedState = false }
  if (typeof ex.gb_set_muted === 'function') ex.gb_set_muted(handle, mutedState)
  if (typeof ex.gb_set_volume === 'function') ex.gb_set_volume(handle, volumeIdx)
  ensureGameCanvas()
  ensureImageData()
  applyLayout()
  requestAnimationFrame(frame)
  loadDefaultRom()
}

window.addEventListener('bloodboy-ready', () => {
  if (window.__bloodboyHost) attach(window.__bloodboyHost)
})
if (window.__bloodboyHost) attach(window.__bloodboyHost)

fileInput.addEventListener('change', () => {
  const file = fileInput.files && fileInput.files[0]
  if (file) readAndLoad(file)
})

// Drag and drop a ROM anywhere on the page.
window.addEventListener('dragover', e => { e.preventDefault() })
window.addEventListener('drop', e => {
  e.preventDefault()
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
  if (file) readAndLoad(file)
})
