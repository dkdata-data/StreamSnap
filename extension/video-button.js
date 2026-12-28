// Isolated content script. No player patching or media requests from the page.
;(()=>{
  const players=new Map()
  const protectedVideos=new WeakSet()
  const controller=new AbortController()
  const {signal}=controller
  let frame,refresh,pointer
  let prefs=StreamSnapButton.defaults
  let ready=false
  function configure(value) {
    ready=true
    prefs={...StreamSnapButton.defaults,...value}
    for(const p of players.values()) {
      if(!prefs.enabled) remove(p)
      else if(p.host) StreamSnapButton.style(p.host,p.button,prefs)
    }
    schedule(true)
  }
  chrome.storage.local.get('ui').then(({ui})=>{if(!ready) configure(ui)})
  listen(document,'pointermove',e=>{pointer={x:e.clientX,y:e.clientY,touch:e.pointerType==='touch'};schedule(false)})
  listen(document,'pointerout',e=>{if(!e.relatedTarget){pointer=null;schedule(false)}})
  function listen(node,event,fn){node.addEventListener(event,fn,{capture:true,passive:true,signal})}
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
    const {size,corner}=prefs
    const x=corner.endsWith('l')?r.left+9:r.right-size-9
    const y=corner.startsWith('t')?r.top+9:r.bottom-size-9
    const hovering=pointer && pointer.x>=r.left && pointer.x<=r.right && pointer.y>=r.top && pointer.y<=r.bottom
    const show=prefs.enabled && !full && p.visible && r.width>=size+18 && r.height>=size+18 &&
      x>=0 && y>=0 && x+size<=innerWidth && y+size<=innerHeight &&
      v.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})
    host.style.setProperty('display',show?'block':'none','important')
    if(!show) return
    const on=prefs.display==='always' || hovering || pointer?.touch || p.button.disabled || host===document.activeElement
    host.style.setProperty('opacity',on?'1':'0','important')
    host.style.setProperty('pointer-events',on?'auto':'none','important')
    if(host.parentNode!==document.documentElement) document.documentElement.append(host)
    host.style.setProperty('top',Math.round(y)+'px','important')
    host.style.setProperty('left',Math.round(x)+'px','important')
  }
  function build(p) {
    const host=p.host=document.createElement('div')
    host.setAttribute('data-streamsnap','')
    host.style.cssText='all:initial!important;position:fixed!important;z-index:2147483647!important;transition:opacity .16s!important;isolation:isolate!important;'
    const root=host.attachShadow({mode:'closed'})
    root.innerHTML=StreamSnapButton.template
    const button=p.button=root.querySelector('button'), note=p.note=root.querySelector('span')
    StreamSnapButton.style(host,button,prefs)
    button.onfocus=button.onblur=()=>schedule(false)
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','dblclick'])
      button.addEventListener(type,e=>e.stopPropagation())
    button.onclick=async e=>{
      e.preventDefault()
      e.stopPropagation()
      if(!e.isTrusted || button.disabled || !p.match || !p.visible) return
      const video=describe(p.video)
      if(!video || video.src!==p.src) {remove(p);schedule(true);return}
      button.disabled=true
      const match=p.match
      note.textContent=match.busy
      try {
        const result=await send('save',video,p.match.id)
        if(result?.action==='merge' && !result.error) {
          if(button.matches('.ok,.failed,.busy')) return
        }
        note.textContent=result?.error || result?.notice || match.changed
      } catch {note.textContent=match.retry}
      p.timer=setTimeout(()=>{
        button.disabled=false
        schedule(true)
      },1800)
    }
  }
  async function check(p) {
    const video=describe(p.video)
    const turn=p.turn=Symbol()
    if(!ready || !prefs.enabled || !video || !p.visible) {remove(p);return}
    if(p.src!==video.src) remove(p)
    p.src=video.src
    try {
      const result=await send('check',video)
      if(!prefs.enabled || turn!==p.turn || !p.video.isConnected || p.video.currentSrc!==p.src) return
      if(!result?.action || !result.id) {remove(p);return}
      p.match=result
      if(!p.host) build(p)
      if(!p.button.disabled) p.note.textContent=result.label
      p.button.setAttribute('aria-label',result.accessible)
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
  chrome.runtime.onMessage.addListener(msg=>{
    if(msg.target==='video-buttons') schedule(true)
    if(msg.target!=='mux-indicator') return
    for(const p of players.values()) {
      if(!p.host || p.match?.id!==msg.id) continue
      const button=p.button
      clearTimeout(p.timer)
      const done=msg.phase==='complete', failed=msg.phase==='error', cancelled=msg.phase==='cancelled'
      button.disabled=true
      button.classList.toggle('busy',!done && !failed && !cancelled)
      button.classList.toggle('ok',done)
      button.classList.toggle('failed',failed)
      button.style.setProperty('--progress',Math.max(3,msg.percent)+'%')
      p.note.textContent=msg.label
      if(done || failed) button.querySelector('path').setAttribute('d',done?'M4 12l5 5L20 6':'M12 4v10m0 5v1')
      // Recover even if Chrome interrupts a worker between progress events.
      p.timer=setTimeout(()=>{
        button.disabled=false
        button.classList.remove('ok','failed','busy')
        button.querySelector('path').setAttribute('d','M12 3v12m-6-6 6 6 6-6M5 21h14')
        schedule(true)
      },done || failed || cancelled?2000:30000)
      schedule(false)
    }
  })
  chrome.storage.local.onChanged.addListener(changes=>{if(changes.ui) configure(changes.ui.newValue);if(changes.language) schedule(true)})
})()
