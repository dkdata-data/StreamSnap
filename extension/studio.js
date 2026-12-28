import {t,initLanguage} from './i18n.js'
import {httpURL,filename,bytes,canMerge} from './media.js'
import {load,transfer} from './hls.js'
import {loginOrigin} from './access.js'
import {attachHls,mediaInfo,previewQuality,startPair} from './player.js'
import {installDialog,muxPanel} from './mux-panel.js'
installDialog()
await initLanguage()
muxPanel(message=>status(message,true))
const $=s=>document.querySelector(s)
const video=$('video')
const id=location.hash.slice(1)
let item
if(id) {
  const data=await chrome.storage.session.get(id)
  if (data[id]?.url) {
    item=data[id]
    sessionStorage.setItem(id,JSON.stringify(item))
    await chrome.storage.session.remove(id)
  } else item=JSON.parse(sessionStorage.getItem(id) || 'null')
}
let plan, variant, choices, controller, player, saving=false, origin=null
let playback=new AbortController()
let pair
if(Number.isInteger(item?.sourceId)) {
  $('#back').hidden=false
  const backLabels={'哔哩哔哩':'返回哔哩哔哩','抖音':'返回抖音',YouTube:'返回YouTube'}
  $('#back').textContent=t(backLabels[item.site] || '返回原播放页')
  $('#back').onclick=async()=>{
    try {
      const tab=await chrome.tabs.update(item.sourceId,{active:true})
      await chrome.windows.update(tab.windowId,{focused:true})
    } catch {status(t('原播放页已关闭，请从浏览器历史记录重新打开。'),true)}
  }
}
function resetAccess() {
  origin=null
  $('#login').checked=false
  $('#auth').hidden=true
  try {
    $('#origin').textContent=loginOrigin($('#url').value.trim())
    $('#auth').hidden=false
  } catch {}
}
function status(message='',error=false) {
  $('#status').hidden=!message
  $('#status').classList.toggle('error',error)
  $('#status').textContent=message
}
function busy(active) {
  for (const el of document.querySelectorAll('select,input,button:not(#cancel)')) el.disabled=active
  $('#cancel').hidden=!active
  $('.actions').hidden=!active && !plan
  $('#save').hidden=$('#preview').hidden=!plan || active
  if(!active) $('progress').hidden=true
}
function hideVideo() {
  pair?.stop()
  playback.abort()
  playback=new AbortController()
  video.onloadedmetadata=video.onresize=video.ondurationchange=null
  player?.destroy()
  player=null
  video.onerror=null
  video.pause()
  if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src)
  video.removeAttribute('src')
  video.load()
  video.hidden=true
  $('#preview').textContent=t('播放预览')
}
function showVideo(url) {
  video.hidden=false
  video.onerror=()=>status(t('浏览器无法预览此媒体，请检查格式或链接有效期。'),true)
  video.src=url
}
function report(error) {
  status(error.name==='AbortError'?t('任务已取消'):error.message==='Failed to fetch'?t('请求失败，请检查网络或站点访问限制。'):error.message,true)
}
function duration(n) {
  const t=Math.round(n)
  return [Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(v=>String(v).padStart(2,'0')).join(':')
}
function reset() {
  plan=null
  $('#protected').hidden=true
  $('#watch').onclick=null
  hideVideo()
  $('#detail').hidden=$('.actions').hidden=true
  status()
}
let protection
function protectionText(r) {
  $('#policy').textContent=r.playable
    ? t('加密 HLS 仅提供标准播放。需要服务端正常授权，不提供解密导出。')
    : (r.dash?t('这里只识别 DASH 清单。'):t('此内容需要平台许可。'))+
      (item?.site==='抖音'?t('请返回抖音，查看作品是否允许保存。'):item?.site==='哔哩哔哩'?t('请返回哔哩哔哩播放，或查看官方客户端的缓存选项。'):t('请使用原站播放器或平台提供的离线功能。'))
}
function protectedMedia({restricted:r,url}) {
  protection=r
  $('#protected').hidden=false
  $('#protection').textContent=r.label
  $('#watch').hidden=!r.playable
  protectionText(r)
  status()
  if(r.playable) $('#watch').onclick=()=>stream(url)
}
function beginPlayback(resume=0) {
  if(resume>0) {
    video.addEventListener('canplay',()=>{
      if(Number.isFinite(video.duration) && resume<video.duration) video.currentTime=resume
    },{once:true,signal:playback.signal})
  }
  video.play().catch(()=>{})
}
function stream(url,resume=0) {
  hideVideo()
  status(t('正在加载预览…'))
  video.hidden=false
  try {
    const instance=player=attachHls(video,url,origin,message=>{
      if(player!==instance) return
      hideVideo()
      status(message,true)
    })
    previewQuality(instance,$('.quality'),item?.level)
    video.onloadedmetadata=video.onresize=video.ondurationchange=()=>{
      if(player===instance && video.readyState) status(mediaInfo(video))
    }
    $('#preview').textContent=t('关闭预览')
    beginPlayback(resume)
    video.scrollIntoView({block:'nearest'})
  } catch(e) {hideVideo();report(e)}
}
function display() {
  $('#detail').hidden=false
  $('#parts').textContent=plan.parts.length
  $('#time').textContent=duration(plan.duration)
  $('#source').textContent=plan.init?'fMP4':plan.format.toUpperCase()
  const format=$('#format')
  format.replaceChildren()
  if(plan.format==='ts' && !plan.discontinuous) {
    format.add(new Option(variant.audio?t('M4A · 转封装'):t('MP4 · 转封装'),'mux'))
    if(!variant.audio && !variant.separate) format.add(new Option(t('M4A · 仅音频'),'audio'))
  }
  const raw=variant.audio && plan.format==='mp4'?'m4a':plan.format
  format.add(new Option(raw.toUpperCase()+t(' · 原始格式'),raw))
  updateNote()
  status()
}
function updateNote() {
  const note=[
    variant.separate && t('此画质使用独立音轨，视频文件可能无声。请在上方另选音轨保存。'),
    plan.discontinuous && t('清单中时间戳不连续，保存原始分片后部分播放器可能无法准确跳转。')
  ].filter(Boolean).join(' ')
  $('#note').hidden=!note
  $('#note').textContent=note
}
window.addEventListener('streamsnap-language',()=>{
  if(!item && $('#hint').textContent) $('#hint').textContent=t('粘贴 M3U8 或 MPD 链接，查看可用画质、音轨或保护类型。')
  if(plan) updateNote()
  if(protection && !$('#protected').hidden) protectionText(protection)
  if(choices) choices.forEach((choice,i)=>{
    const option=$('#variant').options[i]
    if(option) option.textContent=choice.label
  })
})
async function analyze(fresh) {
  reset()
  if(fresh) $('#qualities').hidden=true
  busy(true)
  controller=new AbortController()
  status(t('正在读取播放列表…'))
  try {
    if(fresh) {
      variant={url:httpURL($('#url').value.trim())}
      const root=await load(variant.url, controller.signal,origin)
      if(root.restricted) return protectedMedia(root)
      if(root.variants) {
        choices=root.variants
        $('#variant').replaceChildren(...choices.map((v,i)=>new Option(v.label,i)))
        $('#qualities').hidden=false
        variant=choices[0]
      } else plan=root
    } else variant=choices[Number($('#variant').value)]
    if(!plan) {
      let media=await load(variant.url,controller.signal,origin)
      if(media.restricted) return protectedMedia(media)
      if(media.variants) throw Error(t('多层主清单暂不支持，请直接粘贴子清单链接'))
      plan=media
    }
    display()
  } catch(e) {report(e)}
  finally {busy(false)}
}
$('#url').oninput=()=>{
  reset()
  resetAccess()
  $('#qualities').hidden=true
  if(item && $('#url').value.trim()!==item.url){
    $('#hint').textContent=t('粘贴 M3U8 或 MPD 链接，查看画质、音轨或保护类型。')
    $('#back').hidden=true
    $('#name').value=t('流闪-')+new Date().toISOString().slice(0,10)
    item=null
    sessionStorage.removeItem(id)
    history.replaceState(null,'',location.pathname)
  }
}
$('#login').onchange=()=>{
  origin=$('#login').checked?loginOrigin($('#url').value.trim()):null
  analyze(true)
}
$('#form').onsubmit=e=>{e.preventDefault();analyze(true)}
$('#variant').onchange=()=>analyze(false)
$('#cancel').onclick=()=>controller?.abort()
window.onbeforeunload=e=>{if(saving){e.preventDefault(); e.returnValue=true}}
async function save() {
  if (!plan) return
  const audioOnly=$('#format').value==='audio'
  const convert=audioOnly?'audio':plan.format==='ts' && $('#format').value==='mux'
  const ext=convert?(variant.audio || audioOnly?'m4a':'mp4'):$('#format').value
  const name=filename($('#name').value,ext)
  const buffers=[]
  let writer
  controller=new AbortController()
  const signal=controller.signal
  hideVideo()
  busy(true)
  status(t('请选择保存位置…'))
  try {
    if(window.showSaveFilePicker) {
      const file=await window.showSaveFilePicker({suggestedName:name})
      writer=await file.createWritable()
    }
    saving=true
    status(t('正在读取媒体分片…'))
    const progress=$('progress')
    progress.value=0
    progress.hidden=false
    let size=0
    const total=await transfer(plan,convert,signal,async buf=>{
      if(writer) return writer.write(buf)
      size+=buf.byteLength
      if(size>512*1024**2) throw Error(t('当前浏览器不支持直接写盘，内存合并限 512 MB'))
      buffers.push(buf)
    },(i,n,length)=>{
      progress.value=i/n
      status(t('正在合并 ')+i+' / '+n+'   ·   '+bytes(length)+'   ·   '+Math.floor(i*100/n)+'%')
    },origin)
    signal.throwIfAborted()
    if(writer) {
      $('#cancel').hidden=true
      await writer.close()
      writer=null
      status(t('已保存到本地 · ')+bytes(total))
    } else {
      const type={m4a:'audio/mp4',mp4:'video/mp4',aac:'audio/aac',mp3:'audio/mpeg',ts:'video/mp2t'}[ext]
      const blobURL=URL.createObjectURL(new Blob(buffers,{type}))
      try {
        await chrome.downloads.download({url:blobURL,filename:name,saveAs:true})
        status(t('合并完成，已交给浏览器保存 · ')+bytes(total))
      } finally {setTimeout(()=>URL.revokeObjectURL(blobURL),60000)}
    }
  } catch(e) {
    const aborted=signal.aborted
    controller.abort()
    await writer?.abort().catch(()=>{})
    report(aborted?signal.reason:e)
  } finally {saving=false;busy(false)}
}
$('#save').onclick=save
$('#preview').onclick=()=>{
  if(player) {hideVideo();status()}
  else if(plan) stream(variant.url)
}
$('#name').value=item?.title || t('流闪-')+new Date().toISOString().slice(0,10)
if(item) {
  if(item.preview) video.muted=item.muted
  $('#url').value=item.url
  $('#hint').textContent=item.host+' · '+item.name
  if(item.kind==='hls') {
    resetAccess()
    await analyze(true)
    if(item.preview && plan) stream(item.url,item.resume)
  } else {
    $('#title').textContent=item.track?t('M4S 分轨预览'):item.kind==='audio'?t('音频预览'):t('视频预览')
    $('#form').hidden=true
    $('.actions').hidden=false
    $('#preview').hidden=true
    if(item.partial) {
      $('#save').hidden=true
      status(t('当前资源是播放片段，无法直接保存为完整视频。'))
    }
    if(canMerge(item,item.site)) {
      $('#save').classList.remove('primary')
      $('#save').textContent=t('仅保存原轨')
    }
    if(item.track) {
      $('#save').disabled=true
      let encrypted=false
      video.onencrypted=()=>{
        encrypted=true
        $('#join').hidden=true
        $('#save').disabled=true
        status(t('检测到受保护的媒体轨道，请使用平台播放器。'),true)
      }
      video.onloadedmetadata=()=>{
        if(encrypted) return
        const desc=video.videoWidth?video.videoWidth+' × '+video.videoHeight:t('音频轨道')
        status(desc+' · '+duration(video.duration)+t(' · 请确认有权保存这条轨道。'))
        $('#save').disabled=false
      }
    }
    showVideo(httpURL(item.url))
    if(canMerge(item,item.site)) {
      if(Number.isFinite(item.volume)) video.volume=item.volume
      function connect(preferred) {
        pair=startPair(video,item,item.sourceId,(next,audioChoice)=>{
          const {paused,currentTime,playbackRate}=video
          pair.stop()
          item={...item,...next,audioChoice}
          sessionStorage.setItem(id,JSON.stringify(item))
          $('#hint').textContent=item.host+' · '+item.name
          showVideo(httpURL(item.url))
          video.addEventListener('loadedmetadata',()=>{
            if(currentTime<video.duration) video.currentTime=currentTime
            video.playbackRate=playbackRate
            if(!paused) video.play().catch(()=>{})
          },{once:true})
          connect(audioChoice)
        },preferred,item.title)
      }
      connect(item.audioChoice)
      video.addEventListener('encrypted',()=>pair?.stop())
      window.addEventListener('pagehide',()=>pair?.stop())
    }
    if(item.preview) beginPlayback(item.resume)
    $('#save').onclick=async ()=>{
      try {
        const title=item.site && item.title || item.name
        const suffix=item.track?(video.videoWidth?t(' - 视频'):t(' - 音频')):''
        await chrome.downloads.download({url:item.url,filename:filename(title+suffix,item.format)})
        status(t('已加入浏览器下载记录'))
      } catch(e){report(e)}
    }
  }
}
