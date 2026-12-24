// Isolated content script. No player patching or media requests from the page.
;(()=>{
  const players=new Map()
  const protectedVideos=new WeakSet()
  const labels={download:'下载视频',merge:'合并下载',playlist:'选择画质并下载'}
  const controller=new AbortController()
  const {signal}=controller
  let frame,refresh
  const listen=(node,event,fn)=>node.addEventListener(event,fn,{capture:true,passive:true,signal})
  const visible=new IntersectionObserver(entries=>{
    for(const e of entries) {
      const p=players.get(e.target)
      if(p) p.visible=e.isIntersecting
    }
    schedule(true)
  })
  const resize=new ResizeObserver(()=>schedule(false))
  function watch(video) {
    if(players.has(video)) return
    players.set(video,{video,visible:false})
    visible.observe(video)
    resize.observe(video)
  }
  function remove(p) {
    clearTimeout(p.timer)
    p.host?.remove()
    p.host=null
    p.match=null
  }
  function stop() {
    controller.abort()
    visible.disconnect()
    resize.disconnect()
    observer.disconnect()
    for(const p of players.values()) remove(p)
    players.clear()
  }
  function describe(v) {
    if(!v.isConnected || !/^(https?:|blob:)/i.test(v.currentSrc) || v.currentSrc.length>8192 || !v.videoWidth || !v.videoHeight ||
      !Number.isFinite(v.duration) || v.duration<=0 || v.srcObject || v.error ||
      v.mediaKeys || protectedVideos.has(v) || v.controlsList?.contains('nodownload')) return
    return {src:v.currentSrc,width:v.videoWidth,height:v.videoHeight,duration:v.duration,
      single:![...players.keys()].some(other=>other!==v && other.isConnected && other.currentSrc && other.videoWidth)}
  }
  function send(op,video,id) {
    if(!chrome.runtime?.id) {stop();return}
    return chrome.runtime.sendMessage({target:'video-action',op,video,id})
  }
  function position(p) {
    const host=p.host
    if(!host) return
    const v=p.video, r=v.getBoundingClientRect(), full=document.fullscreenElement
    const show=p.visible && r.width>=56 && r.height>=56 && r.top>=-5 && r.top<innerHeight-38 &&
      r.right>=38 && r.right<=innerWidth+5 && (!full || (full!==v && full.contains(v))) &&
      v.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})
    host.style.setProperty('display',show?'block':'none','important')
    if(!show) return
    const parent=full || document.documentElement
    if(host.parentNode!==parent) parent.append(host)
    host.style.setProperty('top',Math.round(r.top+9)+'px','important')
    host.style.setProperty('left',Math.round(r.right-43)+'px','important')
  }
  function build(p) {
    const host=p.host=document.createElement('div')
    host.setAttribute('data-streamsnap','')
    host.style.cssText='all:initial!important;position:fixed!important;z-index:2147483647!important;width:34px!important;height:34px!important;isolation:isolate!important;'
    const root=host.attachShadow({mode:'closed'})
    root.innerHTML=`<style>
      button{box-sizing:border-box;display:grid;place-items:center;width:34px;height:34px;cursor:pointer;
        border:1px solid #ffffff85;border-radius:11px;background:linear-gradient(135deg,#4c0a6c,#a00e72 57%,#e60e4f);
        box-shadow:0 2px 8px #18062050;color:white;opacity:.87;padding:0}
      button:hover,button:focus-visible{opacity:1;outline:2px solid #fff;outline-offset:1px}
      button:disabled{cursor:wait}
      span{display:none;position:absolute;top:40px;right:0;padding:6px 10px;color:#fff;background:#210925ed;
        border-radius:8px;font:12px/1.5 "Microsoft YaHei UI",sans-serif;white-space:nowrap;pointer-events:none}
      button:is(:hover,:focus-visible,:disabled)+span{display:block}
    </style>
    <button type="button"><svg width="21" height="21" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg></button><span role="status"></span>`
    const button=p.button=root.querySelector('button'), note=p.note=root.querySelector('span')
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','dblclick'])
      button.addEventListener(type,e=>e.stopPropagation())
    button.onclick=async e=>{
      e.preventDefault()
      e.stopPropagation()
      if(!e.isTrusted || button.disabled || !p.match || !p.visible) return
      const video=describe(p.video)
      if(!video || video.src!==p.src) {remove(p);schedule(true);return}
      button.disabled=true
      note.textContent='正在处理…'
      try {
        const result=await send('save',video,p.match.id)
        note.textContent=result?.error || ({download:'已加入下载',merge:'已打开合并页',playlist:'已打开画质选择'})[result?.action] || '视频已变化，请重试'
      } catch {note.textContent='请刷新网页后重试'}
      p.timer=setTimeout(()=>{
        button.disabled=false
        schedule(true)
      },1800)
    }
  }
  async function check(p) {
    const video=describe(p.video)
    const turn=p.turn=Symbol()
    if(!video || !p.visible) {remove(p);return}
    if(p.src!==video.src) remove(p)
    p.src=video.src
    try {
      const result=await send('check',video)
      if(turn!==p.turn || !p.video.isConnected || p.video.currentSrc!==p.src) return
      if(!result?.action || !result.id) {remove(p);return}
      p.match=result
      if(!p.host) build(p)
      if(!p.button.disabled) p.note.textContent=labels[result.action]
      p.button.setAttribute('aria-label','流闪 · '+labels[result.action])
      position(p)
    } catch {if(turn===p.turn) remove(p)}
  }
  function schedule(recheck) {
    if(!players.size || signal.aborted) return
    refresh ||= recheck
    if(frame) return
    frame=requestAnimationFrame(()=>{
      frame=0
      if(!chrome.runtime?.id) return stop()
      for(const [video,p] of players) {
        if(!video.isConnected) {
          visible.unobserve(video)
          resize.unobserve(video)
          remove(p)
          players.delete(video)
          refresh=true
        }
      }
      for(const p of players.values()) {
        position(p)
        if(refresh) check(p)
      }
      refresh=false
    })
  }
  const observer=new MutationObserver(records=>{
    for(const record of records) {
      if(record.type==='attributes') {
        if(record.target.localName==='video') schedule(true)
        continue
      }
      for(const node of record.addedNodes) {
        if(node.nodeType!==1 || node.hasAttribute('data-streamsnap')) continue
        if(node.localName==='video') watch(node)
        node.querySelectorAll('video').forEach(watch)
      }
    }
    schedule(false)
  })
  observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['controlslist','src']})
  document.querySelectorAll('video').forEach(watch)
  for(const type of ['loadedmetadata','loadeddata','playing','emptied','error','encrypted','waitingforkey','durationchange','resize']) {
    listen(document,type,e=>{
      const v=e.target
      if(v.localName!=='video') return
      watch(v)
      if(type==='encrypted' || type==='waitingforkey') protectedVideos.add(v)
      if(type==='emptied') protectedVideos.delete(v)
      schedule(true)
    })
  }
  listen(window,'scroll',()=>schedule(false))
  listen(window,'resize',()=>schedule(false))
  listen(window,'pageshow',()=>schedule(true))
  listen(document,'fullscreenchange',()=>schedule(false))
  chrome.runtime.onMessage.addListener(msg=>{if(msg.target==='video-buttons') schedule(true)})
})()
