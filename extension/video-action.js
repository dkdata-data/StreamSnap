import {canMerge,filename,httpURL,platform,workId} from './media.js'
import {t} from './i18n.js'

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

export async function videoRequest(message,sender,startMux) {
  const tab=sender.tab
  if(!Number.isInteger(tab?.id) || sender.id!==chrome.runtime.id || !/^https?:/.test(sender.url)) return {}
  const key='tab:'+tab.id
  const {[key]:state,capture}=await chrome.storage.session.get([key,'capture'])
  if(capture?.tabId===tab.id && ['starting','recording','paused','saving'].includes(capture.phase)) return {}
  const match=resolveVideo(state,sender,message.video)
  if(!match) return {}
  const {item,action,site,inline}=match
  if(message.op==='check') {
    const label=t({download:'下载视频',merge:'合并下载',playlist:'选择画质并下载'}[action])
    return {action,id:item.observedId,label,accessible:t('流闪 · ')+label,
      busy:t('正在处理…'),changed:t('视频已变化，请重试'),retry:t('请刷新网页后重试')}
  }
  if(message.op!=='save' || !item.observedId || message.id!==item.observedId) return {}
  const title=tab.title || item.name
  if(action==='merge') {
    const result=await startMux({item,sourceId:tab.id,title,inline})
    if(!result.ok) return {error:t(result.error)}
  } else if(action==='playlist') {
    const id=crypto.randomUUID()
    await chrome.storage.session.set({[id]:{...item,title,site,sourceId:tab.id}})
    try {await chrome.tabs.create({url:chrome.runtime.getURL('studio.html#'+id)})}
    catch(e) {await chrome.storage.session.remove(id);throw e}
  } else {
    const name=site && message.video.single?title:item.name
    await chrome.downloads.download({url:httpURL(item.url),filename:filename(name,item.format),conflictAction:'uniquify'})
  }
  return {action,notice:t({download:'已加入下载',merge:'已开始后台合并',playlist:'已打开画质选择'}[action])}
}
