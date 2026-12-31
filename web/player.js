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

// Game Boy button bits on the joypad byte.
const KEYMAP = {
  ArrowRight: 0x01,
  ArrowLeft: 0x02,
  ArrowUp: 0x04,
  ArrowDown: 0x08,
  KeyZ: 0x10,      // A
  KeyX: 0x20,      // B
  ShiftLeft: 0x40, // Select
  ShiftRight: 0x40,
  Enter: 0x80,     // Start
}

const held = new Set()
let buttons = 0
let heldMask = 0
let padMask = 0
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

// Standard-mapping gamepads: A/B, Start/Select, D-pad and left stick.
function pollGamepads() {
  let mask = 0
  try {
    const pads = navigator.getGamepads ? navigator.getGamepads() : []
    for (const gp of pads) {
      if (!gp || !gp.connected) continue
      const b = gp.buttons || []
      const pressed = i => !!(b[i] && (b[i].pressed || b[i].value > 0.5))
      if (pressed(0)) mask |= 0x10
      if (pressed(1)) mask |= 0x20
      if (pressed(8) || pressed(4)) mask |= 0x40
      if (pressed(9) || pressed(6)) mask |= 0x80
      if (pressed(12)) mask |= 0x04
      if (pressed(13)) mask |= 0x08
      if (pressed(14)) mask |= 0x02
      if (pressed(15)) mask |= 0x01
      const ax = (gp.axes && gp.axes[0]) || 0
      const ay = (gp.axes && gp.axes[1]) || 0
      if (ax < -0.5) mask |= 0x02
      if (ax > 0.5) mask |= 0x01
      if (ay < -0.5) mask |= 0x04
      if (ay > 0.5) mask |= 0x08
    }
  } catch {}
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
    fitStage()
  }
}, { passive: true, once: true })

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable === true
}

window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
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
  if (!KEYMAP[e.code]) return
  held.delete(e.code)
  syncButtons()
})

window.addEventListener('blur', () => {
  held.clear()
  pendingMask = 0
  syncButtons()
})

// Fit the 960x640 stage to the viewport with a uniform scale. The UI is laid
// out at 960x640 and only presented scaled, so the overlay stays aligned.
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
window.addEventListener('resize', fitStage)
fitStage()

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
const AUDIO_RING = 16384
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

function startScriptProcessor(a) {
  if (!a || a.proc || a.worklet) return
  const proc = a.ctx.createScriptProcessor(1024, 0, 2)
  proc.onaudioprocess = e => {
    const l = e.outputBuffer.getChannelData(0)
    const r = e.outputBuffer.getChannelData(1)
    for (let i = 0; i < l.length; i++) {
      if (ringCount > 0) {
        lastL = ringL[ringRead]
        lastR = ringR[ringRead]
        ringRead = (ringRead + 1) % AUDIO_RING
        ringCount--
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
  const ctx = new AC()
  const gain = ctx.createGain()
  gain.gain.value = 0.7
  gain.connect(ctx.destination)
  const a = { ctx, gain, proc: null, worklet: null }
  audio = a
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
  for (let i = 0; i + 1 < view.length && ringCount < AUDIO_RING; i += 2) {
    const l = view[i] / 32768
    const r = view[i + 1] / 32768
    const peak = Math.max(Math.abs(l), Math.abs(r))
    if (peak > audioPeak) audioPeak = peak
    ringL[ringWrite] = l
    ringR[ringWrite] = r
    ringWrite = (ringWrite + 1) % AUDIO_RING
    ringCount++
  }
}

window.__bloodboyDebug = {
  audio() {
    if (!audio) return { state: 'none', queued: ringCount, peak: audioPeak, mode: 'none' }
    const worklet = !!audio.worklet
    const queued = worklet ? audioStats.queued : ringCount
    const peak = worklet ? Math.max(audioPeak, audioStats.peak) : audioPeak
    return { state: audio.ctx.state, queued, peak, mode: worklet ? 'worklet' : 'script' }
  },
  save() {
    let stored = false
    try { stored = currentRomName ? localStorage.getItem(SAVE_PREFIX + currentRomName) !== null : false } catch {}
    return { rom: currentRomName, size: saveSize(), stored }
  },
  input() {
    return { buttons, padMask, touchMask: touchMask(), touchOn: document.body.classList.contains('touch-on') }
  },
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
    new Uint8Array(ex.memory.buffer, ptr, 5).set(bytes.subarray(0, 5))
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

function restoreBattery(name) {
  try {
    const raw = localStorage.getItem(SAVE_PREFIX + name)
    if (!raw) return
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

window.addEventListener('pagehide', flushSave)
window.addEventListener('beforeunload', flushSave)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave()
})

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
    document.title = `BLOODBOY · ${name}`
    refreshUI(true)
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
    // Poll the Load ROM button first so it also works before a cartridge exists.
    if (ex.gb_take_load_request(handle)) {
      fileInput.value = ''
      fileInput.click()
    }
    flags = ex.gb_step_render(handle, now, buttons, fbPtr, FB_BYTES) >>> 0
    drainAudio()
    if (flags & 8) {
      pendingMask = 0
      syncButtons()
    }
  } catch (err) {
    console.error('BLOODBOY frame failed:', err)
    return
  }
  if (flags & 4) {
    ensureImageData()
    ensureGameCanvas()
    gctx.putImageData(img, 0, 0)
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
  ensureGameCanvas()
  ensureImageData()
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
