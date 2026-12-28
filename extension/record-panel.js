import {t} from './i18n.js'
export function recordPanel(tab,beforeStart) {
  const $=id=>document.getElementById(id)
  const modal=$('capture'), action=$('captureAction'), toggle=$('record')
  let current, pending=false, error=''
  const working=()=>current && ['starting','recording','paused','saving'].includes(current.phase)
  function draw() {
    const active=working()
    const phase=current?.phase
    const running=phase==='recording'||phase==='paused'
    const elapsed=Math.floor(((current?.elapsed||0)+(phase==='recording'?Date.now()-current.since:0))/1000)
    const clock=[Math.floor(elapsed/3600),Math.floor(elapsed/60)%60,elapsed%60].map(v=>String(v).padStart(2,'0')).join(':')
    toggle.classList.toggle('running',!!active)
    toggle.querySelector('span').textContent=active?(running?(phase==='paused'?t('暂停 '):t('录制 '))+clock:phase==='saving'?t('保存中…'):t('准备中…')):t('录制标签页')
    toggle.disabled=!active && !/^https?:/.test(tab.url||'')
    $('refreshPage').disabled=!!active || !/^https?:/.test(tab.url||'')
    if(!modal.open) return
    const done=phase==='complete'
    modal.querySelector('h2').textContent=active?t('标签页录制'):t('录制当前标签页')
    $('captureOptions').hidden=!!active
    $('visitRecord').hidden=!done
    action.disabled=pending || (active && !running)
    action.classList.toggle('stop',running)
    action.textContent=running?t('停止并保存'):phase==='starting'?t('正在启动…'):phase==='saving'?t('正在保存…'):t('开始录制')
    let info=t('先播放视频，从当前进度开始实时录制。建议切到全屏。')
    if(phase==='starting') info=t('正在连接已选择的标签页…')
    if(running) info=(phase==='paused'?t('等待视频继续播放'):t('录制中'))+' · '+clock+' · '+current.format+t('。关闭弹窗后仍继续，重新点击插件可停止。')
    if(phase==='saving') info=t('正在保存文件，请保持浏览器开启。')
    if(phase==='error'||done) info=t(current.message)
    if(active && current.tabId!==tab.id) info=t('正在处理另一个标签页。')+info
    $('captureInfo').textContent=error||info
  }
  toggle.onclick=()=>{error='';modal.showModal();draw()}
  $('dismissCapture').onclick=()=>modal.close()
  $('visitRecord').onclick=()=>chrome.tabs.create({url:'chrome://downloads/'})
  action.onclick=async()=>{
    if(pending) return
    const stop=working()
    pending=true
    error=''
    if(!stop) beforeStart()
    draw()
    try {
      const result=await chrome.runtime.sendMessage({target:'recording',op:stop?'stop':'start',tabId:tab.id,autoEnd:$('finishAtEnd').checked})
      if(!result?.ok) error=t(result?.error) || t('录制未启动，请重新打开插件。')
    }catch{error=t('无法连接录制服务，请重新加载扩展。')}
    finally {pending=false;draw()}
  }
  chrome.storage.session.onChanged.addListener(changes=>{
    if(changes.capture){current=changes.capture.newValue;draw()}
  })
  chrome.storage.session.get('capture').then(({capture})=>{current=capture;draw()})
  chrome.runtime.sendMessage({target:'recording',op:'check'}).catch(()=>{})
  setInterval(()=>{if(working()) draw()},500)
  window.addEventListener('streamsnap-language',draw)
}
