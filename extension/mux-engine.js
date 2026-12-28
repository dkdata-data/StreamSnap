import {probe,combine,choose,compatible,workId} from './tracks.js'
import {knownMessage} from './i18n.js'

// This document has runtime messaging but no chrome.tabs or chrome.downloads.
let job
async function match({item,items,inline,audioItem},signal) {
  const work=workId(item)
  const rows=[]
  let failure
  const primary=inline?null:await probe(item,signal)
  if(primary?.video && primary.audio && (!audioItem || audioItem.url===item.url)) return [primary,primary]
  const candidates=audioItem?[audioItem]:items.filter(r=>
    !r.partial && r.frameId===item.frameId && r.documentId===item.documentId &&
    (inline?r.track && work && workId(r)===work:r.url!==item.url &&
      ['mp4','m4s','m4a','m4v'].includes(r.format) && (!work || !workId(r) || workId(r)===work)))
  const unique=candidates.filter((r,i)=>!workId(r) || candidates.findIndex(a=>a.name===r.name && a.size===r.size)===i)
  if(unique.length>16) throw Error('未能确定原视频的轨道，请从原播放页重新发起下载。')
  for(const r of unique) {
    signal.throwIfAborted()
    try {
      const row=await probe(r,signal)
      if(inline && (!compatible(row.duration,inline.duration) ||
        (row.video && row.video.details!==inline.width+' × '+inline.height))) continue
      rows.push(row)
    } catch(e) {signal.throwIfAborted();failure ||= e}
  }
  const videos=rows.filter(r=>r.video)
  const sounds=rows.filter(r=>r.audio && !r.video)
  const video=inline?(videos.length===1?videos[0]:null):primary.video?primary:choose(primary,videos.filter(r=>!r.audio))
  const sound=video?.audio?video:primary?.audio?primary:video && choose(video,sounds)
  if(!video || !sound || !compatible(video.duration,sound.duration) ||
    (audioItem && (video!==primary || sound.item.url!==audioItem.url))) {
    if(failure) throw failure
    throw Error('未能唯一匹配音画，请播放同一视频后重试，或在预览中选择音轨。')
  }
  return [video,sound]
}
async function run(current,task) {
  const {signal}=current.controller
  const send=(op,extra={})=>chrome.runtime.sendMessage({target:'mux',token:current.token,op,...extra})
  let writer
  try {
    const [picture,sound]=await match(task,signal)
    signal.throwIfAborted()
    const dir=await navigator.storage.getDirectory()
    current.dir=await dir.getDirectoryHandle('streamsnap-mux',{create:true})
    current.name='pair-'+current.token+'.mp4'
    const handle=await current.dir.getFileHandle(current.name,{create:true})
    writer=await handle.createWritable()
    await send('progress',{percent:0,video:picture.video.details,audio:sound.audio.codec.toUpperCase(),audioName:sound.item.name})
    let previous=0
    await combine(picture,sound,writer,signal,fraction=>{
      const percent=Math.floor(fraction*100)
      if(percent>previous) {
        previous=percent
        send('progress',{percent}).catch(()=>current.controller.abort())
      }
    })
    signal.throwIfAborted()
    await writer.close()
    writer=null
    const file=await handle.getFile()
    signal.throwIfAborted()
    current.url=URL.createObjectURL(file)
    const result=await send('file',{url:current.url,size:file.size})
    if(!result?.ok) throw Error('下载服务不可用。')
  } catch(e) {
    await writer?.abort().catch(()=>{})
    await release(current)
    if(current.cancelled) {
      await send('cancelled').catch(()=>{})
      return
    }
    const error=signal.aborted?'后台合并已中断，请重新匹配。':e.message?.includes('HTTP 403')?
      'HTTP 403 · 站点拒绝读取轨道。请返回原播放页，刷新后播放同一视频几秒，再点「重新匹配」。若仍被拒绝，请使用平台允许的下载方式。':
      e.name==='QuotaExceededError'?'磁盘空间不足，请清理后重试。':
      knownMessage(e.message)?e.message:'无法读取或合并媒体。请确认地址有效，或选择本地完整的未加密文件。'
    await send('error',{error}).catch(()=>{})
  }
}
async function release(current) {
  if(current.url) URL.revokeObjectURL(current.url)
  if(current.name) await current.dir.removeEntry(current.name).catch(()=>{})
  if(job===current) job=null
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg.target!=='mux-engine' || sender.id!==chrome.runtime.id || sender.tab) return
  if(msg.op==='start' && !job) {
    job={token:msg.token,controller:new AbortController()}
    reply({ok:true})
    run(job,msg.task)
  } else if(job && job.token===msg.token) {
    if(msg.op==='cancel') {
      job.cancelled=true
      job.controller.abort()
    }
    if(msg.op==='release') {
      release(job).then(()=>reply({ok:true}))
      return true
    }
    reply({ok:true})
  } else reply({ok:false})
})
