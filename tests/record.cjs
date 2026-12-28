// Isolated end-to-end fixture. Simulate the toolbar invocation and media source.
// The test copy receives only a locally generated video. It cannot record a real tab.
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const http=require('node:http')
const launch=require('./launch.cjs')
const fixture=path.resolve(__dirname,'fixtures/sample.mp4')
const folder=fs.mkdtempSync(path.resolve(__dirname,'fixtures/record-test-'))
const server=http.createServer((req,res)=>{
  if(req.url==='/sample.mp4'){
    res.setHeader('Content-Type','video/mp4')
    res.end(fs.readFileSync(fixture))
  } else {
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end('<title>录制测试</title><video src="/sample.mp4" muted loop controls></video>')
  }
})
function edit(name,from,to) {
  const file=path.resolve(folder,name)
  const content=fs.readFileSync(file,'utf8')
  assert.ok(content.includes(from))
  fs.writeFileSync(file,content.replace(from,to))
}
async function run(){
  const src=process.env.TEST_EXTENSION_DIR || path.resolve(__dirname,'../extension')
  fs.cpSync(src,folder,{recursive:true})
  process.env.TEST_EXTENSION_DIR=folder
  fs.copyFileSync(fixture,path.join(folder,'test.mp4'))
  edit('recording.js','await chrome.tabCapture.getMediaStreamId({targetTabId:tabId})',"'fixture'")
  edit('recorder.js','await navigator.mediaDevices.getUserMedia({audio:constraints,video:constraints})',
    "(await (async()=>{const v=document.createElement('video');v.src='test.mp4';v.loop=true;v.muted=true;document.body.append(v);await v.play();return v.captureStream()})())")
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const {ctx,base,worker,cleanup}=await launch()
  try {
    ctx.setDefaultTimeout(9000)
    const source=await ctx.newPage()
    await source.goto('http://127.0.0.1:'+server.address().port+'/')
    await source.locator('video').evaluate(v=>v.play())
    const id=await worker.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id)
    const p=await ctx.newPage()
    await p.setViewportSize({width:434,height:330})
    await p.addInitScript(id=>{if(location.protocol==='chrome-extension:')chrome.tabs.query=async()=>[await chrome.tabs.get(id)]},id)
    p.on('pageerror',e=>console.error(e.message))
    await p.goto(base+'popup.html')
    await p.click('#record')
    if(process.env.TEST_SILENT==='1') {
      await p.uncheck('#recordSound')
      await p.selectOption('#fps',{label:'24 FPS'})
    }
    await p.locator('body').screenshot({path:path.join(__dirname,'fixtures/record-view.png')})
    await source.bringToFront()
    const click=()=>p.locator('#captureAction').evaluate(btn=>btn.click())
    const read=()=>worker.evaluate(async()=>(await chrome.storage.session.get('capture')).capture)
    const phase=async name=>{
      for(let i=0;i<80;i++){
        const c=await read()
        if(c?.phase==='error')throw Error(c.message)
        if(c?.phase===name){console.log(name,c.format||'');return c}
        await new Promise(r=>setTimeout(r,150))
      }
      throw Error('Missing phase '+name+' '+await p.locator('#captureInfo').innerText())
    }
    await click()
    await phase('recording')
    await new Promise(r=>setTimeout(r,1300))
    await source.locator('video').evaluate(v=>v.pause())
    await phase('paused')
    await source.locator('video').evaluate(v=>v.play())
    await phase('recording')
    // A background merge must not close the recorder's shared document.
    await p.evaluate(async id=>{
      const tab=await chrome.tabs.get(id)
      const item={name:'sample.mp4',url:tab.url+'sample.mp4',host:'127.0.0.1',format:'mp4',kind:'video',bili:true,frameId:0}
      await chrome.storage.session.set({['tab:'+id]:{items:[item]}})
      const reply=await chrome.runtime.sendMessage({target:'mux',op:'start',task:{item,sourceId:id,title:'concurrent'}})
      if(!reply?.ok) throw Error(reply?.error)
    },id)
    await p.waitForFunction(async()=>{
      const {mux}=await chrome.storage.session.get('mux')
      if(mux?.phase==='error') throw Error(mux.error)
      return mux?.phase==='complete'
    })
    assert.equal((await read()).phase,'recording')
    console.log('Recording survived concurrent background merge')
    await p.close()
    await new Promise(r=>setTimeout(r,2200))
    await source.locator('video').evaluate(v=>{v.loop=false;v.currentTime=v.duration-.3})
    const saved=await phase('complete')
    assert.equal(await worker.evaluate(async()=>(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length),0)
    const file=await worker.evaluate(async id=>(await chrome.downloads.search({id}))[0].filename,saved.downloadId)
    const meta=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_packets','-show_entries','stream=codec_name,duration:packet=stream_index,dts_time','-of','json',file]))
    const timestamps=new Map()
    for(const p of meta.packets){
      if(!Number.isFinite(Number(p.dts_time))) continue
      assert.ok(Number(p.dts_time)>(timestamps.get(p.stream_index)??-Infinity),'timestamps must increase per stream')
      timestamps.set(p.stream_index,Number(p.dts_time))
    }
    console.log('final tracks',meta.streams.map(s=>[s.codec_name,s.duration]))
    if(process.env.TEST_SILENT==='1') {
      assert.equal(meta.streams.length,1)
      assert.equal(meta.streams[0].codec_name,'h264')
      console.log('Silent recording verified')
      return
    }
    assert.equal(meta.streams.length,2)
    const raw=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-f','s16le','-'],{maxBuffer:5000000})
    assert.ok(raw.some(byte=>byte!==0),'audio track contains actual sound')
    // Preserve the variable-frame-rate recording's actual time base in the null sink.
    execFileSync('ffmpeg',['-v','error','-xerror','-i',file,'-fps_mode','passthrough','-enc_time_base:v','demux','-f','null','-'])
    console.log('audio/video decoded, offscreen lifecycle verified')
  }finally{
    // Only close real tabs here. A retired offscreen document can still be
    // present in Playwright's page list after Chrome has already closed it.
    for(const page of ctx.pages()) {
      if(!page.isClosed() && /127\.0\.0\.1|popup\.html/.test(page.url())) await page.close().catch(()=>{})
    }
    await ctx.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close())
