import {t} from './i18n.js'
// Runs only in the active tab's isolated world. Use controls exposed by the page.
export async function pageControls(request) {
  const visible=el=>el && el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0
  const area=v=>v.clientWidth*v.clientHeight*(v.paused?1:4)
  const video=[...document.querySelectorAll('video')].filter(visible).sort((a,b)=>area(b)-area(a))[0]
  const size=video?.videoHeight ? video.videoWidth+' × '+video.videoHeight : ''
  if(request.action==='inspect') {
    const error=document.querySelector('.ytp-error-content-wrap,yt-playability-error-supported-renderers')
    const notice=!size && visible(error)?(/登录|登入|sign in/i.test(error.innerText)?'YouTube 要求登录验证，正片尚未加载。':'YouTube 播放器报错，请先在原页确认播放状态。'):''
    return {found:!!video,size,local:video?.currentSrc?.startsWith('blob:') || !!video?.srcObject,notice}
  }
  if(request.action==='downloadControl') {
    const button=[...document.querySelectorAll('ytd-download-button-renderer button,yt-download-button-view-model button,#actions button[aria-label]')].find(el=>visible(el) && /下载|下載|download/i.test(el.getAttribute('aria-label')||el.textContent))
    if(button) {
      button.scrollIntoView({block:'center',behavior:'smooth'})
      button.focus({preventScroll:true})
      button.animate([{boxShadow:'0 0 0 4px #cc1772'},{boxShadow:'0 0 0 8px transparent'}],{duration:950,iterations:4})
    }
    return {found:!!button}
  }
  const get=s=>document.querySelector(s)
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const text=el=>(el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g,' ').trim().slice(0,45)
  const looksLikeQuality=s=>/自动|自動|流畅|标清|高清|超清|原画|原畫|蓝光|杜比|超高清|清晰|(?:^|\s)auto|[248]k\b|hdr|(?:144|240|360|480|540|720|1080|1440|2160|2880|4320)\s*[pi]?/i.test(s)
  const options=[]
  function add(el,label,checked,apply,disabled=false) {
    if(!label || !looksLikeQuality(label) || options.some(o=>o.label===label)) return
    const locked=disabled || el.disabled || el.getAttribute('aria-disabled')==='true' || /会员|大會員|premium|开通|付费|登录专享/i.test(label)
    options.push({label,checked:!!checked,disabled:!!locked,apply})
  }
  for(const menu of document.querySelectorAll('select[data-quality],select[name="quality"],select[aria-label*="画质"],select[aria-label*="清晰度"],select[aria-label*="quality" i]')){
    if(!visible(menu) || menu.disabled) continue
    for(const opt of menu.options) add(opt,text(opt),opt.selected,()=>{
      menu.value=opt.value
      menu.dispatchEvent(new Event('input',{bubbles:true}))
      menu.dispatchEvent(new Event('change',{bubbles:true}))
    })
    if(options.length)break
  }
  function fromNodes(nodes) {
    for(const el of nodes) {
      const selected=el.matches('[aria-checked=true],[aria-selected=true],.selected,.active,.bpx-state-active,.bpx-state-selected,.bilibili-player-active,.vjs-selected')
      add(el,text(el),selected,()=>el.click(),el.matches('.disabled,.bpx-state-disabled,[disabled]'))
    }
  }
  const native='.bpx-player-ctrl-quality-menu-item,.bpx-player-ctrl-quality-menu [data-value],.bilibili-player-video-quality-menu li,.squirtle-video-quality-item,xg-quality .xgplayer-definition li,.xgplayer-definition li,.vjs-quality-selector .vjs-menu-item,[data-plyr="quality"][role="menuitemradio"]'
  if(!options.length) fromNodes(document.querySelectorAll(native))
  if(!options.length) {
    const trigger=get('.bpx-player-ctrl-quality,.bilibili-player-video-quality,.xgplayer-definition,.squirtle-video-quality')
    if(trigger){
      for(const type of ['mouseenter','mouseover']) trigger.dispatchEvent(new MouseEvent(type,{bubbles:true}))
      await sleep(240)
      fromNodes(document.querySelectorAll(native))
      if(!options.length) fromNodes(trigger.querySelectorAll('li,[role=menuitemradio],[data-index]'))
    }
  }
  const yt=video?.closest('.html5-video-player') || get('#movie_player')
  const gear=yt?.querySelector('.ytp-settings-button')
  let opened=false
  if(!options.length && gear){
    const entries=()=>[...yt.querySelectorAll('.ytp-settings-menu .ytp-menuitem')].filter(visible)
    const qualities=()=>entries().filter(el=>el.getAttribute('role')==='menuitemradio' && looksLikeQuality(text(el)))
    if(!entries().length){ gear.click();opened=true;await sleep(250) }
    if(!qualities().length) {
      const item=entries().find(el=>/^(画质|畫質|清晰度|视频质量|品質|quality|qualität|qualité|calidad|화질|画質)$/i.test(text(el.querySelector('.ytp-menuitem-label')||el)))
      if(item){item.click();await sleep(320)}
    }
    fromNodes(qualities())
  }
  if(!options.length && video) {
    const sources=[...video.querySelectorAll('source[src]')].filter(el=>/^https?:/.test(el.src))
    if(sources.length>1 && (!video.currentSrc || sources.some(s=>s.src===video.currentSrc))) {
      for(const src of sources) {
        const n=src.getAttribute('size') || src.dataset.res || src.dataset.height
        const label=src.getAttribute('label') || (n?n+'p':src.src.match(/\b\d{3,4}p\b/i)?.[0])
        add(src,label,video.currentSrc===src.src,()=>{
          const {currentTime,paused,playbackRate}=video
          video.addEventListener('loadedmetadata',()=>{
            if(currentTime<video.duration) video.currentTime=currentTime
            video.playbackRate=playbackRate
            if(!paused) video.play().catch(()=>{})
          },{once:true})
          video.src=src.src
          video.load()
        })
      }
    }
  }
  const chosen=options.find(o=>o.label===request.label && !o.disabled)
  if(chosen) chosen.apply()
  if(opened && gear.getAttribute('aria-expanded')==='true') gear.click()
  return {size,applied:!!chosen,options:options.map(({label,checked,disabled})=>({label,checked,disabled}))}
}

