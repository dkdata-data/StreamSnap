import {filename} from './media.js'
import {t} from './i18n.js'
const session=chrome.storage.session
const offscreenURL=chrome.runtime.getURL('recorder.html')
const popupURL=chrome.runtime.getURL('popup.html')
const active=c=>!!c && ['starting','recording','paused','saving'].includes(c.phase)
let starting=false
let closing=null
async function read() {return (await session.get('capture')).capture}
export async function updateBadge(tabId) {
  const key='tab:'+tabId
  const data=await session.get(['capture',key])
  const c=data.capture, page=data[key]
  const recording=active(c) && c.tabId===tabId
  const text=recording?(c.phase==='saving'?'…':c.phase==='paused'?'Ⅱ':'REC'):page?.paused?'Ⅱ':String(page?.items.length||'')
  await Promise.all([
    chrome.action.setBadgeText({tabId,text}),
    chrome.action.setBadgeBackgroundColor({tabId,color:recording?'#cd2645':'#861478'})
  ]).catch(()=>{})
}
async function write(c) {
  await session.set({capture:c})
  await updateBadge(c.tabId)
}
async function exists() {
  return (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[offscreenURL]})).length>0
}
async function closeRecorder() {
  if(!closing) closing=(async()=>{
    if(await exists()) await chrome.offscreen.closeDocument()
  })().catch(()=>{}).finally(()=>{closing=null})
  return closing
}
function send(c,op,extra={}) {
  return chrome.runtime.sendMessage({target:'recorder',token:c.token,op,...extra})
}

// Runs in the isolated world of the tab selected in the extension popup.
function watchPlayingVideo(token,autoEnd) {
  globalThis.streamSnapWatch?.abort()
  const video=[...document.querySelectorAll('video')].filter(v=>{
    const r=v.getBoundingClientRect()
    return !v.paused && !v.ended && v.readyState>=2 && r.width>0 && r.height>0 &&
      r.bottom>0 && r.top<innerHeight && r.right>0 && r.left<innerWidth
  }).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]
  if(!video) return '请先在当前网页播放视频，看到画面后再开始。'
  const protectedSource=()=>[...document.querySelectorAll('video,audio')].some(v=>v.mediaKeys || v.currentSrc.startsWith('skd:'))
  if(protectedSource()) return '受保护的内容无法录制，请使用平台官方播放器。'
  const controller=globalThis.streamSnapWatch=new AbortController()
  const {signal}=controller
  const src=video.currentSrc
  const send=op=>{
    if(signal.aborted) return
    chrome.runtime.sendMessage({target:'recording',op,token}).then(r=>{if(!r?.ok)controller.abort()}).catch(()=>controller.abort())
  }
  const on=(event,op)=>video.addEventListener(event,()=>send(op),{signal})
  for(const event of ['encrypted','waitingforkey']) document.addEventListener(event,()=>send('protected'),{capture:true,signal})
  on('pause','pauseVideo')
  on('playing','playVideo')
  on('emptied','finish')
  if(autoEnd) on('ended','finish')
  window.addEventListener('pagehide',()=>send('finish'),{signal})
  const timer=setInterval(()=>{
    if(protectedSource()) send('protected')
    else if(!video.isConnected || src!==video.currentSrc || (autoEnd && video.ended)) send('finish')
  },600)
  const cancel=msg=>{if(msg.target==='endWatch' && msg.token===token) controller.abort()}
  chrome.runtime.onMessage.addListener(cancel)
  signal.addEventListener('abort',()=>{clearInterval(timer);chrome.runtime.onMessage.removeListener(cancel)})
  return ''
}

