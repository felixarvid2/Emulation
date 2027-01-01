// BLOODBOY audio worklet: ring-buffers stereo samples posted from the main
// thread and plays them at the AudioContext sample rate.
class BloodboyAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.cap = 4096
    this.left = new Float32Array(this.cap)
    this.right = new Float32Array(this.cap)
    this.read = 0
    this.write = 0
    this.count = 0
    this.lastL = 0
    this.lastR = 0
    this.peak = 0
    // The core produces 44.1 kHz; resample if the AudioContext uses another rate.
    this.step = 44100 / (sampleRate || 44100)
    this.acc = 0
    this.port.onmessage = e => {
      const d = e.data
      if (!d) return
      if (d.type === 'samples') {
        const l = d.l
        const r = d.r
        for (let i = 0; i < l.length; i++) {
          if (this.count >= this.cap) {
            this.read = (this.read + 1) % this.cap
            this.count--
          }
          this.left[this.write] = l[i]
          this.right[this.write] = r[i]
          this.write = (this.write + 1) % this.cap
          this.count++
        }
      } else if (d.type === 'stats') {
        this.port.postMessage({ type: 'stats', queued: this.count, peak: this.peak })
        this.peak = 0
      }
    }
  }

  process(inputs, outputs) {
    const out = outputs[0]
    if (!out || out.length === 0) return true
    const l = out[0]
    const r = out[1] || out[0]
    for (let i = 0; i < l.length; i++) {
      if (this.count > 0) {
        this.acc += this.step
        while (this.acc >= 1 && this.count > 0) {
          this.lastL = this.left[this.read]
          this.lastR = this.right[this.read]
          this.read = (this.read + 1) % this.cap
          this.count--
          this.acc -= 1
          const peak = Math.max(Math.abs(this.lastL), Math.abs(this.lastR))
          if (peak > this.peak) this.peak = peak
        }
        if (this.count === 0) this.acc = 0
      } else {
        this.acc = 0
      }
      l[i] = this.lastL
      r[i] = this.lastR
    }
    return true
  }
}

registerProcessor('bloodboy-audio', BloodboyAudioProcessor)
