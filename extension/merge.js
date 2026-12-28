import {t,initLanguage,knownMessage} from './i18n.js'
import {probe,combine,compatible,choose,workId} from './tracks.js'
import {filename,bytes,httpURL,matchingCapture} from './media.js'
await initLanguage()
const $=s=>document.querySelector(s)
const key='merge:'+location.hash.slice(1)
const task=(await chrome.storage.session.get(key))[key] || JSON.parse(sessionStorage.getItem(key)||'{}')
if(task.item || task.sourceId!=null) {
  sessionStorage.setItem(key,JSON.stringify(task))
  await chrome.storage.session.remove(key)
}
const {item,sourceId,title}=task
let picture,sound,job,reading=false,downloadId,objectURL
const rows=[]
const audio=$('audio')
const progress=$('progress')
const local=!item
const auto=!!item && !sessionStorage.getItem(key+'-opened')
sessionStorage.setItem(key+'-opened','1')

function say(text,error=false) {
  $('#status').textContent=text
  $('#status').classList.toggle('error',error)
  $('#sourcePage').hidden=!error || !Number.isInteger(sourceId) || local
}
function friendly(e) {
  if(e.name==='AbortError') return t('操作已取消。')
  if(e.name==='QuotaExceededError') return t('临时空间不足，请清理磁盘空间，再点击「合并并保存」直接写盘。')
  if(e.message?.includes('HTTP 403')) return t('HTTP 403 · 站点拒绝读取轨道。请返回原播放页，刷新后播放同一视频几秒，再点「重新匹配」。若仍被拒绝，请使用平台允许的下载方式。')
  if((knownMessage(e.message) || /[\u4e00-\u9fff]/.test(e.message)) && !/https?:/i.test(e.message)) return t(e.message)
  return t('无法读取或合并媒体。请确认地址有效，或选择本地完整的未加密文件。')
}
function lock(active) {
  reading=active
  for(const el of document.querySelectorAll('select,input,button:not(#stop)')) el.disabled=active
  $('#start').disabled=active || !picture || !sound || !compatible(picture.duration,sound.duration)
  $('#stop').hidden=!active
  if(!active) progress.hidden=true
}
function clearAudio() {
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  audio.hidden=true
  if(objectURL) URL.revokeObjectURL(objectURL)
  objectURL=null
}
function trackInfo(row,kind) {
  const track=row[kind]
  const details=kind==='audio'?track.channels+t(' 声道'):track.details
  return [details,track.codec.toUpperCase(),track.duration.toFixed(2)+t(' 秒'),row.item.file?t('本机文件'):row.item.host].join(' · ')
}
function trackLabels() {
  for(const [id,kind,selected] of [['picture','video',picture],['sound','audio',sound]]) {
    const select=$('#'+id)
    select.replaceChildren(new Option(kind==='audio'?t('请选择音频轨道'):t('请选择视频轨道'),''))
    rows.forEach((r,i)=>{
      if(r[kind] && (kind==='video'||!r.video||r===picture)) {
        select.add(new Option(r.item.name+'  ·  '+r.duration.toFixed(2)+t(' 秒'),String(i)))
      }
    })
    select.value=selected?String(rows.indexOf(selected)):''
    $('#'+id+'Info').textContent=selected?trackInfo(selected,kind):''
  }
}
function show() {
  clearAudio()
  trackLabels()
  if(sound && sound!==picture){
    audio.hidden=false
    audio.src=sound.item.file?(objectURL=URL.createObjectURL(sound.item.file)):httpURL(sound.item.url)
  }
  $('#folder').hidden=true
  if(picture && sound) {
    if(!compatible(picture.duration,sound.duration)) say(t('音画时长不一致，请选择同一作品的完整轨道。'),true)
    else say(picture===sound?t('原文件已有声音，将保留原音画。'):t('已匹配视频与音频。可先试听确认，再保存 MP4。'))
  } else if(picture) {
    say(rows.some(r=>r.audio && !r.video)?t('请从列表中选择同一作品的音轨，可试听确认。'):t('未找到音轨。请回原页播放几秒后点「重新匹配」，或选择本地音频。'))
  } else if(sound) say(t('已找到音频，请选择对应的视频文件。'))
  else say(t('选择无声视频，再选择配套的音轨。MP4、M4S 和 M4A 均可使用。'))
  lock(false)
}
function match(primary) {
  if(primary.video) {
    picture=primary
    sound=primary.audio?primary:choose(primary,rows.filter(r=>r.audio && !r.video))
  } else {
    sound=primary
    picture=choose(primary,rows.filter(r=>r.video && !r.audio))
  }
}
async function scanPlayer(tracks,startImmediately) {
  const {width,height,duration}=task.inline
  const signal=job.signal
  const candidates=[]
  let failure
  for(const track of tracks) {
    signal.throwIfAborted()
    say(t('正在核对网页视频的画质与时长…'))
    try {
      const row=await probe(track,signal)
      if(compatible(row.duration,duration) && (!row.video || row.video.details===width+' × '+height)) candidates.push(row)
    } catch(e) {signal.throwIfAborted();failure ||= e}
  }
  signal.throwIfAborted()
  rows.splice(0,rows.length,...candidates)
  const videos=rows.filter(r=>r.video)
  if(videos.length===1) match(videos[0])
  else {picture=null;sound=null}
  if(!$('#name').value) $('#name').value=title || t('流闪')
  show()
  if(failure && (!picture || !sound)) say(friendly(failure),true)
  else if(!videos.length) say(t('没有找到与网页画质和时长一致的视频，请回到原页重新播放。'),true)
  else if(videos.length>1) say(t('发现多个相同画质的视频，请在上方选择视频轨道。'))
  else if(failure) say(t('部分轨道无法读取，请核对音画后再保存。'),true)
  else if(startImmediately && picture && sound && compatible(picture.duration,sound.duration)) await save(true)
}
async function scan(startImmediately=false) {
  if(reading) return
  let anchor=local?(picture?.item.file?picture.item:sound?.item):item
  if(!anchor) {show();return}
  clearAudio()
  lock(true)
  job=new AbortController()
  const {signal}=job
  let primary, failure
  try {
    say(t('正在识别音视频轨道…'))
    const tabKey='tab:'+sourceId
    const current=(await chrome.storage.session.get(tabKey))[tabKey]?.items || []
    signal.throwIfAborted()
    if(!local && !startImmediately) {
      rows.length=0
      picture=sound=null
      anchor=matchingCapture(item,current)
      if(!anchor) throw Error('还没检测到同一作品和画质的轨道。请回到原播放页，播放同一视频并选择原画质后重试。')
    }
    if(task.inline) {
      const tracks=startImmediately?task.inline.tracks:current.filter(t=>t.track && !t.partial &&
        t.frameId===anchor.frameId && t.documentId===anchor.documentId && workId(t)===workId(anchor))
      const unique=tracks.filter((t,i)=>tracks.findIndex(r=>r.name===t.name)===i)
      if(!unique.length || unique.length>16) throw Error('未能确定原视频的轨道，请从原播放页重新发起下载。')
      return await scanPlayer(unique,startImmediately)
    }
    const pinned=task.audioItem && (startImmediately?task.audioItem:matchingCapture(task.audioItem,current))
    if(task.audioItem && !pinned) throw Error('未检测到原先选择的音轨，请返回原页重新播放并选择音轨。')
    const list=pinned?[pinned]:current
    const selected=workId(anchor)
    const candidates=list.filter(r=>!r.partial && r.url!==anchor.url && ['mp4','m4s','m4a','m4v'].includes(r.format)
      && (local || anchor.frameId===r.frameId && anchor.documentId===r.documentId)
      && (!selected || !workId(r) || workId(r)===selected))
    primary=await probe(anchor,signal)
    if(pinned && (!primary.video || anchor.partial || !!primary.audio!==(pinned.url===anchor.url)))
      throw Error('预览轨道已变化，请重新匹配后再保存。')
    const sorted=candidates.sort((a,b)=>{
      const rank=r=>(selected && workId(r)===selected?4:0)+(r.kind===(primary.video?'audio':'video')?2:0)+(r.track?1:0)
      return rank(b)-rank(a)
    })
    const found=[primary]
    if(!primary.video || !primary.audio) {
      const queue=sorted.slice(0,16)
      let index=0
      async function next() {
        while(index<queue.length){
          signal.throwIfAborted()
          const candidate=queue[index++]
          say(t('正在匹配同页轨道 · ')+index+' / '+queue.length)
          try {
            const row=await probe(candidate,signal)
            if(primary.video ? row.audio && !row.video : row.video && !row.audio) found.push(row)
          } catch(e) { signal.throwIfAborted();failure ||= e }
        }
      }
      await Promise.all([next(),next()])
    }
    signal.throwIfAborted()
    rows.splice(0,rows.length,...found)
    match(primary)
    if(!$('#name').value) $('#name').value=title || picture?.item.name || t('流闪')
    show()
    if(pinned && !sound) say(t('预览音轨不可用。')+(failure?friendly(failure):t('时长不匹配，已停止下载。请重新匹配。')),true)
    else if(failure && (!picture || !sound)) say(friendly(failure),true)
  } catch(e) {
    show()
    say(friendly(signal.aborted?signal.reason:e),true)
    return
  }
  if(startImmediately && picture && sound && compatible(picture.duration,sound.duration)) await save(true)
}
async function addFile(file,kind) {
  if(!file || reading) return
  job=new AbortController()
  lock(true)
  try {
    const row=await probe({file,name:file.name},job.signal)
    if(!row[kind] || (kind==='audio' && row.video)) throw Error(kind==='audio'?'轨道类型不匹配，请选择完整的纯音频文件。':'轨道类型不匹配，请选择完整的视频文件。')
    rows.push(row)
    if(kind==='video') {
      if(!sound || sound.video || !compatible(row.duration,sound.duration)) match(row)
      else picture=row
      $('#name').value=filename(file.name,'mp4').slice(0,-4)+t(' - 有声')
    } else sound=row
    show()
    if(kind==='video' && !sound && local && sourceId!=null) await scan(false)
  } catch(e){lock(false);say(friendly(e),true)}
}