function unwatch(c) {
  return chrome.tabs.sendMessage(c.tabId,{target:'endWatch',token:c.token},{frameId:0}).catch(()=>{})
}
async function fail(c,message) {
  await unwatch(c)
  await closeRecorder()
  await write({...c,phase:'error',message})
}
async function start({tabId,autoEnd}) {
  if(starting) throw Error('已有录制正在启动。')
  starting=true
  let c
  try {
    const previous=await read()
    if(active(previous) && await exists()) throw Error('请先停止当前录制。')
    if(closing) await closing
    const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true})
    if(!tab || tab.id!==tabId || !/^https?:/.test(tab.url||'')) throw Error('请在要录制的网页重新打开扩展。')
    c={token:crypto.randomUUID(),tabId,phase:'starting',title:tab.title||t('流闪'),elapsed:0}
    await write(c)
    const [check]=await chrome.scripting.executeScript({target:{tabId},func:watchPlayingVideo,args:[c.token,autoEnd]})
    if(!check || check.result) throw Error(check?.result||'无法确认播放状态。')
    if(!await exists()) await chrome.offscreen.createDocument({
      url:'recorder.html',reasons:['USER_MEDIA','BLOBS'],justification:'按用户操作录制当前标签页的画面和音频，并在本机保存文件。'
    })
    const streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:tabId})
    const latest=await read()
    if(latest.phase!=='starting' || latest.token!==c.token) throw Error('播放页面发生变化，已取消。')
    const result=await Promise.race([send(c,'start',{streamId}),new Promise((_,reject)=>setTimeout(()=>reject(Error('录制启动超时，请检查标签页权限。')),12000))])
    if(!result?.ok) throw Error(result?.error||'无法开始录制。')
  } catch(e) {
    const message=/[\u4e00-\u9fff]/.test(e.message)?e.message:'浏览器没有提供标签页录制权限。请在播放页面点击流闪图标后重试。'
    if(c) await fail(c,message)
    throw Error(message)
  } finally {starting=false}
}
async function finish(c,discard=false) {
  if(!active(c) || c.phase==='saving') return
  await write({...c,phase:'saving'})
  await unwatch(c)
  try {
    const response=await send(c,discard?'abort':'stop')
    if(!response?.ok || discard) await fail(c,discard?'检测到受保护内容，已停止录制并丢弃临时数据。':'没有可保存的录制内容。')
  } catch {await fail(c,'录制窗口已退出。')}
}
async function handle(msg,sender) {
  const fromPopup=sender.url===popupURL
  const fromRecorder=sender.url===offscreenURL
  if(fromPopup && msg.op==='start') return start(msg)
  const c=await read()
  if(fromPopup && msg.op==='check') {
    if(active(c) && !starting && !await exists()) await fail(c,'上次录制已中断，请重新开始。')
    return
  }
  if(!active(c)) throw Error('当前没有录制。')
  if(fromPopup && msg.op==='stop') return finish(c)
  if(c.token!==msg.token) throw Error('录制任务已结束。')
  if(fromRecorder) {
    if(msg.op==='error') return fail(c,msg.error)
    if(msg.op==='state' && c.phase!=='saving') {
      return write({...c,phase:msg.phase,elapsed:msg.elapsed,since:msg.since,format:msg.format})
    }
    if(msg.op==='file') {
      await unwatch(c)
      try {
        const url=msg.url
        if(!url.startsWith('blob:'+chrome.runtime.getURL(''))) throw Error('invalid blob')
        const name=filename(c.title+t(' - 录制'),msg.ext)
        const id=await chrome.downloads.download({url,filename:name,conflictAction:'uniquify'})
        await write({...c,phase:'saving',downloadId:id})
        const [result]=await chrome.downloads.search({id})
        await settled(id,result?.state)
      }catch{
        await fail(c,'未能保存录制，请检查下载目录及可用空间。')
      }
    }
    return
  }
  if(sender.tab?.id!==c.tabId || sender.frameId!==0) throw Error('来源不匹配。')
  if(msg.op==='protected') return finish(c,true)
  if(msg.op==='finish') return finish(c)
  if(msg.op==='pauseVideo' || msg.op==='playVideo') await send(c,msg.op).catch(()=>{})
}
export function handleRecording(msg,sender,reply) {
  handle(msg,sender).then(()=>reply({ok:true}),e=>reply({ok:false,error:e.message}))
  return true
}
async function settled(id,state) {
  if(!['complete','interrupted'].includes(state)) return
  const c=await read()
  if(c?.downloadId!==id || c.phase!=='saving') return
  await send(c,'release').catch(()=>{})
  await closeRecorder()
  const ok=state==='complete'
  await write({...c,phase:ok?'complete':'error',message:ok?'上次录制已保存至下载目录。':'浏览器下载被取消或中断。'})
}
chrome.downloads.onChanged.addListener(d=>{if(d.state) settled(d.id,d.state.current)})
async function leaving(id) {
  const c=await read()
  if(c?.tabId===id) await finish(c)
}
chrome.tabs.onRemoved.addListener(leaving)
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url || change.status==='loading') leaving(id)})
chrome.runtime.onStartup.addListener(async()=>{
  const root=await navigator.storage.getDirectory()
  const dir=await root.getDirectoryHandle('streamsnap-recordings').catch(()=>null)
  if(dir) for await(const name of dir.keys()) {
    if(/^capture-[a-f0-9-]{36}\.(mp4|webm)$/.test(name)) await dir.removeEntry(name).catch(()=>{})
  }
})
