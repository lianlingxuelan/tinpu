import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Metronome } from '../web/metronome.js'

// Advance audio time independently of the JS scheduler. No real audio or wall-clock waits.
function fixture(t) {
  const timers = new Map(), contexts = [], beats = []
  let stops = 0, id = 0
  class Context {
    state = 'suspended'
    currentTime = 0
    destination = {}
    clicks = []
    constructor() { contexts.push(this) }
    async resume() { this.state = 'running' }
    async close() { this.state = 'closed' }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() { this.muted = true }
      }
    }
    createOscillator() {
      const node = {
        frequency: {},
        connect(gain) { this.output = gain },
        start(at) { this.at = at },
        stop(when = 0) { this.until = when },
        disconnect() { this.muted = true }
      }
      this.clicks.push(node)
      return node
    }
  }
  const { AudioContext, setInterval, clearInterval } = globalThis
  t.after(() => {
    if (AudioContext) globalThis.AudioContext = AudioContext
    else delete globalThis.AudioContext
    Object.assign(globalThis, {setInterval, clearInterval})
  })
  globalThis.AudioContext = Context
  globalThis.setInterval = fn => { timers.set(++id, fn); return id }
  globalThis.clearInterval = key => timers.delete(key)
  const met = new Metronome({
    onBeat: (i, at) => beats.push({i, at, now: contexts.at(-1).currentTime}),
    onStop: () => stops++
  })
  function tick(now) {
    const ctx = contexts.at(-1)
    ctx.currentTime = now
    for (const fn of [...timers.values()]) fn()
  }
  return { met, contexts, timers, beats, tick, get stops() { return stops } }
}

for (const bpm of [60, 100, 160, 137]) {
  test(bpm + ' BPM for 120 virtual seconds under timer jitter', async t => {
    const {met, contexts, tick, beats} = fixture(t)
    await met.start(bpm, 4)
    const ctx = contexts[0]
    for (let ms = 0, k = 0; ms < 120000; ms += [29, 48, 21, 83, 17][k++ % 5]) tick(ms / 1000)
    tick(120)
    const played = ctx.clicks.filter(c => c.at < 120)
    assert.equal(played.length, bpm * 2)
    assert.equal(beats.length, played.length)
    assert.notEqual(played[0].frequency.value, played[1].frequency.value)
    for (const [n, c] of played.entries()) {
      assert.ok(Math.abs(c.at - played[0].at - n * 60 / bpm) < 1e-9)
      assert.equal(c.frequency.value, played[n % 4 ? 1 : 0].frequency.value)
      assert.ok(c.until > c.at && c.until < c.at + 0.15)
      assert.equal(beats[n].i, n % 4)
      assert.equal(beats[n].at, c.at)
      assert.ok(beats[n].now >= c.at && beats[n].now - c.at < 0.085)
    }
    met.stop()
  })
}

test('changing tempo preserves phase, cancels queued sounds and permits restart', async t => {
  const f = fixture(t), {met, contexts, tick, beats, timers} = f
  await met.start(120, 4)
  const ctx = contexts[0], first = ctx.clicks[0].at
  tick(first)
  tick(first + .4)
  const old = ctx.clicks[1]
  assert.ok(old.at > ctx.currentTime)
  met.configure(60, 3)
  assert.ok(old.output.muted || old.muted || old.until <= ctx.currentTime)
  for (let ms = 410; ms < 2660; ms += 10) tick(first + ms / 1000)
  assert.deepEqual(beats.map(b => b.i), [0, 1, 2, 0])
  assert.ok(Math.abs(beats[1].at - first - .6) < 1e-9)
  const last = ctx.clicks.at(-1)
  met.stop()
  met.stop()
  assert.ok(last.output.muted || last.muted || last.until <= ctx.currentTime)
  assert.equal(f.stops, 1)
  assert.equal(met.running, false)
  assert.equal(timers.size, 0)
  assert.equal(ctx.state, 'closed')
  await met.start(100, 2)
  assert.equal(met.running, true)
  tick(.09)
  assert.equal(beats.length, 5)
  assert.equal(beats.at(-1).i, 0)
  met.stop()
})

test('skip missed beats after a stall, stop on interruption, reject invalid inputs', async t => {
  const {met, contexts, tick} = fixture(t)
  for (const [bpm, beats] of [[NaN, 4], [Infinity, 4], [0, 4], [100, 0], [100, 1.5]]) {
    await assert.rejects(met.start(bpm, beats), RangeError)
  }
  assert.equal(contexts.length, 0)
  await met.start(120, 3)
  const ctx = contexts[0], first = ctx.clicks[0].at
  tick(first + 19.91)
  assert.equal(ctx.clicks.length, 2)
  assert.ok(Math.abs(ctx.clicks[1].at - first - 20) < 1e-9)
  ctx.state = 'interrupted'
  tick(first + 19.95)
  assert.equal(met.running, false)
})

test('stop during async start cannot reactivate a stale scheduler', async t => {
  const {met, contexts, timers} = fixture(t)
  const pending = met.start(100, 4)
  met.stop()
  await met.start(160, 3)
  await pending
  assert.equal(contexts[0].clicks.length, 0)
  assert.equal(timers.size, 1)
  met.stop()
  assert.equal(timers.size, 0)
})
