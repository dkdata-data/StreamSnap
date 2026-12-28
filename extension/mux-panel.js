import {t} from './i18n.js'
import {bytes} from './media.js'
const $=id=>document.getElementById(id)
export function installDialog() {
  document.body.insertAdjacentHTML('beforeend',`<dialog id="mux" aria-labelledby="muxTitle">
  <div class="muxHead"><h2 id="muxTitle">合并下载</h2><button id="minimize" class="square" aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg></button></div>
  <h3></h3><p id="muxTracks"></p>
  <progress max="100"></progress>
  <p id="muxStatus" role="status"></p>
  <div class="muxButtons"><button id="cancelMux">取消任务</button><button id="background" class="primary">后台运行</button>
    <button id="retryMux" class="primary">重新匹配</button><button id="showMux" class="primary">查看下载</button></div>
</dialog>`)
}
export function muxPanel(toast) {
  const modal=$('mux'),summary=$('muxSummary')
  let state
  const send=(op,task)=>chrome.runtime.sendMessage({target:'mux',op,task,token:state?.token})
  function draw() {
    summary.hidden=!state
    if(!state) {modal.close();return}
    const {title,phase,percent,video,audio,size,active,error}=state
    const status=phase==='cancelled'?t('操作已取消。'):phase==='cancelling'?t('正在取消…'):phase==='matching'?t('正在识别音视频轨道…'):phase==='merging'?t('正在合并音画 · ')+percent+'%':
      phase==='saving'?t('正在保存…'):phase==='complete'?t('有声 MP4 已保存 · ')+bytes(size):t(error)
    summary.textContent=(error?t('合并未完成'):status)+'  ·  '+title
    modal.querySelector('h3').textContent=title
    $('muxTracks').textContent=[video,audio,'MP4'].filter(Boolean).join('  ·  ')
    $('muxTracks').title=state.audioName || ''
    if(phase==='matching') modal.querySelector('progress').removeAttribute('value')
    else modal.querySelector('progress').value=percent
    modal.querySelector('progress').hidden=!active
    $('muxStatus').textContent=status
    $('muxStatus').classList.toggle('error',!!error)
    $('cancelMux').disabled=phase==='cancelling'
    $('cancelMux').hidden=$('background').hidden=!active
    $('retryMux').hidden=!error
    $('showMux').hidden=phase!=='complete'
  }
  async function start(task) {
    try {
      const result=await send(task?'start':'retry',task)
      state=(await chrome.storage.session.get('mux')).mux
      draw()
      if(!result?.ok) {
        if(modal.open) $('muxStatus').textContent=t(result.error)
        else toast(t(result.error))
        return
      }
      if(state && !modal.open) modal.showModal()
    }catch {toast(t('无法启动后台合并，请重新加载扩展。'))}
  }
  window.addEventListener('streamsnap-merge',e=>start(e.detail))
  summary.onclick=()=>modal.showModal()
  $('minimize').onclick=$('background').onclick=()=>modal.close()
  modal.onclose=()=>{if(state && !state.active) send('dismiss')}
  $('retryMux').onclick=()=>start()
  $('cancelMux').onclick=async()=>{
    const result=await send('cancel').catch(()=>null)
    if(!result?.ok && state?.active) $('muxStatus').textContent=t('取消未完成，请检查下载记录。')
  }
  $('showMux').onclick=()=>chrome.downloads.show(state.downloadId)
  window.addEventListener('streamsnap-language',draw)
  chrome.storage.session.onChanged.addListener(changes=>{
    if(changes.mux){state=changes.mux.newValue;draw()}
  })
  chrome.storage.session.get('mux').then(data=>{
    state=data.mux
    draw()
    if(state?.active) send('check')
  })
}
