import {t,initLanguage} from './i18n.js'
import {bytes, filename, platform, httpURL, canMerge, mergePage} from './media.js'
import {attachHls,mediaInfo,previewQuality,startPair} from './player.js'
import {qualityMenu,runOnTab} from './quality.js'
import {installDialog,muxPanel} from './mux-panel.js'
import {settings,pills} from './popup-controls.js'
import {recordPanel} from './record-panel.js'
installDialog()
await initLanguage()
const $ = selector=>document.querySelector(selector)
const paths={
  monitor:'M3 4h18v13H3zM12 17v4m-5 0h10',
  back:'M15 5l-7 7 7 7',
  settings:'M9.6 3l.6-1h3.6l.6 2 2.2 1.2 2-.5 2 3.3-1.4 1.7v3.9l1.5 1.9-2 3.4-2.2-.6-2.1 1.3-.6 2.4h-3.6l-.6-2.4-2.1-1.3-2.2.6-2-3.4 1.5-1.9V9.7L3.4 8l2-3.3 2 .5L9.6 4zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  refresh:'M20 10a8 8 0 1 0-1 6M20 4v6h-6',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  plus:'M12 5v14M5 12h14',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  copy:'M9 9h12v12H9zM5 15H3V3h12v2',
  folder:'M3 18V5h7l2 3h9v12H3z',
  play:'M7 4v16l13-8z',
  close:'M6 6l12 12M6 18L18 6',
  expand:'M14 4h6v6M20 4l-9 9M10 5H4v15h15v-6',
  audio:'M9 17V6l11-3v11M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M20 14a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  video:'M3 5h13v14H3zM16 10l6-3v10l-6-3',
  hls:'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4'
}
function icon(el,name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  path.setAttribute('d',paths[name])
  svg.append(path)
  el.prepend(svg)
}
for(const root of [document,$('#resource').content]) {
  root.querySelectorAll('[data-icon]').forEach(el=>icon(el,el.dataset.icon))
}
const [tab]=await chrome.tabs.query({currentWindow:true,active:true})
const key='tab:'+tab.id
const site=platform(tab.url)
pills()
await settings()
muxPanel(toast)
recordPanel(tab,()=>{closePlayer();render()})
let playerInfo
qualityMenu(tab.id)
if(site) {
  $('#siteHint').hidden=false
  $('#siteHint').textContent=site==='抖音'?t('抖音可能预加载其他作品。先预览确认，仅保存获准下载的内容。'):t('预览视频时自动匹配音轨，点「合并下载」保存有声 MP4。')
  if(site==='YouTube') {
    $('#siteHint').textContent=t('播放请求可能只有分片。自己的作品可在 Studio 的「内容」中下载。Premium 离线视频请在原站播放。')
    $('#youtube').hidden=false
    $('#ytLocate').onclick=async()=>{
      try {
        if((await runOnTab(tab.id,{action:'downloadControl'})).found) return window.close()
      } catch {}
      toast(t('原页没有可见的下载按钮，请检查账号和视频权限'))
    }
    runOnTab(tab.id,{action:'inspect'}).then(info=>{playerInfo=info;render()}).catch(()=>{})
    $('#ytStudio').onclick=()=>chrome.tabs.create({url:'https://studio.youtube.com/'})
    $('#ytOffline').onclick=()=>chrome.tabs.create({url:'https://www.youtube.com/feed/downloads'})
  }
}
let kind='all', state={items:[]},timer
$('#host').textContent=tab.url && /^https?:/.test(tab.url) ? new URL(tab.url).hostname : t('当前标签页')
function toast(msg) {
  clearTimeout(timer)
  $('#toast').textContent=msg
  $('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,2400)
}
async function open(item,video=null) {
  const id=crypto.randomUUID()
  const resume=video && !video.ended && Number.isFinite(video.duration)?video.currentTime:0
  const preferences={audioChoice:active?.pair?.selected(),level:active?.hls?.manualLevel,volume:video?.volume}
  await chrome.storage.session.set({[id]:{...item,...preferences,title:tab.title,preview:!!video,resume,muted:!!video?.muted,sourceId:tab.id,site}})
  await chrome.tabs.create({url:chrome.runtime.getURL('studio.html#'+id)})
}
let active=null
// Some M4S audio responses have a video MIME type. Use verified metadata
// for this popup's labels and filters without changing the stored requests.
const verified=new Map()
function identify(rows) {
  let changed=false
  for(const {item,video,audio} of rows) {
    if(!item.track || verified.has(item.url)) continue
    verified.set(item.url,{kind:video?'video':'audio',label:video?'视频 · ':'音轨 · ',details:video?video.details:audio.codec.toUpperCase()})
    changed=true
  }
  if(changed) render()
}
function release() {
  const current=active
  active=null
  if(!current) return
  current.pair?.stop()
  current.hls?.destroy()
  current.video.pause()
  current.video.removeAttribute('src')
  current.video.load()
  $('#screen').replaceChildren()
}
function closePlayer() {
  release()
  $('#viewer').hidden=true
  document.body.classList.remove('viewing')
  $('#expand').onclick=null
}
function preview(item,restore=null) {
  if(active?.item.url===item.url) {
    closePlayer()
    render()
    return
  }
  release()
  const video=document.createElement('video')
  const session=active={item,video}
  video.controls=true
  video.playsInline=true
  const paired=canMerge(item,site)
  video.muted=restore?.muted ?? (!paired && item.kind!=='audio')
  video.volume=restore?.volume ?? 1
  if(restore) {
    video.playbackRate=restore.rate
    video.addEventListener('loadedmetadata',()=>{if(restore.time<video.duration)video.currentTime=restore.time},{once:true})
  }
  video.setAttribute('aria-label',item.name)
  $('#viewer').hidden=false
  document.body.classList.add('viewing')
  $('#now').textContent=item.name
  $('#now').title=item.name
  $('#info').textContent=t('正在加载…')
  $('#screen').className=item.kind==='audio'?'sound':''
  $('#screen').replaceChildren(video)
  $('#expand').onclick=()=>{
    video.pause()
    open(item,video).catch(()=>toast(t('无法打开工作台')))
  }
  render()
  const list=$('#list')
  const row=list.querySelector('.selected')
  if(row) list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top
  function fail(message) {
    if(active!==session || session.failed) return
    session.failed=true
    session.pair?.stop()
    session.hls?.destroy()
    session.hls=null
    video.pause()
    video.removeAttribute('src')
    video.load()
    $('#screen').className='unavailable'
    $('#screen').textContent=message
    $('#info').textContent=t('点「大窗」查看详情')
  }
  function updateInfo() {
    if(active!==session || session.failed || !video.readyState) return
    $('#info').textContent=mediaInfo(video)
    $('#screen').classList.toggle('sound', !video.videoWidth)
  }
  video.onloadedmetadata=video.onresize=video.ondurationchange=updateInfo
  video.onencrypted=()=>fail(t('受保护的媒体，请使用原站播放器'))
  video.onerror=()=>fail(t('暂时无法预览，请检查链接或媒体格式'))
  if(item.format==='mpd') return fail(t('MPD 清单仅支持在工作台查看保护类型'))
  try {
    if(item.kind==='hls') {
      session.hls=attachHls(video,item.url,null,fail)
      previewQuality(session.hls,$('.quality'))
    } else {
      video.src=httpURL(item.url)
      if(paired) session.pair=startPair(video,item,tab.id,(next,audio)=>{
        preview(next,{time:video.currentTime,rate:video.playbackRate,volume:video.volume,muted:video.muted,paused:video.paused,audio})
      },restore?.audio,tab.title,identify)
    }
    if(restore?.paused) return
    video.play().catch(e=>{
      if(e.name!=='NotAllowedError' && e.name!=='AbortError') fail(t('浏览器无法播放此媒体'))
    })
  } catch(e) {fail(e.message)}
}
$('#close').onclick=()=>{closePlayer();render()}
$('#refreshPage').disabled=!/^https?:/.test(tab.url || '')
$('#refreshPage').onclick=async()=>{
  const button=$('#refreshPage')
  button.disabled=true
  closePlayer()
  render()
  try {
    await chrome.tabs.reload(tab.id)
    toast(state.paused?t('已刷新网页，监听仍暂停'):t('正在刷新网页并重新捕获媒体'))
    setTimeout(()=>{button.disabled=false},1200)
  } catch {
    button.disabled=false
    toast(t('当前网页无法刷新'))
  }
}
window.addEventListener('pagehide',closePlayer)
function render() {
  const {items,paused}=state
  $('#pause span').textContent=paused?t('已暂停'):t('监听中')
  $('#pause').classList.toggle('off',!!paused)
  $('#pause').title=paused?t('继续监听当前页'):t('暂停监听当前页')
  $('#clear').disabled=!items.length
  $('#count').textContent=items.length
  for(const button of document.querySelectorAll('[data-kind]:not([data-kind=all])')) {
    button.querySelector('b').textContent=items.filter(i=>(verified.get(i.url)?.kind||i.kind)===button.dataset.kind).length
  }
  const query=$('#search').value.trim().toLowerCase()
  const filtered=items.filter(i=>(kind==='all'||kind===(verified.get(i.url)?.kind || i.kind)) && (i.name+' '+i.host).toLowerCase().includes(query))
  if(active && !filtered.some(item=>item.url===active.item.url)) closePlayer()
  $('#empty').hidden=!!filtered.length
  $('#empty h2').textContent=items.length?t('没有匹配的媒体'):paused?t('已暂停监听'):t('等待网页播放媒体')
  $('#empty p').textContent=items.length?t('换个分类或搜索词试试'):paused?t('点击「已暂停」恢复监听'):t('在网页中播放视频或音乐，已在播放时可刷新网页')
  if(site==='YouTube' && !paused && !items.length) {
    $('#empty h2').textContent=playerInfo?.found?t('已检测到播放器 ')+playerInfo.size:t('尚未发现完整媒体地址')
    $('#empty p').textContent=state.ytPost?t('已检测到 POST 播放请求，不能作为完整文件直接下载。'):playerInfo?.local?t('播放器正在使用浏览器内部媒体地址，未检测到直链。'):t('请播放视频几秒后重新打开插件，或检查网站访问权限。')
  }
  if(site==='YouTube') {
    const notice=t(playerInfo?.notice) || (state.ytPost?t('检测到分段播放请求。'):playerInfo?.size?t('网页播放器 ')+playerInfo.size+t('。'):t('尚未确认完整媒体链接。'))
    $('#siteHint').textContent=notice+t(' 有权录制时可点上方「录制」，自己的作品可在 Studio 导出。')
    if(playerInfo?.notice && !items.length) $('#empty p').textContent=t('在原页完成验证后播放视频，再重新打开插件。')
  }
  $('#list').replaceChildren(...filtered.map(item=>{
    const el=$('#resource').content.firstElementChild.cloneNode(true)
    const get=s=>el.querySelector(s)
    const track=verified.get(item.url)
    const mediaKind=track?.kind || item.kind
    get('.type').classList.add(mediaKind)
    icon(get('.type'),mediaKind)
    get('h3').textContent=item.name
    get('h3').title=item.name
    const hls=item.kind==='hls'
    get('p').textContent=[track ? t(track.label)+track.details : (item.track?(item.kind==='audio'?t('M4S 音轨'):t('M4S 分轨')):item.format.toUpperCase()),!hls && item.size && bytes(item.size),item.host].filter(Boolean).join('  ·  ')
    get('.copy').onclick=async ()=>{
      try { await navigator.clipboard.writeText(item.url); toast(t('已复制媒体链接')) }
      catch { toast(t('复制失败，请保持弹窗在前台')) }
    }
    const selected=active?.item.url===item.url
    el.classList.toggle('selected',selected)
    get('.preview').setAttribute('aria-expanded',String(selected))
    if(selected) {
      get('.preview').textContent=t('收起')
      get('.preview').title=t('关闭预览')
      get('.preview').setAttribute('aria-label',t('收起'))
    }
    get('.preview').onclick=()=>preview(item)
    const merge=canMerge(item,site)
    get('.save').textContent=item.partial?t('片段'):hls?t('解析'):merge?t('合并'):t('下载')
    if(item.partial) get('.save').title=t('仅捕获到播放片段，无法当成完整视频保存')
    if(merge) get('.save').title=t('自动查找对应轨道并合并为有声 MP4')
    get('.save').onclick=async ()=>{
      if (item.partial) return toast(t('仅捕获到播放片段，请使用 YouTube 官方下载入口'))
      if (merge && selected && !$('#join').hidden && !$('#join').disabled) return $('#join').click()
      if (merge) return mergePage(item,tab.id,tab.title)
      if (hls) return open(item)
      try {
        await chrome.downloads.download({url:item.url,filename:filename(site && tab.title || item.name,item.format),conflictAction:'uniquify'})
        toast(t('已加入浏览器下载记录'))
      } catch(e) {toast(e.message)}
    }
    return el
  }))
}
$('#manual').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('studio.html')})
$('#local').onclick=()=>mergePage(null,tab.id,'')
$('#downloads').onclick=()=>chrome.tabs.create({url:'chrome://downloads/'})
for(const op of ['pause','clear']) $('#'+op).onclick=()=>chrome.runtime.sendMessage({op,id:tab.id})
document.querySelectorAll('[data-kind]').forEach(el=>el.onclick=()=>{
  $('nav .active').classList.remove('active')
  el.classList.add('active')
  kind=el.dataset.kind
  render()
})
$('#toggle').onclick=()=>{
  const box=$('#search')
  box.hidden=!box.hidden
  box.value=''
  if(!box.hidden) box.focus()
  render()
}
$('#search').oninput=render
chrome.storage.session.onChanged.addListener(changes=>{
  if(changes[key]) {
    state=changes[key].newValue || {items:[]}
    if(!state.items.length) verified.clear()
    render()
  }
})
state=(await chrome.storage.session.get(key))[key] || state
window.addEventListener('streamsnap-language',()=>{

  if(!/^https?:/.test(tab.url||'')) $('#host').textContent=t('当前标签页')
  render()
})
render()
