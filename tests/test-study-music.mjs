import {test} from 'node:test'
import assert from 'node:assert/strict'
import {manualScore, findOffset} from '../web/study-music.js'

test('manual score supports rests, accidentals, dotted values and simultaneous pitches',()=>{
  const s=manualScore('G5 E5 B4 G5 E5 G5 E5 E6\n\nB4+E5:2 F♯5:4. B♭4\r\nR\nR:1',120,4)
  assert.deepEqual(s.bars,[0,2,4,6,8])
  assert.deepEqual(s.beats,[4,4,4,4])
  assert.deepEqual(s.tracks[0].notes.slice(8),[[2,1,76],[2,1,71],[3,.75,78],[3.75,.25,70]])
  assert.deepEqual(s.warnings,[])
  assert.equal(s.origin,0)
  assert.deepEqual(s.tracks[0].notes.map(e=>e[2]).slice(0,8), [79,76,71,79,76,79,76,88])
})

test('incomplete bars get end rests with a warning, malformed bars get an error',()=>{
  const s=manualScore('G5:4\n R \n Bb4:2.',60,'3/4')
  assert.match(s.warnings[0],/第 1 小节/)
  assert.deepEqual(s.bars,[0,3,6,9])
  assert.deepEqual(s.tracks[0].notes,[[0,1,79],[6,3,70]])
  assert.throws(()=>manualScore('R\nG5:2 D5:2',60,3),/第 2 小节超过/)
  for (const value of ['','G5:3','C10','R+E4:4','C5+C5:4','C5:1.','::::','B#9'])
    assert.throws(()=>manualScore(value,110,4))
  assert.throws(()=>manualScore('G5',0,3))
  assert.throws(()=>manualScore('G5',100,'6/8'))
})

test('offset handles noisy and missing attacks, long introductions, internal rests, and either sign',()=>{
  const x = manualScore('C5 E5 G5 A4 C4 D4 E4 F4\nR\nR\nBb5+F5 G5 F#4 E5 C5',120,4).tracks[0].notes
  const initial=structuredClone(x)
  for (const shift of [-1.412,0,37.367]) {
    const y=x.slice(2).reverse().map(([t,d,p],i)=>[t+shift+Math.sin(i)*.025,d,i===4?p+1:p])
    y.push([2.3,.1,70],[1.1,.2,69],[.6,.2,72])
    assert.ok(Math.abs(findOffset(x,y)-shift)<.015)
  }
  assert.deepEqual(x,initial)
})

test('no shared pitches, a single chord, or identical repeated phrases cannot set a reliable offset',()=>{
  const x = [[0,.1,60],[.1,.1,62],[1,.1,64]]
  assert.throws(()=>findOffset(x,[]))
  assert.throws(()=>findOffset(x,x.map(([t,d,p])=>[t,d,p+1])))
  assert.throws(()=>findOffset(x.map(([t,d,p])=>[0,d,p]),x))
  assert.throws(()=>findOffset(x,[...x,...x.map(([t,d,p])=>[t+10,d,p])]),/相似乐句/)
})

test('bounded search recovers offsets on large scores',()=>{
  const notes=Array.from({length:24000},(_,i)=>[i*.18,.15,60+(i*7+i%31)%11])
  const y=notes.map(([t,d,p])=>[t+11.315,d,p])
  assert.equal(findOffset(notes,y),11.315)
})
