import {t} from './i18n.js'
const $=id=>document.getElementById(id)
export function pills() {
  const controls=[...document.querySelectorAll('.pill>button')]
  function close(button) {
    button.setAttribute('aria-expanded','false')
    const box=button.nextElementSibling
    box.inert=true
    button.parentNode.classList.remove('opened')
    clearTimeout(box.timer)
    box.timer=setTimeout(()=>{box.hidden=true},250)
  }
  function closeAll() {
    for(const button of controls) if(button.getAttribute('aria-expanded')==='true') close(button)
  }
  for(const button of controls) {
    button.onclick=()=>{
      const opening=button.getAttribute('aria-expanded')!=='true'
      closeAll()
      if(!opening) return
      const box=button.nextElementSibling
      clearTimeout(box.timer)
      box.hidden=box.inert=false
      button.setAttribute('aria-expanded','true')
      button.parentNode.classList.add('opened')
      button.dispatchEvent(new Event('expand'))
    }
    button.parentNode.addEventListener('focusout',()=>setTimeout(()=>{
      if(button.getAttribute('aria-expanded')==='true' && !button.parentNode.contains(document.activeElement) &&
        document.activeElement!==document.body) close(button)
    },0))
  }
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.pill')) closeAll()})
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape') {
      const button=controls.find(b=>b.getAttribute('aria-expanded')==='true')
      if(button){e.preventDefault();close(button);button.focus()}
    }
  })
  window.addEventListener('streamsnap-language',closeAll)
}

export async function settings() {
  const {defaults,template,style}=StreamSnapButton
  let ui={...defaults,...(await chrome.storage.local.get('ui')).ui}
  const media=matchMedia('(prefers-color-scheme: dark)')
  const fields=document.querySelectorAll('[data-ui]')
  const sample=$('sample').firstElementChild
  const shadow=sample.attachShadow({mode:'closed'})
  shadow.innerHTML=template
  const sampleButton=shadow.querySelector('button')
  function paint() {
    const dark=ui.theme==='dark' || ui.theme==='system' && media.matches
    document.documentElement.dataset.theme=dark?'dark':'light'
    for(const el of fields) {
      if(el.type==='checkbox') el.checked=ui[el.id]
      else el.value=ui[el.id]
    }
    sample.style.cssText='position:absolute;'+(ui.corner[0]==='t'?'top':'bottom')+':10px;'+(ui.corner[1]==='l'?'left':'right')+':10px'
    style(sample,sampleButton,ui)
    sampleButton.setAttribute('aria-label',t('下载视频'))
    document.querySelector('[for=size]').value=ui.size+'px'
    document.querySelector('[for=transparency]').value=ui.transparency+'%'
  }
  media.onchange=paint
  window.addEventListener('streamsnap-language',paint)
  function save(reset=false) {
    paint()
    chrome.storage.local.set(reset?{ui,language:'auto'}:{ui})
  }
  for(const el of fields) el.oninput=()=>{
    ui[el.id]=el.type==='checkbox'?el.checked:el.type==='range'?el.valueAsNumber:el.value
    save()
  }
  function page(open,custom=false) {
    if(open) document.querySelector('#screen video')?.pause()
    document.body.classList.toggle('configuring',open)
    $('preferences').hidden=!open
    $('general').hidden=custom
    $('appearance').hidden=!custom
    document.querySelectorAll('.prefTitle h1').forEach((h,i)=>h.hidden=i!==Number(custom))
    $('preferences').scrollTop=0
    $(open?'back':'settings').focus()
  }
  $('version').textContent='v'+chrome.runtime.getManifest().version
  $('settings').onclick=()=>page(true)
  $('back').onclick=()=>page(!$('appearance').hidden)
  $('custom').onclick=()=>page(true,true)
  $('resetStyle').onclick=()=>{
    for(const key of ['size','transparency','blur','animate']) ui[key]=defaults[key]
    save()
  }
  $('restore').onclick=()=>{$('confirmReset').returnValue='';$('confirmReset').showModal()}
  $('confirmReset').onclose=()=>{
    if($('confirmReset').returnValue==='reset'){ui={...defaults};save(true)}
  }
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !$('preferences').hidden && !document.querySelector('dialog[open]')){
      e.preventDefault()
      $('back').click()
    }
  })
  const repo='https://github.com/dkdata-data/StreamSnap'
  $('github').onclick=()=>chrome.tabs.create({url:repo})
  $('feedback').onclick=()=>chrome.tabs.create({url:repo+'/issues'})
  paint()
}

