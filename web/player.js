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
// Quick taps can start and end between two animation frames. Latch every press
// into pending so the next emulated frame always samples it at least once.
let pendingMask = 0

function syncButtons() {
  let mask = 0
  for (const code of held) mask |= KEYMAP[code] || 0
  heldMask = mask
  buttons = heldMask | pendingMask
}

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
  const availW = Math.max(240, window.innerWidth - margin * 2)
  const availH = Math.max(160, window.innerHeight - margin * 2)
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
// Audio: the Wasm core buffers 44.1 kHz stereo i16 samples; a small ScriptProcessor
// pulls them from a ring buffer. The AudioContext starts on the first user gesture.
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

function ensureAudio() {
  if (audio) {
    if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {})
    return audio
  }
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  const ctx = new AC()
  const proc = ctx.createScriptProcessor(1024, 0, 2)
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
  const gain = ctx.createGain()
  gain.gain.value = 0.7
  proc.connect(gain)
  gain.connect(ctx.destination)
  audio = { ctx, proc, gain }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return audio
}
window.addEventListener('pointerdown', () => { ensureAudio() })
window.addEventListener('keydown', () => { ensureAudio() })

function drainAudio() {
  if (!audioPtr || typeof ex.gb_audio_read !== 'function') return
  const n = ex.gb_audio_read(handle, audioPtr, AUDIO_CAP) >>> 0
  if (n < 2 || !audio) return
  const view = new Int16Array(ex.memory.buffer, audioPtr, n & ~1)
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
    return audio
      ? { state: audio.ctx.state, queued: ringCount, peak: audioPeak }
      : { state: 'none', queued: ringCount, peak: audioPeak }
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