export async function runOnTab(tabId,request) {
  const [result]=await chrome.scripting.executeScript({target:{tabId},func:pageControls,args:[request]})
  if(!result?.result) throw Error(t('无法读取此页播放器'))
  return result.result
}

export function qualityMenu(tabId) {
  const trigger=document.querySelector('#pageQuality')
  const box=document.querySelector('#pageMenu')
  const message=document.querySelector('#pageMessage')
  const list=document.querySelector('#pageOptions')
  function hide(){box.hidden=true;trigger.setAttribute('aria-expanded','false')}
  document.addEventListener('click',e=>{if(!e.composedPath().includes(box) && !trigger.contains(e.target))hide()})
  document.addEventListener('keydown',e=>{if(e.key==='Escape')hide()})
  trigger.onclick=async()=>{
    if(!box.hidden) return hide()
    box.hidden=false
    trigger.setAttribute('aria-expanded','true')
    list.replaceChildren()
    message.textContent=t('正在读取原网页的画质菜单…')
    try{
      const {size,options}=await runOnTab(tabId,{action:'list'})
      const now=size?t('当前画面 ')+size+t('。'):''
      message.textContent=now+(options.length?t('选择原网页播放器的画质。'):t('未识别到可切换选项，请在原播放器的设置中调整。'))
      for(const o of options){
        const button=document.createElement('button')
        button.classList.toggle('current',o.checked)
        button.textContent=o.label
        button.disabled=o.disabled
        button.onclick=async()=>{
          list.replaceChildren()
          message.textContent=t('正在切换网页画质…')
          try {
            const result=await runOnTab(tabId,{action:'pick',label:o.label})
            message.textContent=result.applied?t('已选择 ')+o.label+t('，实际画质以网页播放器为准。'):t('选项发生变化，请重新打开画质菜单。')
          } catch {message.textContent=t('切换失败，请回到原网页调整。')}
        }
        list.append(button)
      }
    }catch{message.textContent=t('无法访问播放器，请在普通视频网页打开插件并检查站点权限。')}
  }
}
