// Intercept every HTTP(S) request in this isolated profile. No remote media,
// authentication, or live Bilibili pages are used.
const launch=require('./launch.cjs')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const fixture=name=>fs.readFileSync(path.join(__dirname,'fixtures','frag-'+name+'-only.m4s'))
async function main(){
  const {ctx,base,worker,cleanup}=await launch()
  const origin='https://www.bilibili.com'
  const cdn='https://sample.mcdn.bilivideo.cn:8082'
  const audio=fixture('audio'),video=fixture('video')
  let deny=true,seen=0,oldAfterRefresh=0,badOrigin=0,rangeWarnings=0
  try {
    ctx.setDefaultTimeout(9000)
    await ctx.route(/^https?:\/\//,async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===origin) return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Track Test</title><body>Test</body>'})
      if(url.origin!==cdn) return route.abort()
      const h=req.headers()
      // The popup also has native video/audio elements, independent of the track reader.
      if((req.resourceType()!=='media' && h.origin!==origin) || h.cookie) {badOrigin++;console.log('unexpected request type',req.resourceType())}
      if(!deny && url.search==='?old') oldAfterRefresh++
      seen++
      const headers={'access-control-allow-origin':origin,'cache-control':'no-store',
        'access-control-expose-headers':'Content-Range, Content-Length'}
      if(deny || url.search==='?old') return route.fulfill({status:403,headers,body:''})
      const isAudio=url.pathname.endsWith('-300.m4s')
      const buf=isAudio?audio:video
      const start=isAudio?Number(h.range?.match(/^bytes=(\d+)-/)?.[1]||0):0
      if(isAudio) headers['content-range']='bytes '+start+'-'+(buf.length-1)+'/'+buf.length
      headers['content-length']=String(buf.length-start)
      await route.fulfill({status:isAudio?206:200,headers,contentType:isAudio?'audio/mp4':'video/mp4',body:buf.subarray(start)})
    })
    const page=await ctx.newPage()
    await page.goto(origin+'/test')
    const id=await worker.evaluate(async origin=>(await chrome.tabs.query({})).find(t=>t.url===origin+'/test').id,origin)
    const set=async tag=>{
      const doc=await worker.evaluate(async id=>(await chrome.scripting.executeScript({target:{tabId:id},func:()=>true}))[0].documentId,id)
      const tracks=[100,300].map(n=>{
        const name='12345678-1-'+n+'.m4s'
        return {name,format:'m4s',url:cdn+'/'+name+'?'+tag,kind:'video',host:'sample.mcdn.bilivideo.cn',bili:true,track:true,
          size:n===100?video.length:audio.length,frameId:0,documentId:doc,sourceTab:id,observedId:tag+n}
      })
      await worker.evaluate(({id,tracks})=>chrome.storage.session.set({['tab:'+id]:{items:tracks}}),{id,tracks})
      return tracks
    }
    const open=async (tag,tracks,inline=false)=>{
      const task={item:tracks[0],sourceId:id,title:'StreamSnap test'}
      if(inline) task.inline={tracks,width:640,height:360,duration:6}
      else task.audioItem=tracks[1]
      await worker.evaluate(({tag,task})=>chrome.storage.session.set({['merge:'+tag]:task}),{tag,task})
      const merge=await ctx.newPage()
      merge.on('console',msg=>{if(msg.text().includes('did not respond to a range')) rangeWarnings++})
      merge.on('pageerror',e=>console.error(e.message))
      await merge.goto(base+'merge.html#'+tag)
      return merge
    }
    const old=await set('old')
    const failed=await open('blocked',old)
    try {await failed.getByText(/HTTP 403/).waitFor()}
    catch(e){console.log('requests',seen,'status',await failed.innerText('#status'));throw e}
    assert.equal(await failed.isDisabled('#start'),true)
    assert.equal(await failed.isVisible('#sourcePage'),true)
    await failed.click('#sourcePage')
    await page.reload()
    const fresh=await set('fresh')
    assert.notEqual(old[0].documentId,fresh[0].documentId)
    deny=false
    await failed.click('#refresh')
    try {await failed.locator('#start:enabled').waitFor()}
    catch(e){console.log('refresh',await failed.innerText('#status'));throw e}
    assert.equal(oldAfterRefresh,0)
    assert.equal((await worker.evaluate(()=>chrome.downloads.search({}))).length,0)
    console.log('403 stopped. Refresh found same work on new document without using stale links.')
    await failed.close()
    const popup=await ctx.newPage()
    await popup.addInitScript(tabId=>{
      if(location.protocol==='chrome-extension:') chrome.tabs.query=async()=>[await chrome.tabs.get(tabId)]
    },id)
    popup.on('console',msg=>{if(msg.text().includes('did not respond to a range')) rangeWarnings++})
    const before=seen
    await popup.goto(base+'popup.html')
    await popup.locator('article .preview').first().click()
    await popup.locator('#join:enabled').waitFor()
    assert.ok(seen>=before+2)
    await popup.close()
    console.log('Popup detected both tracks without sequential cache warning')
    const merge=await open('mixed',fresh,true)
    try {await merge.getByText(/有声 MP4 已保存/).waitFor({timeout:18000})}
    catch(e){console.log('mixed',await merge.innerText('#status'));throw e}
    const [saved]=await worker.evaluate(()=>chrome.downloads.search({}))
    assert.equal(saved.state,'complete')
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',saved.filename]))
    assert.deepEqual(probe.streams.map(t=>t.codec_name),['h264','aac'])
    assert.equal(badOrigin,0)
    assert.equal(rangeWarnings,0)
    console.log('200 sequential video + 206 audio: H.264 and AAC, no range warning, no credentials.')
  } finally {await cleanup()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
