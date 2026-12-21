// Times are absolute seconds. No input arrays are changed.
const MAX_NOTES = 24000
const OFFSET_ERROR = '找不到可靠的共同乐句。请确认是同一版本、同一速度，或手动调整参考谱的起点。'
const tolerance = .0600001

function groupOnsets(notes) {
  if (!Array.isArray(notes) || notes.length < 3) throw Error(OFFSET_ERROR)
  if (notes.length > MAX_NOTES) throw Error('音符过多，请截取一段再对齐。')
  const byPitch = new Map()
  for (const row of notes) {
    const t = row?.[0], p = row?.[2]
    if (!Number.isFinite(t) || Math.abs(t) > 86400 || !Number.isInteger(p) || p < 0 || p > 127)
      throw Error('无法对齐，请检查音高和起音时间。')
    if (!byPitch.has(p)) byPitch.set(p, [])
    byPitch.get(p).push(t)
  }
  for (const a of byPitch.values()) a.sort((a,b) => a-b)
  return byPitch
}

// Propose time shifts from same-pitch pairs, downweighting very common notes.
// Sample the shorter lists when necessary to cap work on long repeated passages.
function candidates(groups) {
  const bin = .025, votes = new Map()
  const total = groups.reduce((n,[a,b]) => n + a.length * b.length, 0)
  const step = Math.ceil(total / 300000)
  for (const [a,b] of groups) {
    const [short,long,sign] = a.length < b.length ? [a,b,1] : [b,a,-1]
    const weight = 1 / Math.sqrt(long.length)
    for (let i = 0; i < short.length; i += step) {
      const t = short[i + Math.floor(Math.min(short.length-i, step) / 2)]
      for (const u of long) {
        const k = Math.round(sign * (u - t) / bin)
        votes.set(k, (votes.get(k) || 0) + weight)
      }
    }
  }
  const top = []
  for (const [k, weight] of votes) {
    const score = weight + .85 * ((votes.get(k-1)||0) + (votes.get(k+1)||0))
      + .5 * ((votes.get(k-2)||0) + (votes.get(k+2)||0))
    if (top.length === 16 && score <= top.at(-1).score) continue
    const near = top.findIndex(c => Math.abs(c.k-k) <= 3)
    if (near >= 0) {
      if (top[near].score >= score) continue
      top.splice(near,1)
    }
    top.push({k,score})
    top.sort((a,b) => b.score-a.score)
    if (top.length > 16) top.pop()
  }
  return top.map(({k}) => k * bin)
}

function evaluate(groups, shift, refine) {
  const delta = [], times = new Set()
  let error = 0
  for (const [a,b] of groups) {
    let j = 0
    for (const t of a) {
      while (j < b.length && b[j] < t + shift - tolerance) j++
      if (j === b.length) break
      const d = b[j] - t
      if (Math.abs(d-shift) <= tolerance) {
        delta.push(d)
        error += Math.abs(d-shift)
        times.add(Math.round(t * 1000))
        j++
      }
    }
  }
  const hits = delta.length
  if (times.size < 3) return null
  if (refine) {
    // Refine to the median while retaining the matched attacks at both extremes.
    delta.sort((a,b) => a-b)
    const median = (delta[Math.floor((hits-1)/2)] + delta[Math.floor(hits/2)]) / 2
    const centered = Math.max(delta.at(-1)-.06, Math.min(delta[0]+.06, median))
    return evaluate(groups, centered, false)
  }
  return {shift, hits, error: error / hits}
}