async function waitForDownload(id) {
  return new Promise((resolve,reject)=>{
    const finish=state=>{
      if(!['complete','interrupted'].includes(state)) return
      chrome.downloads.onChanged.removeListener(listener)
      if(state==='complete') resolve()
      else reject(Error('下载已中断。可点「合并并保存」重新选择保存位置。'))
    }
    const listener=change=>{if(change.id===id) finish(change.state?.current)}
    chrome.downloads.onChanged.addListener(listener)
    chrome.downloads.search({id}).then(([d])=>finish(d?.state||'interrupted'),()=>finish('interrupted'))
  })
}
async function save(automatic) {
  if(!picture || !sound || reading || !compatible(picture.duration,sound.duration)) return
  const name=filename($('#name').value || t('流闪'),'mp4')
  job=new AbortController()
  const signal=job.signal
  let temp,handle,writer,blobURL
  const scratch='pair-'+crypto.randomUUID()+'.mp4'
  lock(true)
  audio.pause()
  $('#folder').hidden=true
  progress.hidden=false
  progress.value=0
  say(t('正在准备合并…'))
  try {
    if(!automatic && window.showSaveFilePicker) {
      handle=await window.showSaveFilePicker({suggestedName:name,types:[{description:t('MP4 视频'),accept:{'video/mp4':['.mp4']}}]})
    } else {
      temp=await (await navigator.storage.getDirectory()).getDirectoryHandle('streamsnap-mux',{create:true})
      handle=await temp.getFileHandle(scratch,{create:true})
    }
    writer=await handle.createWritable()
    await combine(picture,sound,writer,signal,fraction=>{
      progress.value=fraction
      say(t('正在合并音画 · ')+Math.floor(fraction*100)+'%')
    })
    signal.throwIfAborted()
    $('#stop').hidden=true
    await writer.close()
    writer=null
    const file=await handle.getFile()
    if(temp) {
      say(t('已合并，正在保存到浏览器下载目录…'))
      blobURL=URL.createObjectURL(file)
      downloadId=await chrome.downloads.download({url:blobURL,filename:name,conflictAction:'uniquify'})
      await waitForDownload(downloadId)
      $('#folder').hidden=false
    }
    say(t('有声 MP4 已保存 · ')+bytes(file.size))
  } catch(e) {
    await writer?.abort().catch(()=>{})
    say(friendly(signal.aborted?signal.reason:e),true)
  } finally {
    if(blobURL) URL.revokeObjectURL(blobURL)
    if(temp) await temp.removeEntry(scratch).catch(()=>{})
    lock(false)
  }
}

