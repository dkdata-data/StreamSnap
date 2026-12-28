import {test} from 'node:test'
test('YouTube 分段地址和普通文件分开处理',()=>{
  const req={method:'GET',statusCode:206,initiator:'https://www.youtube.com',responseHeaders:[{name:'Content-Type',value:'video/mp4'}]}
  assert.equal(detect({...req,url:'https://example.googlevideo.com/videoplayback?range=0-127'}).partial,true)
  assert.equal(detect({...req,url:'https://example.test/complete.mp4'}).partial,false)
})
import assert from 'node:assert/strict'
import {parse,transfer} from '../extension/hls.js'
import {detect,filename,httpURL,matchingCapture} from '../extension/media.js'
import {trackResponse} from '../extension/track-fetch.js'
import {protection,options,loginOrigin} from '../extension/access.js'
import {resolveVideo} from '../extension/video-action.js'
import {resolveLanguage} from '../extension/i18n.js'
import {english} from '../extension/en.js'
test('语言默认跟随浏览器，手动选择优先，未知语言回退英文',()=>{
  for(const lang of ['zh','zh-CN','zh_Hans','zh-TW','zh-HK']) assert.equal(resolveLanguage('auto',lang),'zh-CN')
  for(const lang of ['en','en-US','en-GB','fr-FR','ja','']) assert.equal(resolveLanguage(undefined,lang),'en')
  assert.equal(resolveLanguage('zh-CN','en-US'),'zh-CN')
  assert.equal(resolveLanguage('en','zh-CN'),'en')
})
test('双语界面和错误提示均有对应译文',()=>{
  const extension=path.join(import.meta.dirname,'../extension')
  const missing=[]
  for(const file of fs.readdirSync(extension).filter(f=>/\.(js|html)$/.test(f) && f!=='en.js')){
    const src=fs.readFileSync(path.join(extension,file),'utf8')
    const pattern=file.endsWith('.html')? />([^<>]+)<|(?:title|placeholder|aria-label)="([^"]+)"/g : /(?:\bt\(|\bError\()'([^']+)'/g
    for(const match of src.matchAll(pattern)){
      const key=file.endsWith('.html')?(match[1] || match[2]).trim():match[1]
      if(/[\u4e00-\u9fff]/.test(key) && !['简体中文','/ 流闪'].includes(key) && !english[key]) missing.push([file,key])
    }
  }
  assert.deepEqual(missing,[])
})
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {execFileSync} from 'node:child_process'
const base='https://example.com/a/master.m3u8?sig=sample'
test('整份响应按读取位置流式切片，检查长度、错误页及拒绝访问',async()=>{
  const chunk=new Uint8Array([1,2,3,4,5])
  const response=()=>new Response(new ReadableStream({
    start(c){c.enqueue(chunk.slice(0,2));c.enqueue(chunk.slice(2));c.close()}
  }),{headers:{'Content-Length':'5'}})
  for(const offset of [0,1,2,4]) {
    const r=trackResponse(response(),'bytes='+offset+'-',5)
    assert.equal(r.headers.get('content-range'),'bytes '+offset+'-4/5')
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()),chunk.slice(offset))
  }
  assert.throws(()=>trackResponse(response(),'bytes=0-',6),/长度/)
  assert.throws(()=>trackResponse(new Response('<html>'),'bytes=0-',6),/网页/)
  assert.throws(()=>trackResponse(new Response('',{status:403}),'bytes=0-'),/403/)
  assert.throws(()=>trackResponse(new Response(chunk,{status:206,headers:{'Content-Range':'bytes 0-4/5'}}),'bytes=2-'),/位置/)
  await assert.rejects(trackResponse(new Response(chunk),'bytes=0-',8).arrayBuffer(),/不完整/)
})
test('刷新时保留作品及轨道，不替换画质、不跨框架',()=>{
  const item={name:'12345678-1-100.m4s',url:'https://example.com/12345678-1-100.m4s?old',bili:true,format:'m4s',frameId:0,documentId:'old'}
  const newest={...item,url:item.url.replace('old','fresh'),documentId:'new'}
  const other=[{...newest,frameId:1},{...newest,name:'12345678-1-300.m4s',url:newest.url.replace('-100','-300')},
    {...newest,partial:true},{...newest,url:newest.url.replace('12345678','12345679')}]
  assert.equal(matchingCapture(item,other),undefined)
  assert.equal(matchingCapture(item,[...other,newest,item]),newest)
})
test('网页按钮仅匹配当前文档的可用视频，拒绝片段和跨页记录',()=>{
  const sender={frameId:2,documentId:'player',url:'https://example.com/a'}
  const media={url:'https://example.com/clip.mp4',kind:'video',format:'mp4',frameId:2,documentId:'player'}
  const v={src:media.url,width:640,height:360,duration:10,single:true}
  const resolve=(attrs={},video=v)=>resolveVideo({items:[{...media,...attrs}]},sender,video)
  assert.equal(resolve().action,'download')
  for(const attrs of [{frameId:3},{documentId:'prior'},{partial:true},{kind:'audio'},{format:'mpd'}]) assert.equal(resolve(attrs),undefined)
  assert.equal(resolve({},{...v,duration:Infinity}),undefined)
  assert.equal(resolve({format:'m3u8',kind:'hls'},{...v,src:'blob:https://example.com/123',single:false}),undefined)
  assert.equal(resolveVideo({items:[media],paused:true},sender,v),undefined)
})
test('授权作用域、重定向限制与站点分类',()=>{
  const scope=loginOrigin(base)
  assert.equal(options(base,scope).credentials,'include')
  assert.equal(options(base,scope).redirect,'manual')
  assert.equal(options(base,null).credentials,'omit')
  for(const addr of ['https://example.com.evil.test/','http://example.com/','https://example.com:444','https://cdn.example.com'])
    assert.equal(options(addr,scope).credentials,'omit')
  assert.throws(()=>loginOrigin('http://example.com'))
  const ev={method:'GET',statusCode:206,url:'https://cdn.example/track.m4s',initiator:'https://www.bilibili.com',responseHeaders:[{name:'Content-Type',value:'audio/mp4'}]}
  assert.equal(detect(ev).kind,'audio')
  assert.equal(detect({...ev,initiator:'https://bilibili.com.evil.test'}),undefined)
  assert.equal(detect({...ev,url:'https://cdn.example/clip',type:'media',initiator:'https://www.douyin.com',responseHeaders:[{name:'Content-Type',value:'application/octet-stream'}]}).format,'mp4')
  assert.equal(detect({...ev,url:'https://cdn.example/clip.mpd'}).format,'mpd')
})
test('区分标准加密播放和平台 DRM',()=>{
  assert.equal(protection('#EXT-X-KEY:METHOD=NONE'),null)
  assert.equal(protection('#EXT-X-KEY:METHOD=AES-128,URI="test"').playable,true)
  for(const [tag,label] of [['com.apple.streamingkeydelivery','FairPlay'],['com.microsoft.playready','PlayReady'],['urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed','Widevine']]){
    const info=protection('#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,KEYFORMAT="'+tag+'"')
    assert.equal(info.playable,false)
    assert.equal(info.label,label)
  }
})
test('分类与范围',()=>{
  const event={method:'GET',statusCode:206,url:'https://example.com/api',responseHeaders:[{name:'Content-Type',value:'audio/mpeg'},{name:'Content-Range',value:'bytes 0-9/6521'}]}
  assert.equal(detect(event).size,6521)
  assert.equal(detect(event).kind,'audio')
  event.url=base
  assert.equal(detect(event).kind,'hls')
  for(const ext of ['ts','m4s','vtt']) assert.equal(detect({...event,url:'https://example.com/x.'+ext}),undefined)
  assert.equal(filename('hello?.mp4','mp4'),'hello_.mp4')
  assert.equal(filename('NUL','m4a'),'_NUL.m4a')
  assert.throws(()=>httpURL('file:///c:/media'))
})
test('分辨率排序、外部音轨与相对链接',()=>{
  const {variants}=parse('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="eng",NAME="EN",URI="/audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=400\nsd.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900,CODECS="a,b",AUDIO="eng"\n../hd.m3u8',base)
  assert.equal(variants[0].url,'https://example.com/hd.m3u8')
  assert.equal(variants[0].separate,true)
  assert.equal(variants[2].audio,true)
})
test('范围分片和初始化段',()=>{
  const plan=parse('#EXTM3U\n#EXT-X-MAP:URI="a.mp4",BYTERANGE="10@0"\n#EXTINF:1.5,\n#EXT-X-BYTERANGE:20@10\na.mp4\n#EXTINF:1.5,\n#EXT-X-BYTERANGE:5\na.mp4\n#EXT-X-ENDLIST',base)
  assert.equal(plan.init.end,9)
  assert.equal(plan.parts[1].start,30)
  assert.equal(plan.parts[1].end,34)
  assert.equal(plan.duration,3)
})
test('拒绝受保护、直播和无效清单',()=>{
  assert.throws(()=>parse('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"',base),/加密/)
  assert.throws(()=>parse('#EXTM3U\n#EXTINF:2,\na.ts',base),/直播/)
  assert.throws(()=>parse('error',base),/没有读到/)
})
const dir=path.join(import.meta.dirname,'fixtures')
globalThis.window=globalThis
vm.runInThisContext(fs.readFileSync(path.resolve(dir,'../../extension/vendor/mux.min.js'),'utf8'))
for (const file of ['video','fragmented','music','extract']) test('FFmpeg 实际解码 '+file,async t=>{
  const extract=file==='extract'
  const list=fs.readFileSync(path.join(dir,(extract?'video':file)+'.m3u8'),'utf8')
  const plan=parse(list,base)
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('0.ts'))await new Promise(r=>setTimeout(r,60))
    return new Response(fs.readFileSync(path.join(dir,path.basename(url))))
  })
  const buffers=[]
  await transfer(plan,extract?'audio':plan.format==='ts',new AbortController().signal,buf=>buffers.push(buf),()=>{})
  const target=path.join(dir,'result-'+file+'.mp4')
  fs.writeFileSync(target,Buffer.concat(buffers))
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',target]))
  assert.ok(Math.abs(Number(probe.format.duration)-6)<0.15,probe.format.duration)
  assert.equal(probe.streams.length,file==='music'||extract?1:2)
  if (extract) assert.equal(probe.streams[0].codec_name,'aac')
  execFileSync('ffmpeg',['-v','error','-xerror','-i',target,'-f','null','-'])
})
