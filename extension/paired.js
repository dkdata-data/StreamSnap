import {t} from './i18n.js'
import {httpURL} from './media.js'
import {probe,choose,compatible,workId} from './tracks.js'

// Keep the native video controls in charge of a separate audio element.
export function pairPreview(video,item,tabId,bar,quality,onQuality,preferred,onMatch,onTracks) {
  const key='tab:'+tabId
  const controller=new AbortController()
  const {signal}=controller
  const message=bar.querySelector('.pairState')
  message.title=''
  const select=bar.querySelector('select')
  const mute=bar.querySelector('button')
  const volume=bar.querySelector('input')
  const audio=document.createElement('audio')
  audio.hidden=true
  bar.append(audio)
  bar.hidden=false
  message.textContent=t('正在匹配音轨…')
  select.hidden=mute.hidden=volume.hidden=true
  let primary,chosen,scanning=false,again=false,blocked=false
  const known=new Map()
  const label=text=>{if(!signal.aborted) message.textContent=text}
  const listen=(target,event,fn)=>target.addEventListener(event,fn,{signal})
  function setVolume() {
    audio.volume=video.volume
    audio.muted=video.muted
    volume.value=String(video.muted?0:video.volume)
    mute.textContent=blocked?t('开启声音'):video.muted || !video.volume?t('取消静音'):t('静音')
  }
  function seek() {
    if(!chosen || !audio.readyState || !Number.isFinite(video.currentTime)) return
    if(Math.abs(video.currentTime-audio.currentTime)>.13) audio.currentTime=video.currentTime
  }
  function follow() {
    if(signal.aborted || !chosen) return
    if(video.paused || video.ended || video.seeking || video.readyState<3) {audio.pause();return}
    seek()
    audio.playbackRate=video.playbackRate
    if(audio.paused && !blocked) {
      const atStart=chosen
      audio.play().catch(e=>{
        if(signal.aborted || atStart!==chosen || e.name==='AbortError') return
        blocked=true
        label(e.name==='NotAllowedError'?t('请点击开启声音'):t('音轨不可用'))
        setVolume()
      })
    }
  }
  for(const event of ['playing','seeked','ratechange','canplay']) listen(video,event,follow)
  for(const event of ['pause','waiting','seeking','ended']) listen(video,event,()=>audio.pause())
  listen(video,'timeupdate',()=>{if(!audio.paused && !video.seeking) seek()})
  listen(video,'volumechange',setVolume)
  listen(audio,'loadedmetadata',seek)
  listen(audio,'canplay',follow)
  listen(audio,'playing',()=>{if(chosen) label(t('音画同步 · ')+chosen.audio.codec.toUpperCase())})
  listen(audio,'error',()=>{if(chosen) label(t('音轨加载失败'))})
  listen(mute,'click',()=>{
    video.muted=blocked || !video.volume?false:!video.muted
    if(!video.volume) video.volume=.8
    blocked=false
    setVolume()
    follow()
  })
  listen(volume,'input',()=>{
    blocked=false
    video.volume=Number(volume.value)
    video.muted=!video.volume
    setVolume()
    follow()
  })
  function use(row) {
    chosen=row
    onMatch(row?.item)
    message.title=row?.item.name || ''
    audio.pause()
    blocked=false
    mute.hidden=volume.hidden=!row
    if(!row) {
      audio.removeAttribute('src')
      audio.load()
      return
    }
    label(t('已匹配音轨'))
    audio.src=httpURL(row.item.url)
    setVolume()
    follow()
  }
  function update() {
    if(signal.aborted || !primary) return
    const rows=[...known.values()].filter(r=>r && compatible(primary.duration,r.duration))
    onTracks?.([primary,...rows])
    if(signal.aborted) return
    const pictures=[primary,...rows.filter(r=>r.video && workId(item) && workId(item)===workId(r.item))]
    if(pictures.length>1) {
      quality.hidden=false
      quality.replaceChildren(...pictures.map((r,i)=>new Option(r.video.details+' · '+r.video.codec.toUpperCase(),String(i))))
      quality.onchange=()=>onQuality(pictures[Number(quality.value)].item,chosen?.item.url)
    }
    if(primary.audio) return
    const sounds=rows.filter(row=>row.audio && !row.video)
    const match=chosen || sounds.find(r=>r.item.url===preferred) || choose(primary,sounds)
    select.hidden=sounds.length<2
    select.replaceChildren(new Option(t('选择音轨'),''),...sounds.map((r,i)=>new Option((i+1)+' · '+r.item.name,String(i))))
    select.onchange=()=>{
      const row=sounds[select.value]
      use(row)
      if(!row) label(t('请选择音轨'))
    }
    if(match) {
      select.value=String(sounds.indexOf(match))
      if(match!==chosen) use(match)
    } else label(sounds.length?t('有多条音轨'):t('未匹配到音轨，可返回原页继续播放'))
  }
  async function scan() {
    if(!primary?.video || signal.aborted) return
    if(scanning) {again=true;return}
    scanning=true
    try {
      const state=(await chrome.storage.session.get(key))[key]
      const id=workId(item)
      const queue=(state?.items||[]).filter(r=>!r.partial && r.url!==item.url && !known.has(r.url)
        && r.frameId===item.frameId && r.documentId===item.documentId
        && ['mp4','m4s','m4a','m4v'].includes(r.format)
        && (!id || !workId(r) || id===workId(r)))
        .sort((a,b)=>Number(!!id && workId(b)===id)-Number(!!id && workId(a)===id)
          || Number(b.kind==='audio')-Number(a.kind==='audio')).slice(0,16)
      async function worker(){
        while(queue.length && !signal.aborted) {
          const r=queue.shift()
          try { known.set(r.url,await probe(r,signal)) } catch {known.set(r.url,null)}
        }
      }
      await Promise.all([worker(),worker()])
      update()
    } finally {
      scanning=false
      if(again && !signal.aborted){again=false;scan()}
    }
  }
  function changed(changes) {if(changes[key]) scan()}
  chrome.storage.session.onChanged.addListener(changed)
  probe(item,signal).then(row=>{
    if(signal.aborted) return
    primary=row
    if(!primary.video) {bar.hidden=true;onMatch(null);onTracks?.([primary]);return}
    if(primary.audio) {bar.hidden=true;onMatch(item)}
    return scan()
  }).catch(e=>{
    label(e.message?.includes('HTTP 403')?t('HTTP 403 · 请回原页刷新后重试'):t('无法读取分轨信息，请回原页刷新后重试'))
  })
  return {
    selected:()=>chosen?.item.url,
    stop(){
      controller.abort()
      chrome.storage.session.onChanged.removeListener(changed)
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      audio.remove()
      bar.hidden=true
      select.onchange=null
      quality.hidden=true
      quality.onchange=null
    }
  }
}
