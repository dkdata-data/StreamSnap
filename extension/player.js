import {t} from './i18n.js'
import {httpURL,mergePage} from './media.js'
import {options} from './access.js'

export function attachHls(video,url,origin,onFailure) {
  const Hls=globalThis.Hls
  if(!Hls?.isSupported()) throw Error(t('当前浏览器不支持 HLS 预览'))
  let player,select,level=-1
  function load(position=-1) {
    const instance=player=new Hls({
      enableWorker:false,progressive:true,emeEnabled:false,autoStartLoad:false,
      maxBufferLength:20,maxMaxBufferLength:40,backBufferLength:15,
      fetchSetup:(ctx,init)=>new Request(httpURL(ctx.url),options(ctx.url,origin,init))
    })
    instance.on(Hls.Events.ERROR,(_,err)=>{
      if(!err.fatal || instance!==player) return
      const code=err.response?.code
      onFailure(code===401 || code===403?t('请在工作台检查登录态或链接权限'):t('播放失败，请检查链接、编码和授权 · ')+err.details)
    })
    instance.on(Hls.Events.MANIFEST_PARSED,()=>{
      if(instance!==player) return
      if(select && instance.levels.length>1) {
        const names=instance.levels.map(l=>l.height?l.height+'p':Math.round(l.bitrate/1000)+' kbps')
        select.replaceChildren(new Option(t('自动'),'-1'),...names.map((name,i)=>
          new Option(names.indexOf(name)!==names.lastIndexOf(name)?name+' · '+Math.round(instance.levels[i].bitrate/1000)+'k':name,String(i))))
        if(level>=names.length) level=-1
        select.hidden=false
        select.value=String(level)
        if(level>=0) instance.loadLevel=level
      }
      instance.startLoad(position)
    })
    instance.attachMedia(video)
    instance.loadSource(httpURL(url))
  }
  load()
  return {
    get manualLevel(){return level},
    bind(menu,initial) {
      select=menu
      level=initial
      select.hidden=true
      select.onchange=()=>{
        level=Number(select.value)
        const {currentTime,playbackRate,paused}=video
        // Starting a fresh MediaSource also supports switching between TS and fMP4.
        player.destroy()
        load(currentTime)
        video.playbackRate=playbackRate
        if(!paused) video.play().catch(()=>{})
      }
    },
    destroy(){
      if(select){select.hidden=true;select.onchange=null}
      player.destroy()
      player=null
    }
  }
}

export function mediaInfo(video) {
  const seconds=Math.floor(video.duration)
  const time=Number.isFinite(seconds) ? [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
    .slice(seconds>=3600?0:1).map(v=>String(v).padStart(2,'0')).join(':') : ''
  return [video.videoWidth?video.videoWidth+' × '+video.videoHeight:t('音频'),time].filter(Boolean).join(' · ')
}

export function previewQuality(hls,select,initial=-1) {
  hls.bind(select,initial)
}

export function startPair(video,item,tabId,onQuality,preferred,title,onTracks) {
  let api,closed=false,sound,busy=false
  const bar=document.querySelector('.pair')
  const quality=document.querySelector('.quality')
  const join=document.querySelector('#join')
  function onMatch(track) {
    if(closed) return
    sound=track
    join.hidden=track===null || !!item.partial
    join.disabled=busy || !track
    join.querySelector('span').textContent=track===item?t('下载 MP4'):t('合并下载')
    join.title=track?t('保存有声 MP4 · ')+track.name:t('匹配音轨后可下载')
  }
  onMatch()
  join.onclick=async()=>{
    if(!sound || busy || closed || item.partial) return
    busy=join.disabled=true
    video.pause()
    try {
      await mergePage(item,tabId,title,sound)
    } catch {
      if(!closed) {
        bar.hidden=false
        bar.querySelector('.pairState').textContent=t('打开合并页失败，请重试')
      }
    } finally {
      busy=false
      onMatch(sound)
    }
  }
  import('./paired.js').then(({pairPreview})=>{
    if(!closed) api=pairPreview(video,item,tabId,bar,quality,onQuality,preferred,onMatch,onTracks)
  }).catch(()=>{if(!closed){bar.hidden=true;onMatch(null)}})
  return {selected:()=>api?.selected(),stop(){
    if(closed) return
    closed=true
    api?.stop()
    join.hidden=true
    join.onclick=null
  }}
}
