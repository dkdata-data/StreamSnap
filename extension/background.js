import {detect} from './media.js'
import {handleRecording,updateBadge} from './recording.js'
const session = chrome.storage.session
const queue = new Map()
// Remove interrupted temporary exports on the next browser startup.
chrome.runtime.onStartup.addListener(async()=>{
  const root=await navigator.storage.getDirectory()
  const dir=await root.getDirectoryHandle('streamnest-mux').catch(()=>null)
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
    await updateBadge(id)
  }).catch(console.error)
  queue.set(key, job)
  job.finally(()=>{ if (queue.get(key) === job) queue.delete(key) })
  return job
}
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
  update(d.tabId, state=>{
    if (state.paused || state.items.some(entry=>entry.url === item.url)) return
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