/** Return seconds to add to the reference. This estimates an offset, not tempo. */
export function findOffset(ref, draft) {
  const a = groupOnsets(ref), b = groupOnsets(draft), groups = []
  for (const [pitch, times] of a) if (b.has(pitch)) groups.push([times, b.get(pitch)])
  const matches = candidates(groups).map(s => evaluate(groups,s,true)).filter(Boolean)
    .sort((x,y) => y.hits-x.hits || x.error-y.error)
  const best = matches[0]
  if (!best || best.hits < .08 * Math.min(ref.length, draft.length)) throw Error(OFFSET_ERROR)
  if (matches.some(m => m.hits === best.hits && Math.abs(m.shift-best.shift) > .12 &&
      m.error <= best.error+.002)) throw Error('检测到多段相似乐句，请手动选择参考谱起点。')
  return Math.round(best.shift*1e6) / 1e6
}

const chroma = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}
function pitch(text, bar) {
  const m = /^([A-G])([#b]?)(-1|[0-9])$/i.exec(text)
  if (!m) throw Error('第 '+bar+' 小节的音名「'+text.slice(0,20)+'」无法识别，请用 G5、F#5、Bb4 等音名。')
  const p = (+m[3]+1) * 12 + chroma[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] ? -1 : 0)
  if (p < 0 || p > 127) throw Error('第 '+bar+' 小节的音高超出 MIDI 范围。')
  return p
}

/** One bar per line. Durations are denominators. R alone fills one whole bar. */
export function manualScore(text, bpm, meter) {
  bpm = Number(bpm)
  const m = /^(\d+)(?:\/4)?$/.exec(String(meter).trim())
  meter = Number(m?.[1])
  if (!Number.isFinite(bpm) || bpm < 1 || bpm > 2000) throw Error('请填写有效的每分钟拍数。')
  if (!Number.isInteger(meter) || meter < 1 || meter > 32) throw Error('请使用以四分音符为一拍的拍号，如 4/4。')
  if (typeof text !== 'string' || !text.trim()) throw Error('请先输入音符，每行一个小节。')
  if (text.length > 1024*1024) throw Error('录入的乐谱过长，请分段输入。')
  const lines = text.normalize('NFKC').replaceAll('♯','#').replaceAll('♭','b')
    .split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length > 3000) throw Error('乐谱超过 3000 小节，请分段输入。')
  const notes = [], bars = [0], beats = [], warnings = [], short = []
  const seconds = 60 / bpm
  for (let i=0; i < lines.length; i++) {
    const n = i+1, line = lines[i]
    let beat = 0
    if (/^r$/i.test(line)) beat = meter
    else for (const token of line.split(/[\s,、]+/).filter(Boolean)) {
      const part = /^([^:]+)(?::(1|2|4|8|16|32|64)(\.?)$)?$/.exec(token)
      if (!part) throw Error('第 '+n+' 小节时值格式有误，请使用 G5:4 或 G5:4. 等写法。')
      const length = 4 / Number(part[2] || 8) * (part[3] ? 1.5 : 1)
      if (beat + length > meter) throw Error('第 '+n+' 小节超过 '+meter+' 拍，请检查音符时值。')
      if (!/^r$/i.test(part[1])) {
        const chord = part[1].split('+').map(name => pitch(name,n))
        if (new Set(chord).size !== chord.length) throw Error('第 '+n+' 小节同一和弦中有重复音高。')
        for (const p of chord) notes.push([(i*meter+beat)*seconds,length*seconds,p])
        if (notes.length > MAX_NOTES) throw Error('音符过多，请分段输入。')
      }
      beat += length
    }
    if (!beat) throw Error('第 '+n+' 小节缺少音符，整小节休止请写 R。')
    if (beat < meter) short.push(n)
    bars.push(n * meter * seconds)
    beats.push(meter)
  }
  if (short.length) warnings.push('第 '+short.slice(0,8).join('、')+(short.length>8?' 等 '+short.length+' 个':' ')+
    '小节不足 '+meter+' 拍，已在末尾补休止。')
  notes.sort((a,b) => a[0]-b[0] || b[2]-a[2])
  return {title:'手动录入', tracks:[{name:'参考谱',notes}], bars, beats, origin:0, bpm, warnings}
}
