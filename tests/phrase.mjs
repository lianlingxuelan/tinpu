import assert from 'node:assert/strict'
import {compareNotes} from '../web/compare.js'

const ref=Array.from({length:6},(_,i)=>[.5+i*.25,.25,65+i])
const result=(r,d,b=[0,1,2.5])=>compareNotes(r,d,b)
const stats=(r,d)=>result(r,d).phrases
assert.deepEqual(stats(ref,ref),{hits:3,total:3,rests:2,intrusions:0})
assert.equal(stats([],ref),null)
assert.equal(stats(ref,[...ref,[1.1,.05,64]]).hits,0)
assert.equal(stats(ref,ref.slice(1)).hits,2)
assert.equal(stats(ref,ref.map(([s,d,p])=>[s+.06,d,p])).hits,3)
assert.equal(stats(ref,ref.map(([s,d,p])=>[s,d,p+12])).hits,0)
assert.equal(stats([...ref,[1,.25,76]],ref).total,0)
assert.equal(stats([...ref,[1.02,.25,76]],ref).total,0)
assert.equal(stats(ref.map(([s,d,p],i)=>[s+(i>1?.5:0),d,p]),ref).total,1)
const draft=[[-.1,.1,60],[0,.2,61],[.45,.1,67],...ref,[2.03,.2,62],[2.3,.25,63],[2.5,.2,64]]
const r=result(ref,draft)
assert.equal(r.phrases.intrusions,2)
assert.deepEqual(r.buckets.map(b=>b.restErrors),[1,1])
assert.equal(stats([[0,2.3,64],[0,.5,62]],[[1,.25,66]]).rests,0)
const close=[[0,.03,60],[.08,.03,62],[.16,.03,64],[.24,.03,65]]
const wrongOrder=[[.05,.03,60],[.03,.03,62],...close.slice(2)]
assert.equal(result(close,wrongOrder).matched,4)
assert.equal(stats(close,wrongOrder).hits,0)
console.log('Consecutive phrases, inserted notes, chords, rest boundaries and visual mode passed.')

