import assert from 'node:assert/strict'
import {pitch,tune,strings,phrase,verdict} from '../web/violin.js'
let worst=0,count=0
for(const sr of [44100,48000,96000])for(const a of [415,440,442,466])for(const [key,midi] of Object.entries(strings))for(const shift of [-20,0,20]){
 const f=a*2**((midi-69+shift/100)/12)
 const data=Float32Array.from({length:4096},(_,i)=>{
   const t=2*Math.PI*f*i/sr
   return .2*Math.sin(t)+.15*Math.sin(t*2)+.1*Math.sin(t*3)
 })
 const hz=pitch(data,sr)
 const result=tune(hz,a,'自动')
 assert.equal(result.name,key)
 const error=Math.abs(1200*Math.log2(hz/f))
 assert(error<5)
 worst=Math.max(worst,error);count++
}
assert.equal(pitch(new Float32Array(4096),48000),0)
assert.equal(phrase.length,32)
assert.equal(verdict('-', ['silent','silent']),'休止正确')
assert.equal(verdict('A',['silent','silent']),'漏音')
assert.equal(verdict('A',[null,null]),'音高待复核')
assert.equal(verdict('D',[0,0,0]),'命中')
console.log({count,worst})
