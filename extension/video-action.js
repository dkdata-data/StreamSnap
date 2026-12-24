import {canMerge,filename,httpURL,mergePage,platform,workId} from './media.js'

// Only previously observed requests from the player's own document are eligible.
export function resolveVideo(state,sender,video) {
  if(!state || state.paused || !video?.src || !Number.isFinite(video.duration) ||
    video.duration<=0 || !(video.width>0 && video.height>0)) return
  const items=state.items.filter(r=>r.frameId===sender.frameId &&
    (!r.documentId || r.documentId===sender.documentId) && !r.partial && r.format!=='mpd' &&
    (r.kind==='video' || r.format==='m3u8') && !/(^|\.)googlevideo\.com$/i.test(r.host))
  const site=platform(sender.url)
  let item,inline
  if(video.src.startsWith('blob:')) {
    // A MediaSource URL alone does not identify a file. Never guess between
    // players or works. The merge page checks actual track metadata on click.
    if(!video.single || site==='YouTube') return
    const tracks=state.items.filter(r=>r.track && r.bili && !r.partial && r.frameId===sender.frameId &&
      (!r.documentId || r.documentId===sender.documentId))
    if(tracks.length) {
      const id=workId(tracks[0])
      if(!id || tracks.length<2 || tracks.length>16 || tracks.some(t=>workId(t)!==id)
        || items.some(t=>!t.track)) return
      item=tracks[0]
      inline={tracks,width:video.width,height:video.height,duration:video.duration}
    } else if(items.length===1 && items[0].format==='m3u8') item=items[0]
  } else if(/^https?:/i.test(video.src)) {
    const url=httpURL(video.src)
    item=items.find(r=>r.url===url)
    if(!item) {
      const redirected=items.filter(r=>r.sourceUrl===url)
      if(redirected.length===1) item=redirected[0]
    }
  }
  if(!item) return
  const action=inline || canMerge(item,site)?'merge':item.format==='m3u8'?'playlist':'download'
  return {item,action,site,inline}
}

export async function videoRequest(message,sender) {
  const tab=sender.tab
  if(!Number.isInteger(tab?.id) || sender.id!==chrome.runtime.id || !/^https?:/.test(sender.url)) return {}
  const key='tab:'+tab.id
  const {[key]:state,capture}=await chrome.storage.session.get([key,'capture'])
  if(capture?.tabId===tab.id && ['starting','recording','paused','saving'].includes(capture.phase)) return {}
  const match=resolveVideo(state,sender,message.video)
  if(!match) return {}
  const {item,action,site,inline}=match
  if(message.op==='check') return {action,id:item.observedId}
  if(message.op!=='save' || !item.observedId || message.id!==item.observedId) return {}
  const title=tab.title || item.name
  if(action==='merge') {
    await mergePage(item,tab.id,title,null,inline)
  } else if(action==='playlist') {
    const id=crypto.randomUUID()
    await chrome.storage.session.set({[id]:{...item,title,site,sourceId:tab.id}})
    try {await chrome.tabs.create({url:chrome.runtime.getURL('studio.html#'+id)})}
    catch(e) {await chrome.storage.session.remove(id);throw e}
  } else {
    const name=site && message.video.single?title:item.name
    await chrome.downloads.download({url:httpURL(item.url),filename:filename(name,item.format),conflictAction:'uniquify'})
  }
  return {action}
}
