import {english} from './en.js'

export function resolveLanguage(preference,uiLanguage) {
  if(preference==='en' || preference==='zh-CN') return preference
  return /^zh(?:[-_]|$)/i.test(uiLanguage)?'zh-CN':'en'
}

let language='zh-CN'
const translated=new Set(Object.values(english))
export const knownMessage=message=>Object.hasOwn(english,message) || translated.has(message)
export function t(source) {
  return language==='en' && Object.hasOwn(english,source)?english[source]:source
}

function apply(choice) {
  language=resolveLanguage(choice,chrome.i18n.getUILanguage())
  return language
}

export async function readLanguage() {
  const {language:choice='auto'}=await chrome.storage.local.get('language')
  apply(choice)
  return choice
}

// Bind only the original HTML, including the resource template. Never translate
// titles, links, quality labels or filenames supplied by a site or the user.
function staticLabels(root,bindings) {
  const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  for(let node=nodes.nextNode();node;node=nodes.nextNode()) {
    const raw=node.data,key=raw.trim()
    if(Object.hasOwn(english,key)) bindings.push(()=>{node.data=raw.replace(key,()=>t(key))})
  }
  for(const el of root.querySelectorAll('[title],[aria-label],[placeholder]')) {
    for(const name of ['title','aria-label','placeholder']) {
      const key=el.getAttribute(name)
      if(key && Object.hasOwn(english,key)) bindings.push(()=>el.setAttribute(name,t(key)))
    }
  }
  for(const template of root.querySelectorAll('template')) staticLabels(template.content,bindings)
}

// Update existing dynamic controls without reloading an active player or task.
function updateControls(previous) {
  const controls='button, button span, .pairState, #status, #note, #policy, #info, #siteHint, #screen.unavailable, #title, #toast, #protection, .pair option:first-child, .quality option:first-child, #format option'
  const pairs=Object.entries(english).map(([zh,en])=>previous==='en'?[en,zh]:[zh,en])
  const exact=new Map(pairs)
  const prefixes=pairs.filter(([from])=>from.endsWith(' · '))
  const suffixes=pairs.filter(([from])=>from.startsWith(' · '))
  function convert(value) {
    if(exact.has(value)) return exact.get(value)
    const prefix=prefixes.find(([from])=>value.startsWith(from))
    if(prefix) return prefix[1]+value.slice(prefix[0].length)
    const suffix=suffixes.find(([from])=>value.endsWith(from))
    return suffix?value.slice(0,-suffix[0].length)+suffix[1]:value
  }
  for(const el of document.querySelectorAll(controls)) {
    if(el.closest('#pageOptions') || el.closest('#list')) continue
    for(const node of el.childNodes) {
      if(node.nodeType===Node.TEXT_NODE && node.data.trim()) node.data=convert(node.data)
    }
    if(el.title) el.title=convert(el.title)
  }
}

export async function initLanguage() {
  if(document.body.classList.contains('studio')) {
    const media=matchMedia('(prefers-color-scheme: dark)')
    const theme=async()=>{
      const {ui}=await chrome.storage.local.get('ui')
      document.documentElement.dataset.theme=ui?.theme==='dark' || (ui?.theme!=='light' && media.matches)?'dark':'light'
    }
    media.onchange=theme
    chrome.storage.local.onChanged.addListener(changes=>{if(changes.ui) theme()})
    await theme()
  }
  const menu=document.querySelector('#language')
  const bindings=[]
  staticLabels(document,bindings)
  function render(choice,initial=false) {
    const previous=language
    document.documentElement.lang=apply(choice)
    if(menu) menu.value=['zh-CN','en'].includes(choice)?choice:'auto'
    if(!initial && previous===language) return
    if(!initial) updateControls(previous)
    for(const renderLabel of bindings) renderLabel()
    if(!initial) window.dispatchEvent(new Event('streamsnap-language'))
  }
  const {language:choice}=await chrome.storage.local.get('language')
  render(choice,true)
  chrome.storage.local.onChanged.addListener(changes=>{
    if(changes.language) render(changes.language.newValue)
  })
  if(menu) menu.onchange=async()=>{
    try {
      await chrome.storage.local.set({language:menu.value})
    } catch {
      const toast=document.querySelector('#toast')
      toast.textContent=t('切换语言失败，请重试')
      toast.hidden=false
      setTimeout(()=>toast.hidden=true,2500)
    }
  }
}