$('#picture').onchange=e=>{
  picture=rows[e.target.value]
  if(picture) match(picture)
  else sound=null
  show()
}
$('#sound').onchange=e=>{sound=rows[e.target.value];show()}
for(const [button,kind] of [['pickVideo','video'],['pickAudio','audio']]) {
  const input=$('#'+kind+'File')
  $('#'+button).onclick=()=>input.click()
  input.onchange=()=>{const file=input.files[0];input.value='';addFile(file,kind)}
}
$('#folder').onclick=()=>chrome.downloads.show(downloadId)
$('#start').onclick=()=>save(false)
$('#stop').onclick=()=>job?.abort()
$('#refresh').onclick=()=>scan(false)
$('#sourcePage').onclick=async()=>{
  try {
    const tab=await chrome.tabs.update(sourceId,{active:true})
    await chrome.windows.update(tab.windowId,{focused:true})
  } catch {say(t('原播放页已关闭。请重新打开视频，从网页右上角或插件重新开始。'),true)}
}
window.onbeforeunload=e=>{if(reading){e.preventDefault();e.returnValue=true}}
window.addEventListener('pagehide',()=>{job?.abort();clearAudio()})
$('#hint').textContent=title || t('选择本地无声视频和配套音轨，原文件会保留。')
window.addEventListener('streamsnap-language',()=>{
  if(!title) $('#hint').textContent=t('选择本地无声视频和配套音轨，原文件会保留。')
  trackLabels()
})
await scan(auto)
