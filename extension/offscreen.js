// Chrome permits a single offscreen document. Serialize creation and teardown
// and keep it alive until both consumers have released their files.
export const offscreenURL=chrome.runtime.getURL('recorder.html')
export async function exists() {
  return (await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[offscreenURL]})).length>0
}
export function ensureDocument() {
  return navigator.locks.request('streamsnap-offscreen',async()=>{
    if(!await exists()) await chrome.offscreen.createDocument({
      url:'recorder.html',reasons:['USER_MEDIA','BLOBS'],
      justification:'按用户操作在本机录制标签页或合并音视频，保留临时文件直至下载完成。'
    })
  })
}
export function releaseDocument(owner) {
  return navigator.locks.request('streamsnap-offscreen',async()=>{
    const {capture,mux}=await chrome.storage.session.get(['capture','mux'])
    if(owner!=='capture' && ['starting','recording','paused','saving'].includes(capture?.phase)) return
    if(owner!=='mux' && mux?.active) return
    if(await exists()) await chrome.offscreen.closeDocument()
  }).catch(()=>{})
}
