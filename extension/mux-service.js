import {ensureDocument,releaseDocument,offscreenURL,exists} from './offscreen.js'
import {filename,matchingCapture} from './media.js'

const session=chrome.storage.session
const isView=sender=>sender.id===chrome.runtime.id &&
  ['popup.html','studio.html'].some(file=>sender.url?.split('#')[0]===chrome.runtime.getURL(file))
const fromEngine=sender=>sender.id===chrome.runtime.id && sender.url===offscreenURL && !sender.tab
const engine=(token,op,extra)=>chrome.runtime.sendMessage({target:'mux-engine',token,op,...extra})
const read=async()=>(await session.get('mux')).mux
const serial=fn=>navigator.locks.request('streamsnap-mux-state',fn)

// Forward only ports from our hidden document to the exact captured document.
// The content script enforces the destination allowlist and normal CORS checks.
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='mux-track' || !fromEngine(port.sender)) return
  let page
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;page?.disconnect()})
  port.onMessage.addListener(msg=>{
    if(page) {page.postMessage(msg);return}
    page=chrome.tabs.connect(msg.tabId,{name:'streamsnap-track',documentId:msg.documentId})
    page.onMessage.addListener(data=>port.postMessage(data))
    page.onDisconnect.addListener(()=>{void chrome.runtime.lastError;port.disconnect()})
  })
})

chrome.tabs.onRemoved.addListener(id=>serial(async()=>{
  const state=await read()
  if(state?.sourceId===id) await session.remove('muxRetry')
}))

async function end(state,error,cancelled=false) {
  await engine(state.token,'release').catch(()=>{})
  await releaseDocument('mux')
  if(!error) await session.remove('muxRetry')
  const phase=cancelled?'cancelled':error?'error':'complete'
  await session.set({mux:{...state,phase,error,active:false}})
}
async function settle(id,status) {
  if(!['complete','interrupted'].includes(status)) return
  const state=await read()
  if(!state?.active || state.downloadId!==id) return
  if(status==='interrupted' && state.phase==='cancelling') await end(state,null,true)
  else await end(state,status==='complete'?null:'浏览器下载被取消或中断。')
}
chrome.downloads.onChanged.addListener(d=>{
  if(d.state) serial(()=>settle(d.id,d.state.current))
})

export function startMux(task) {
  return serial(async()=>{
    const old=await read()
    if(old?.active && await exists() && (await engine(old.token,'check').catch(()=>null))?.ok)
      return {ok:false,error:'已有合并任务，请等待完成。'}
    const {sourceId,title,inline}=task
    const key='tab:'+sourceId
    const items=(await session.get(key))[key]?.items || []
    const item=matchingCapture(task.item,items)
    const audioItem=task.audioItem && matchingCapture(task.audioItem,items)
    if(!item || (task.audioItem && (!audioItem || audioItem.documentId!==item.documentId)))
      return {ok:false,error:'还没检测到同一作品和画质的轨道。请回到原播放页，播放同一视频并选择原画质后重试。'}
    const state={token:crypto.randomUUID(),sourceId,observedId:item.observedId,frameId:item.frameId,title:title||item.name,active:true,phase:'matching',percent:0}
    const snapshot={item,audioItem,sourceId,title,inline:inline && {width:inline.width,height:inline.height,duration:inline.duration}}
    await session.set({mux:state,muxRetry:snapshot})
    try {
      await ensureDocument()
      const result=await engine(state.token,'start',{task:{...snapshot,items}})
      if(!result?.ok) throw Error()
      return {ok:true}
    } catch {
      await end(state,'无法启动后台合并，请重新加载扩展。')
      return {ok:false,error:'无法启动后台合并，请重新加载扩展。'}
    }
  })
}
async function handle(msg,sender) {
  const view=isView(sender)
  if(view && msg.op==='start') return startMux(msg.task)
  if(view && msg.op==='retry') {
    const {muxRetry}=await session.get('muxRetry')
    if(muxRetry) return startMux(muxRetry)
    return {ok:false,error:'原播放页已关闭。请重新打开视频，从网页右上角或插件重新开始。'}
  }
  return serial(async()=>{
    const state=await read()
    if(!state) return
    if(view && msg.op==='dismiss' && !state.active && state.token===msg.token)
      return session.remove(['mux','muxRetry'])
    if(!state.active) return
    if(view && msg.op==='check') {
      if(!(await engine(state.token,'check').catch(()=>null))?.ok) await end(state,'后台合并已中断，请重新匹配。')
      else if(state.downloadId) await settle(state.downloadId,(await chrome.downloads.search({id:state.downloadId}))[0]?.state)
      return
    }
    if(msg.token!==state.token) return
    if(view && msg.op==='cancel') {
      if(state.phase==='cancelling') return
      if(state.downloadId) {
        await chrome.downloads.cancel(state.downloadId)
      } else {
        const result=await engine(state.token,'cancel').catch(()=>null)
        if(!result?.ok) return end(state,'后台合并已中断，请重新匹配。')
      }
      await session.set({mux:{...state,phase:'cancelling'}})
      return
    }
    if(!fromEngine(sender)) return
    if(msg.op==='cancelled') return end(state,null,true)
    // A file notification can already be queued when the user cancels.
    // Release that blob instead of handing it off to the download manager.
    if(state.phase==='cancelling') {
      if(msg.op==='file') return end(state,null,true)
      if(msg.op==='progress') return
    }
    if(msg.op==='progress' && !state.downloadId) {
      const {percent,video,audio,audioName}=msg
      await session.set({mux:{...state,phase:'merging',percent,...(video?{video,audio,audioName}:{})}})
    }
    if(msg.op==='error') await end(state,msg.error)
    if(msg.op==='file' && !state.downloadId && msg.url.startsWith('blob:'+chrome.runtime.getURL(''))) {
      try {
        const id=await chrome.downloads.download({url:msg.url,filename:filename(state.title,'mp4'),conflictAction:'uniquify'})
        await session.set({mux:{...state,downloadId:id,phase:'saving',size:msg.size}})
        await settle(id,(await chrome.downloads.search({id}))[0]?.state)
      } catch {await end(state,'下载服务不可用。')}
    }
    return {ok:true}
  })
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg.target!=='mux' || !(isView(sender) || fromEngine(sender))) return
  handle(msg,sender).then(result=>reply(result||{ok:true}),()=>reply({ok:false,error:'后台合并已中断，请重新匹配。'}))
  return true
})
