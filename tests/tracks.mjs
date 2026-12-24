import fs from 'node:fs'
import path from 'node:path'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {probe,combine,choose,compatible} from '../extension/tracks.js'
const dir=path.resolve(import.meta.dirname,'fixtures')
const local=name=>({name,file:new Blob([fs.readFileSync(path.join(dir,name))])})
const signal=new AbortController().signal
test('区分不同作品，拒绝歧义和时长不匹配',()=>{
  const row=(name,duration=80)=>({duration,item:{name}})
  const v=row('34567890-1-100.m4s')
  const good=row('34567890-1-200.m4s',80.02)
  const other=row('34567891-1-200.m4s')
  assert.equal(choose(v,[good,other]),good)
  assert.equal(choose(v,[good,row(good.item.name,80.02)]),good)
  assert.equal(choose(v,[other]),null)
  assert.equal(choose(v,[good,row('34567890-1-300.m4s')]),null)
  assert.equal(compatible(8,80),false)
})
for (const mode of ['split','fragmented','both']) test('音画合并并实际解码 '+mode,async()=>{
  const f=mode==='fragmented'?'frag-':''
  const v=await probe(local(mode==='both'?'sample.mp4':f+'video-only.m4s'),signal)
  const a=mode==='both'?v:await probe(local(f+'audio-only.m4s'),signal)
  assert.ok(v.video && a.audio)
  console.log(mode,v.video,a.audio)
  const out=path.join(dir,'merged-'+mode+'.mp4')
  const fd=fs.openSync(out,'w')
  let progress=0
  try{
    await combine(v,a,{write({data,position}){fs.writeSync(fd,data,0,data.length,position)}},signal,p=>progress=p)
  }finally{fs.closeSync(fd)}
  assert.equal(progress,1)
  const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',out]))
  assert.deepEqual(info.streams.map(t=>t.codec_name),['h264','aac'])
  assert.ok(info.streams.every(t=>Math.abs(Number(t.duration)-6)<0.15))
  const stats=execFileSync('ffmpeg',['-v','error','-xerror','-i',out,'-map','0:a:0','-f','s16le','-'])
  assert.ok(stats.some(byte=>byte!==0))
  execFileSync('ffmpeg',['-v','error','-xerror','-i',out,'-f','null','-'])
})
