import {t} from './i18n.js'
import {httpURL} from './media.js'

export function loginOrigin(url) {
  const u=new URL(httpURL(url))
  if (u.protocol!=='https:' && !['localhost','127.0.0.1','[::1]'].includes(u.hostname))
    throw Error(t('登录态只用于 HTTPS 或本机测试地址'))
  return u.origin
}

export function options(url, origin, init={}) {
  const target=new URL(httpURL(url))
  const allowed=!!origin && origin===target.origin && loginOrigin(target.href)===origin
  return {...init,credentials:allowed?'include':'omit',redirect:allowed?'manual':'follow',
    referrerPolicy:'no-referrer',cache:'no-store'}
}

export function checkResponse(res) {
  if (res.type==='opaqueredirect' || (res.status>=300 && res.status<400))
    throw Error(t('已停止带登录态的重定向。请回原页面确认登录，重新选择最终媒体地址。'))
  if (res.status===401) throw Error(t('HTTP 401 · 需要登录。请先在原站登录，再确认登录态选项和账号权限。'))
  if (res.status===403) throw Error(t('HTTP 403 · 站点拒绝访问或链接已失效。请回原页确认权限，使用平台允许的下载方式。'))
  if (!res.ok) throw Error('HTTP '+res.status+t('，请检查地址有效期和网站访问限制'))
}

export function protection(text) {
  const tags=text.split(/\r?\n/).map(v=>v.trim()).filter(line=>/^#EXT-X-(SESSION-)?KEY:/.test(line) && !/[:,]METHOD=NONE(?:,|$)/.test(line))
  if(!tags.length) return null
  const formats=tags.map(line=>line.match(/[:,]KEYFORMAT="([^"]+)"/i)?.[1] || 'identity')
  const labels=new Set()
  for(const field of formats) {
    if (/edef8ba9|widevine/i.test(field)) labels.add('Widevine')
    else if (/9a04f079|playready/i.test(field)) labels.add('PlayReady')
    else if (/streamingkeydelivery|fairplay/i.test(field)) labels.add('FairPlay')
    else if (field!=='identity') labels.add('DRM')
  }
  if(labels.size) return {label:[...labels].join(' / '),playable:false}
  const methods=[...new Set(tags.map(line=>line.match(/[:,]METHOD=([\w-]+)/)?.[1] || t('未知加密')))]
  return {label:methods.join(' / '),playable:methods.every(m=>['AES-128','SAMPLE-AES'].includes(m))}
}

export function inspect(body) {
  if(body.trimStart().startsWith('#EXTM3U')) return protection(body)
  if(!/^(?:\s*<\?xml[^>]*>)?\s*<MPD\b/i.test(body) || /<!DOCTYPE/i.test(body)) return null
  const doc=new DOMParser().parseFromString(body,'application/xml')
  if(doc.documentElement.localName!=='MPD') throw Error(t('DASH 清单格式有误'))
  const labels=new Set()
  for(const node of doc.getElementsByTagNameNS('*','ContentProtection')) {
    const scheme=node.getAttribute('schemeIdUri') || ''
    if(/edef8ba9/i.test(scheme)) labels.add('Widevine')
    else if(/9a04f079/i.test(scheme)) labels.add('PlayReady')
    else labels.add(t('内容保护'))
  }
  return {label:'DASH · '+([...labels].join(' / ') || t('分轨清单')),playable:false,dash:true}
}
