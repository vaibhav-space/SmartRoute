export function render(data) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SmartRoute · Policy replay</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f5;color:#122f32;font:15px/1.5 system-ui,sans-serif}main,header>div{max-width:1140px;margin:auto;padding:28px}header{background:#102e32;color:#f7fffb}header>div,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}b{font-weight:650}header b{font-size:21px}small,label{font:600 12px/1.5 ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase}header small{color:#9df2ce}h1{font-size:clamp(30px,4vw,50px);margin:8px 0;letter-spacing:-.05em;line-height:1.1}p{margin:10px 0 20px;color:#496064}section,article{background:white;border:1px solid #d9e4df;border-radius:14px;padding:20px;margin:12px 0}article{margin:0;padding:16px}h2{font-size:20px;letter-spacing:-.03em;margin:0}button,select{font:inherit;border:1px solid #cad8d3;background:white;color:inherit;padding:8px 12px;border-radius:8px;cursor:pointer}button[aria-pressed=true]{background:#123c3d;color:white}button:hover{border-color:#168367}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,225px),1fr));gap:12px}strong{display:block;font-size:28px;letter-spacing:-.05em}progress{width:100%;height:10px;accent-color:#008b6d;margin:9px 0}pre{background:#f1f5f4;white-space:pre-wrap;word-break:break-word;padding:14px;border-radius:8px;font:14px/1.55 ui-monospace,monospace}.fail{color:#b53d21}.pass{color:#007556}#nav{display:flex;gap:6px;overflow:auto;padding:12px 0}#nav button{min-width:80px;font-size:13px}#why{border-left:3px solid #0a9678;padding-left:12px}footer{font-size:13px;color:#556c6b;padding:12px 0}select{max-width:100%}@media(max-width:640px){main,header>div{padding:16px}section{padding:14px}}
</style>
<header><div><b>↗ SmartRoute</b><small id="badge"></small></div></header>
<main><small>01 / Benchmark</small><h1>What does a correct answer cost?</h1><p id="coverage"></p><div class="row" style="margin-bottom:12px"><label for="floor">Adaptive quality floor</label><select id="floor"></select></div><div id="cards" class="grid"></div>
<section><div class="row"><h2>Inspect a decision</h2><select id="filter" aria-label="Filter cases"><option>All cases</option><option>Models disagree on correctness</option><option>Adaptive errors</option></select></div><div id="nav"></div>
<div id="detail"><small id="meta"></small><h3 id="prompt"></h3><label>Expected JSON</label><pre id="expected"></pre><div id="answers" class="grid"></div><p id="why"></p></div></section>
<footer id="note"></footer></main>
<script>
const d=${JSON.stringify(data).replaceAll("<", "\\u003c")};
const el=id=>document.getElementById(id), put=(id,msg)=>el(id).textContent=msg;
function add(parent,tag,msg,cls){const n=document.createElement(tag);n.textContent=msg;n.className=cls||'';parent.append(n);return n}
put('badge',d.source==='gemini'?'Recorded Gemini responses':'Simulation · synthetic outcomes')
put('coverage',d.paired+' / '+d.available+' paired tasks · '+d.training+' training · '+d.traces.length+' held out · '+d.models.length+' models · one attempt per task')
function draw(){put('cards','');for(const s of d.stats){
const card=add(el('cards'),'article','')
add(card,'small',s.policy);add(card,'strong',s.passed+' / '+s.total+' correct')
const bar=add(card,'progress','');bar.max=s.total;bar.value=s.passed;bar.setAttribute('aria-label',s.policy+' accuracy')
add(card,'b',s.costPerPass===null?'No passes':'$'+s.costPerPass.toFixed(7)+' / pass')
add(card,'div',s.p95+' ms p95 · '+s.wins+'W / '+s.losses+'L')
}
}
function show(t){
for(const b of el('nav').children)b.setAttribute('aria-pressed',b.textContent===t.id)
put('meta',t.id+' / '+t.kind+' / '+t.tier);put('prompt',t.prompt);put('expected',JSON.stringify(t.expected,null,2));put('answers','')
for(const [m,r] of Object.entries(t.answers)){
const a=add(el('answers'),'article','');add(a,'small',r.pass?'✓ Correct':'× Mismatch',r.pass?'pass':'fail');add(a,'h4',m)
let answer=r.answer;try{answer=JSON.stringify(JSON.parse(answer),null,2)}catch{}
add(a,'pre',answer);add(a,'div',r.ms+' ms · $'+r.usd.toFixed(7));add(a,'b',Object.keys(t.choices).filter(k=>t.choices[k]===m).join(' · '))
}
put('why','Adaptive chose '+t.adaptive.model+'. '+t.adaptive.reason+'. Training estimates at a '+Math.round(100*d.floor)+'% floor — '+(t.adaptive.scores.map(s=>s.model+' '+Math.round(100*s.quality)+'%').join(', ')||'insufficient data')+'.')
}
function refresh(){
const i=el('filter').selectedIndex
const cases=d.traces.filter(t=>!i||(i===1?new Set(Object.values(t.answers).map(x=>x.pass)).size>1:!t.answers[t.choices.Adaptive].pass))
put('nav',cases.length?'':'No matching cases.');el('detail').hidden=!cases.length
for(const t of cases)add(el('nav'),'button',t.id).onclick=()=>show(t)
if(cases.length)show(cases[0])
}
const variants=[{floor:d.floor,stats:d.stats,decisions:d.traces.map(t=>t.adaptive)},...(d.presets||[])]
for(const v of variants)add(el('floor'),'option',Math.round(v.floor*100)+'%'+(v===variants[0]?' · recorded policy':' · explore'))
el('floor').onchange=()=>{
const v=variants[el('floor').selectedIndex];d.floor=v.floor;d.stats=v.stats
d.traces.forEach((t,i)=>{t.adaptive={...t.adaptive,...v.decisions[i]};t.choices.Adaptive=t.adaptive.model})
draw();refresh()
}
el('filter').onchange=refresh;draw();refresh()
const interesting=d.traces.find(t=>t.answers[t.choices.Premium].pass&&!t.answers[t.choices.Adaptive].pass)
if(interesting)show(interesting)
put('note','W / L compares paired correctness with Premium. Costs use list prices and recorded token counts. Simulated runs use generated tokens and timings. Tasks reuse five templates with different values. This is an exploratory sample. Input '+d.hash.slice(0,12)+'.')
</script></html>`;
}
