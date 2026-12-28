import {startMux} from './mux-service.js'
import {detect} from './media.js'
import {handleRecording,updateBadge} from './recording.js'
import {videoRequest} from './video-action.js'
import {readLanguage,t} from './i18n.js'
// Keep worker listeners synchronous. Only wait for the preference when
// serving a localized action, never when registering an extension event.
async function syncLanguage() {
  await readLanguage()
  await chrome.action.setTitle({title:t('StreamSnap / 流闪 · 当前页媒体')})
}
let languageReady=syncLanguage()
chrome.storage.local.onChanged.addListener(changes=>{
  if(changes.language) languageReady=syncLanguage()
})
const session = chrome.storage.session
const queue = new Map()
const notify=id=>chrome.tabs.sendMessage(id,{target:'video-buttons'}).catch(()=>{})
// Keep the button out of recordings, including when the popup is closed.
session.onChanged.addListener(({capture,mux})=>{
  const job=mux?.newValue
  if(job?.observedId) {
    // Only report the status to the matching player. Never expose titles,
    // track addresses, or details from another tab to the content script.
    chrome.tabs.sendMessage(job.sourceId,{
      target:'mux-indicator',id:job.observedId,phase:job.phase,percent:job.percent,
      label:job.phase==='cancelled'?t('操作已取消。'):job.phase==='cancelling'?t('正在取消…'):job.phase==='error'?t('合并未完成'):job.phase==='complete'?t('已保存 MP4'):t('已开始后台合并')
    },{frameId:job.frameId??0}).catch(()=>{})
  }
  if(!capture || capture.oldValue?.phase===capture.newValue?.phase) return
  for(const id of new Set([capture.oldValue?.tabId,capture.newValue?.tabId])) {
    if(Number.isInteger(id)) notify(id)
  }
})
// Remove interrupted temporary exports on the next browser startup.
chrome.runtime.onStartup.addListener(async()=>{
  const root=await navigator.storage.getDirectory()
  const dir=await root.getDirectoryHandle('streamsnap-mux').catch(()=>null)
  if(dir) for await (const name of dir.keys()) {
    if(/^pair-[a-f0-9-]{36}\.mp4$/.test(name)) await dir.removeEntry(name).catch(()=>{})
  }
})
function update(id, task) {
  const key = 'tab:' + id
  const previous = queue.get(key) || Promise.resolve()
  const job = previous.then(async () => {
    const state = (await session.get(key))[key] || {items:[], paused:false}
    const next = task(state)
    if (next === undefined) return
    if (next === null) return session.remove(key)
    await session.set({[key]:next})
    notify(id)
    await updateBadge(id)
  }).catch(console.error)
  queue.set(key, job)
  job.finally(()=>{ if (queue.get(key) === job) queue.delete(key) })
  return job
}
// The video element keeps its original URL across an HTTP redirect.
const redirects=new Map()
const mediaFilter={urls:['http://*/*','https://*/*'],types:['media']}
chrome.webRequest.onBeforeRedirect.addListener(d=>{
  if(d.tabId>=0 && d.url.length<=8192 && !redirects.has(d.requestId)) redirects.set(d.requestId,d.url)
},mediaFilter)
for(const event of [chrome.webRequest.onCompleted,chrome.webRequest.onErrorOccurred])
  event.addListener(d=>redirects.delete(d.requestId),mediaFilter)
chrome.webRequest.onHeadersReceived.addListener(d=>{
  if (d.tabId < 0 || d.initiator?.startsWith('chrome-extension:')) return
  if(d.method==='POST' && /(^|\.)googlevideo\.com$/.test(new URL(d.url).hostname) && new URL(d.url).pathname==='/videoplayback') {
    update(d.tabId,state=>{
      if(state.paused || state.ytPost) return
      state.ytPost=true
      return state
    })
    return
  }
  const item = detect(d)
  if (!item) return
  item.sourceUrl=redirects.get(d.requestId)
  item.frameId=d.frameId
  item.documentId=d.documentId
  item.observedId=crypto.randomUUID()
  if(item.bili && d.documentId && /^https:\/\/([\w-]+\.)*bilibili\.com$/.test(d.initiator || '') &&
     /^https:/.test(item.url) && /(^|\.)bilivideo\.(com|cn)$/.test(item.host) &&
     ['m4s','mp4','m4v','m4a'].includes(item.format)) item.sourceTab=d.tabId
  update(d.tabId, state=>{
    if (state.paused || state.items.some(entry=>entry.url===item.url && entry.frameId===item.frameId && entry.documentId===item.documentId)) return
    state.items.unshift(item)
    state.items.length = Math.min(100,state.items.length)
    return state
  })
}, {urls:['http://*/*','https://*/*']}, ['responseHeaders'])
chrome.webRequest.onBeforeRequest.addListener(d=>{
  if (d.tabId >= 0) update(d.tabId, state=>({paused:state.paused,items:[]}))
}, {urls:['http://*/*','https://*/*'],types:['main_frame']})
chrome.tabs.onRemoved.addListener(id=>update(id,()=>null))
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message.target==='video-action') {
    languageReady.then(()=>videoRequest(message,sender,startMux)).then(reply,()=>reply({error:t('操作失败，请刷新后再试')}))
    return true
  }
  if(message.target==='recording') return handleRecording(message,sender,reply)
  const {op,id}=message
  if(!['pause','clear'].includes(op)) return
  if (sender.url !== chrome.runtime.getURL('popup.html') || !Number.isInteger(id)) return
  update(id,state=>{
    if (op === 'clear') { state.items = []; delete state.ytPost }
    if (op === 'pause') state.paused = !state.paused
    return state
  }).then(()=>reply(true))
  return true
})
