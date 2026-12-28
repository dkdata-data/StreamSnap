import {t} from './i18n.js'
const types = {
  'video/mp4':'mp4', 'video/webm':'webm', 'video/quicktime':'mov', 'video/x-matroska':'mkv',
  'video/x-flv':'flv', 'video/x-msvideo':'avi', 'video/ogg':'ogv', 'video/mpeg':'mpg',
  'audio/mpeg':'mp3', 'audio/mp3':'mp3', 'audio/mp4':'m4a', 'audio/x-m4a':'m4a',
  'audio/aac':'aac', 'audio/ogg':'ogg', 'audio/webm':'weba', 'audio/opus':'opus',
  'audio/wav':'wav', 'audio/x-wav':'wav', 'audio/flac':'flac','audio/x-flac':'flac'
}
const audio = new Set(['mp3','aac','m4a','flac','wav','ogg','opus','weba','oga','wma'])
const video = new Set(['mp4','m4v','mov','webm','avi','mkv','flv','wmv','ogv','mpg','mpeg'])
export function httpURL(raw, base) {
  const url = new URL(raw, base)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error(t('仅支持普通 HTTP 或 HTTPS 媒体地址'))
  url.hash = ''
  return url.href
}
export function filename(input, ext) {
  const clean = input.replace(/[\u0000-\u001f<>:"/\\|?*\u202a-\u202e]/g,'_')
    .replace(/\.[a-z\d]{2,5}$/i, m => audio.has(m.slice(1).toLowerCase()) || video.has(m.slice(1).toLowerCase()) || /^\.(m3u8?|m4s|ts)$/i.test(m) ? '' : m)
    .replace(/^[.\s]+/,'').slice(0,105).replace(/[.\s]+$/,'') || t('流闪')
  return (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? '_' : '') + clean + '.' + ext
}
export function platform(address) {
  if(!address) return ''
  try {
    const host=new URL(address).hostname
    if (/(^|\.)bilibili\.com$/i.test(host)) return '哔哩哔哩'
    if (/(^|\.)douyin\.com$/i.test(host)) return '抖音'
    if (/(^|\.)youtube\.com$|^youtu\.be$/i.test(host)) return 'YouTube'
  } catch {}
  return ''
}
export function detect({url, responseHeaders=[], statusCode, method, initiator, type}) {
  if (method !== 'GET' || ![200,206,304].includes(statusCode) || url.length > 8192) return
  const headers = Object.fromEntries(responseHeaders.map(h=>[h.name.toLowerCase(),h.value || '']))
  const mime = (headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (/^(text\/html|application\/json|image\/)/.test(mime)) return
  const u = new URL(url)
  let name = u.pathname.split('/').pop() || u.hostname
  try { name = decodeURIComponent(name) } catch {}
  const suffix = name.toLowerCase().split('.').pop()
  const site=platform(initiator)
  let format, kind, track=false
  if (suffix==='mpd' || mime==='application/dash+xml') {
    format='mpd'
    kind='hls'
  } else if (suffix==='m4s' && (site==='哔哩哔哩' || /(^|\.)bilivideo\.(com|cn)$/.test(u.hostname)) && (statusCode===206 || headers['accept-ranges']==='bytes' || statusCode===200)) {
    kind=mime.startsWith('audio/')?'audio':'video'
    format='m4s'
    track=true
  } else if (site==='抖音' && type==='media' && mime==='application/octet-stream' && !name.includes('.')) {
    format='mp4'
    kind='video'
  } else if (/^m3u8?$/.test(suffix) || /mpegurl/.test(mime) || /\.m3u8(?:[?&]|$)/i.test(u.search)) {
    format = 'm3u8'
    kind = 'hls'
  } else {
    if (/^(ts|m2ts|m4s|m4f|cmfv|cmfa|mpd|vtt)$/.test(suffix) || mime === 'video/mp2t'
        || /^(?:init|frag(?:ment)?|chunk|seg(?:ment)?)[_.-]?\d*\.(mp4|aac|m4a)$/i.test(name)) return
    format = audio.has(suffix) || video.has(suffix) ? suffix : types[mime]
    if (typeof format !== 'string') return
    kind = audio.has(format) || mime.startsWith('audio/') ? 'audio' : 'video'
    if (kind === 'audio' && format === 'mp4') format = 'm4a'
  }
  const size = Number(headers['content-range']?.split('/')[1] || (statusCode !== 206 && headers['content-length'])) || 0
  const youtube=site==='YouTube' || /(^|\.)googlevideo\.com$/i.test(u.hostname)
  const partial=youtube && (u.searchParams.has('range') || u.searchParams.has('sq'))
  return {url, name:name.slice(0,180), kind, format, size, host:u.hostname,track,bili:site==='哔哩哔哩' || /(^|\.)bilivideo\.(com|cn)$/.test(u.hostname),partial}
}
export function canMerge(item,site) {
  return item.track || ((site==='哔哩哔哩' || item.bili) && item.kind==='video' && ['mp4','m4v'].includes(item.format))
}
export function workId(item) {
  const path=item.url ? new URL(item.url).pathname : item.name
  // DASH representations for the same work often share a numeric file prefix.
  return path?.match(/(?:^|\/)(\d{5,}-\d+)-\d+(?:-[\w-]+)?\.(?:m4s|mp4|m4a)$/i)?.[1] || ''
}
// Captures are ordered newest first. A reload changes the document and
// signed URL, but we must never substitute a different work or rendition.
export function matchingCapture(original,items) {
  const id=workId(original)
  return items.find(t=>!t.partial && t.frameId===original.frameId && t.format===original.format &&
    (t.url===original.url || (original.bili && t.bili && id && workId(t)===id &&
      original.name===t.name && (!original.size || !t.size || original.size===t.size))))
}
export async function mergePage(item,sourceId,title,audioItem=null,inline=null) {
  if(item) {
    window.dispatchEvent(new CustomEvent('streamsnap-merge',{detail:{item,sourceId,title,audioItem,inline}}))
    return
  }
  const id=crypto.randomUUID()
  const key='merge:'+id
  await chrome.storage.session.set({[key]:{item,sourceId,title,audioItem,inline}})
  try {
    await chrome.tabs.create({url:chrome.runtime.getURL('merge.html#'+id)})
  } catch(error) {
    await chrome.storage.session.remove(key)
    throw error
  }
}
export function bytes(n) {
  const i = Math.min(3, Math.floor(Math.log(Math.max(n,1))/Math.log(1024)))
  return (n/1024**i).toFixed(i ? 1 : 0) + ' ' + ['B','KB','MB','GB'][i]
}
