// AudioContext is the clock. The timer only fills the next quarter-second of audio.
const LOOKAHEAD = .25

export class Metronome {
  constructor({onBeat = () => {}, onStop = () => {}} = {}) {
    this.onBeat = onBeat
    this.onStop = onStop
    this.queue = []
    this.timer = null
    this.ctx = null
  }

  get running() { return !!this.ctx }
  // Monotonic musical position, including fractions between scheduled clicks.
  get position() { return this.timer===null ? -Infinity : (this.ctx.currentTime-this.origin)/this.period }

  async start(bpm, beats) {
    this.configure(bpm, beats)
    if (this.running) return
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Context) throw Error('当前浏览器不支持网页音频。')
    const ctx = this.ctx = new Context()
    try {
      // Call resume in the user gesture, before any other asynchronous work.
      await ctx.resume()
      if (ctx !== this.ctx) return
      if (ctx.state !== 'running') throw Error('音频未启动，请再次点按开始。')
      this.origin = ctx.currentTime + .035
      this.next = 0
      this.timer = setInterval(() => this.tick(), 20)
      this.tick()
    } catch (error) {
      if (ctx !== this.ctx) return
      this.stop()
      throw error
    }
  }

  configure(bpm, beats) {
    bpm = Number(bpm)
    beats = Number(beats)
    if (!(bpm >= 20 && bpm <= 300)) throw new RangeError('速度范围为 20 到 300 BPM。')
    if (!Number.isInteger(beats) || beats < 1 || beats > 16) throw new RangeError('每小节需为 1 到 16 拍。')
    const period = 60 / bpm
    if (period === this.period && beats === this.beats) return
    if (this.timer !== null) {
      // Keep the elapsed fraction of this beat. Dragging a slider must not retrigger it.
      const now = this.ctx.currentTime
      const phase = (now - this.origin) / this.period
      if (phase >= 0) {
        this.origin = now - phase * period
        this.next = Math.floor(phase) + 1
      } else this.next = 0
      this.cancelClicks()
    }
    this.period = period
    this.beats = beats
    if (this.timer !== null) this.tick()
  }

  tick() {
    const ctx = this.ctx
    if (!ctx) return
    if (ctx.state !== 'running') return this.stop()
    const now = ctx.currentTime
    // After a stalled event loop, skip past clicks instead of playing them in a burst.
    this.next = Math.max(this.next, Math.ceil((now - this.origin) / this.period))
    while (this.origin + this.next * this.period < now + LOOKAHEAD) {
      const when = this.origin + this.next * this.period
      const index = this.next++ % this.beats
      const tone = ctx.createOscillator(), output = ctx.createGain()
      tone.frequency.value = index === 0 ? 1320 : 880
      output.gain.setValueAtTime(index === 0 ? .32 : .21, when)
      output.gain.exponentialRampToValueAtTime(.0001, when + .045)
      tone.connect(output)
      output.connect(ctx.destination)
      tone.start(when)
      tone.stop(when + .05)
      this.queue.push({index, when, output, tone})
    }
    // Keep active and upcoming nodes cancellable. Signal the UI only when a click is due.
    while (this.queue.length && this.queue[0].when < now - .15) this.queue.shift()
    const due = this.queue.find(c => !c.shown && c.when <= now)
    if (due) {
      due.shown = true
      this.onBeat(due.index, due.when)
    }
  }

  cancelClicks() {
    for (const {output, tone} of this.queue) {
      output.disconnect()
      tone.stop()
    }
    this.queue.length = 0
  }

  stop() {
    const ctx = this.ctx
    if (!ctx) return
    clearInterval(this.timer)
    this.timer = null
    this.ctx = null
    this.cancelClicks()
    if (ctx.state !== 'closed') ctx.close().catch(() => {})
    this.onStop()
  }
}
