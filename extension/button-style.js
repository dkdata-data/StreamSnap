// The live settings sample and page overlay share exactly the same rendering.
const StreamSnapButton=(()=>{
  const defaults={enabled:true,display:'hover',corner:'tr',size:32,transparency:62,blur:true,animate:true,theme:'system'}
  function style(host,button,config) {
    host.style.setProperty('width',config.size+'px','important')
    host.style.setProperty('height',config.size+'px','important')
    button.style.setProperty('--tint',1-config.transparency/100)
    button.style.setProperty('--frost',config.blur?'blur(16px) saturate(140%)':'none')
    button.classList.toggle('dynamic',config.animate)
    const note=button.nextElementSibling
    note.style.cssText=(config.corner.endsWith('l')?'left':'right')+':0;'+(config.corner.startsWith('t')?'top':'bottom')+':calc(100% + 6px)'
  }
  const template=`<style>
    button{all:unset;box-sizing:border-box;display:grid;place-items:center;width:100%;height:100%;cursor:pointer;
      border:1px solid #ffffff5e;border-radius:50%;background:rgb(33 32 45 / var(--tint));position:relative;
      backdrop-filter:var(--frost);-webkit-backdrop-filter:var(--frost);isolation:isolate;
      box-shadow:0 2px 7px #1a0d2d26,inset 0 1px #ffffff22;color:white;transition:transform .23s,background .25s}
    button::before{content:"";position:absolute;inset:-1px;border-radius:50%;z-index:-1;opacity:0;
      background:linear-gradient(140deg,#6511bc,#b3179b 52%,#fc2261);transition:opacity .25s}
    .dynamic:is(:hover,:focus-visible){transform:scale(1.05);background:transparent}
    .dynamic:is(:hover,:focus-visible)::before{opacity:.60}
    button:focus-visible{outline:2px solid white;outline-offset:2px}
    button.dynamic:active{transform:scale(.94)}
    button:disabled{cursor:wait}
    button.busy:after{content:"";position:absolute;inset:-3px;border-radius:50%;background:conic-gradient(#8621ef,#ff3273 var(--progress),#ffffff45 0);
      mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px))}
    button.ok{background:#057858}
    button.failed{background:#b1274c}
    button:is(.ok,.failed)::before{opacity:0}
    svg{width:62%;height:62%;filter:drop-shadow(0 1px 1px #1c113554)}
    span{display:none;position:absolute;padding:5px 9px;color:#fff;background:#210925ed;
      border-radius:8px;font:12px/1.5 "Microsoft YaHei UI",sans-serif;white-space:nowrap;pointer-events:none}
    button:is(:hover,:focus-visible,:disabled)+span:not(:empty){display:block}
    @media(prefers-reduced-motion:reduce){button,button::before{transition:none}}
  </style>
  <button type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-6-6 6 6 6-6M5 21h14"/></svg></button><span role="status"></span>`
  return {defaults,style,template}
})()
