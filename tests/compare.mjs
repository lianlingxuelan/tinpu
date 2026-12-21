import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {compareNotes} from '../web/compare.js'
const ref=[[1,.4,60],[1,.2,67],[1.12,.2,60]], draft=[[.94,.4,60],[1,.2,79],[1.06,.2,60]]
const r=compareNotes(ref,draft,[0,1,2.5])
assert.equal(r.matched,2)
assert.equal(r.buckets[1].missing[0][2],67)
assert.equal(r.buckets[1].extra[0][2],79)
assert.equal(compareNotes([[0,.5,65]],[[.06001,.25,65]],[0,1]).matched,0)
assert.equal(compareNotes([[0,.5,65]],[[0,.25,65],[.01,.25,65]],[0,1]).matched,1)
assert.equal(compareNotes([[0,.5,60],[0,.5,60]],[[0,.5,60]],[0,1]).matched,1)
assert.throws(()=>compareNotes([],[],[0,1,.1]))
console.log('Boundary, pitch, repeated-note, early attack and chord matching passed.')
if(process.argv.includes('--arena')){
  const f=readFileSync('试听工程/v0.3/the-arena/参考谱对照/The Arena 小提琴对照.html','utf8')
  const d=JSON.parse(f.match(/const data=(\{.*\});/)[1])
  const conv=ns=>ns.map(([t,l,p])=>[d.orig+t*d.unit,l*d.unit,p])
  const bars=Array.from({length:157},(_,i)=>d.orig+i*16*d.unit)
  const results=d.tracks.map(([r,g])=>compareNotes(conv(r),conv(g),bars))
  console.log(results.map(x=>[x.matched,x.ref.length,x.draft.length,x.buckets[118].hits]))
  assert.deepEqual(results.map(x=>x.matched),[396,414,405])
  assert.equal(results[1].buckets[19].hits,7)
  assert.equal(results[1].buckets[118].missing.length,7)
  assert.equal(results[2].buckets.slice(0,8).reduce((s,b)=>s+b.extra.filter(n=>n[0]>=bars[0]).length,0),38)
}

