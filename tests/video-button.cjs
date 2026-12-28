const launch=require('./launch.cjs')
const fs=require('node:fs')
const http=require('node:http')
const path=require('node:path')
const assert=require('node:assert/strict')
const fixtures=path.join(__dirname,'fixtures')
const data=name=>fs.readFileSync(path.join(fixtures,name))
const server=http.createServer((req,res)=>{
  const file=req.url.slice(1)
  if(file==='redirect') {res.writeHead(302,{Location:'/three.mp4'});return res.end()}
  if(!file || file==='embed') {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
    return res.end('<!doctype html><title>StreamSnap 测试</title><style>body{background:#faf7fb;margin:20px;height:1400px}video{display:block;width:400px;height:225px;margin:12px 0;background:black;border-radius:12px}</style><video controls src="/one.mp4"></video>'+(file?'':'<video controls src="/two.mp4"></video>'))
  }
  const media={'one.mp4':'sample.mp4','two.mp4':'sample.mp4','three.mp4':'sample.mp4',
    '12345678-1-100.m4s':'frag-video-only.m4s','12345678-1-300.m4s':'frag-audio-only.m4s',
    'video.m3u8':'video.m3u8'}[file]
  if(!media) {res.writeHead(404);return res.end()}
  const buf=data(media)
  const start=Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1]||0)
  const headers={'Content-Type':media.endsWith('.m3u8')?'application/vnd.apple.mpegurl':media.includes('audio')?'audio/mp4':'video/mp4',
    'Accept-Ranges':'bytes','Content-Length':buf.length-start,'Cache-Control':'no-store'}
  if(req.headers.range) headers['Content-Range']='bytes '+start+'-'+(buf.length-1)+'/'+buf.length
  res.writeHead(req.headers.range?206:200,headers)
  res.end(buf.subarray(start))
})
async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const {ctx,worker,cleanup}=await launch()
  try {
    ctx.setDefaultTimeout(8500)
    const page=await ctx.newPage()
    await page.goto(origin)
    const id=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url+'/').id,origin)
    const key='tab:'+id
    const buttons='[data-streamsnap]'
    const count=n=>page.waitForFunction(n=>document.querySelectorAll('[data-streamsnap]').length===n,n)
    const set=items=>worker.evaluate(({key,items})=>chrome.storage.session.set({[key]:{items}}),{key,items})
    try {await count(2)} catch(e){
      console.log(await worker.evaluate(key=>chrome.storage.session.get(key),key))
      throw e
    }
    const atVideo=async index=>{
      const box=await page.locator('video').nth(index).boundingBox()
      const pos={x:box.x+box.width-26,y:box.y+26}
      await page.mouse.move(pos.x,pos.y)
      await page.waitForFunction(({x,y})=>document.elementFromPoint(x,y)?.hasAttribute('data-streamsnap'),pos)
      return pos
    }
    const click=async index=>{
      const pos=await atVideo(index)
      await page.mouse.click(pos.x,pos.y)
    }
    await page.locator('video').first().evaluate(async v=>{
      v.muted=true
      await v.play()
      await new Promise(resolve=>v.requestVideoFrameCallback(resolve))
      v.pause()
    })
    await page.waitForTimeout(350)
    await page.screenshot({path:path.join(fixtures,'video-button.png'),clip:{x:0,y:0,width:440,height:253}})
    await worker.evaluate(id=>chrome.storage.session.set({capture:{tabId:id,phase:'recording'}}),id)
    await count(0)
    await worker.evaluate(()=>chrome.storage.session.remove('capture'))
    await count(2)
    await page.evaluate(()=>window.scrollTo(0,130))
    await page.locator('video').nth(1).evaluate(v=>{v.style.width='352px'})
    await click(1)
    const downloads=()=>worker.evaluate(()=>chrome.downloads.search({}))
    for(let i=0;i<30 && !(await downloads()).length;i++) await page.waitForTimeout(100)
    assert.deepEqual((await downloads()).map(d=>d.url),[origin+'/two.mp4'])
    await page.evaluate(()=>{window.scrollTo(0,0);document.querySelector('video').src='/redirect'})
    await page.waitForFunction(()=>document.querySelector('video').readyState>=2)
    await click(0)
    for(let i=0;i<30 && (await downloads()).length<2;i++) await page.waitForTimeout(100)
    assert.ok((await downloads()).some(d=>d.url===origin+'/three.mp4'))
    console.log('Two players, scroll, resize and source changes passed')
    await page.evaluate(()=>{
      const [a,b]=document.querySelectorAll('video')
      a.controlsList.add('nodownload')
      b.dispatchEvent(new Event('encrypted'))
    })
    await count(0)
    await page.evaluate(()=>{document.body.innerHTML='<iframe width="480" height="300" src="/embed"></iframe>'})
    await page.frameLocator('iframe').locator(buttons).waitFor()
    await page.evaluate(()=>{document.body.replaceChildren()})
    console.log('Blocked players and embedded document passed')
    await page.evaluate(async()=>{
      const video=document.createElement('video')
      video.src=URL.createObjectURL(await (await fetch('/one.mp4')).blob())
      document.body.append(video)
    })
    await page.waitForFunction(()=>document.querySelector('video').readyState>=2)
    const tracks=[100,300].map(num=>{
      const name='12345678-1-'+num+'.m4s'
      return {frameId:0,observedId:String(num),name,host:'localhost',url:origin+'/'+name,format:'m4s',kind:'video',track:true,bili:true}
    })
    const notify=()=>worker.evaluate(id=>chrome.tabs.sendMessage(id,{target:'video-buttons'}),id)
    await set(tracks)
    await notify()
    await count(1)
    const viewCount=()=>worker.evaluate(async()=>(await chrome.tabs.query({})).length)
    const initial=await viewCount()
    await click(0)
    let mux
    for(let i=0;i<100;i++){
      mux=await worker.evaluate(async()=>(await chrome.storage.session.get('mux')).mux)
      if(mux && !mux.active) break
      await page.waitForTimeout(150)
    }
    assert.equal(mux?.phase,'complete',JSON.stringify(mux))
    assert.equal(await viewCount(),initial)
    console.log('Blob player matched video and audio and saved MP4')
    await set([...tracks,{...tracks[0],url:origin+'/98765432-1-800.m4s'}])
    await notify()
    await count(0)
    const list={frameId:0,observedId:'hls',name:'video.m3u8',host:'localhost',url:origin+'/video.m3u8',format:'m3u8',kind:'hls'}
    await set([list])
    await notify()
    await count(1)
    const studioOpen=ctx.waitForEvent('page')
    await click(0)
    const studio=await studioOpen
    await studio.locator('#detail').waitFor()
    await studio.close()
    await worker.evaluate(key=>chrome.storage.session.set({[key]:{paused:true,items:[]}}),key)
    await notify()
    await count(0)
    console.log('Ambiguous work hidden, playlist opened, pause removed button')
  } finally {await cleanup()}
}
run().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>server.close())
