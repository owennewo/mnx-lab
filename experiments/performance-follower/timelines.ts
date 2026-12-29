/** Draws what the follower believed against where the player was: `node timelines.ts` writes one page to the cache. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { follow } from './judge.ts';
import { CACHE, interrupted, loadHeard, loadPiece, sloppy, straight, type Take } from './scenarios.ts';

const titles: Record<string, string> = { jansch: 'Jansch', 'little-drummer-boy': 'Little Drummer Boy', imagine: 'Imagine', 'with-or-without-you': 'With Or Without You', blackwaterside: 'Blackwaterside', wmggw: 'While My Guitar Gently Weeps' };
type Make = (piece: ReturnType<typeof loadPiece>, heard: ReturnType<typeof loadHeard>) => Take;
/** Without a start, the stretch around the take's second interruption; 18 s unless said. */
const charts: [string, string, string, Make, number?, number?][] = [
  ['Playing straight through', 'wmggw', 'jit-mpe', straight, 20],
  ['Stopping for 4 s, then carrying on', 'wmggw', 'jit-mpe', (p, h) => interrupted(p, h, null, 4, 7)],
  ['Stopping for 10 s, then carrying on', 'imagine', 'jit-mpe', (p, h) => interrupted(p, h, null, 10, 11)],
  ['Going back to the previous bar after a short pause', 'blackwaterside', 'jit-mpe', (p, h) => interrupted(p, h, 1, 1.5, 8)],
  ['Going back to the previous bar with no pause', 'wmggw', 'jit-mpe', (p, h) => interrupted(p, h, 1, 0, 14)],
  ['Going back three bars', 'imagine', 'jit-mpe', (p, h) => interrupted(p, h, 3, 1.5, 13)],
  ['A weaker player: 15% of notes missed, 10% wrong', 'jansch', 'jit-mpe', (p, h) => straight(p, sloppy(h, 0.15, 0.1, 15)), 8],
  ['Where it fails: JIT-MPE hears few of the notes in bars 31–44', 'little-drummer-boy', 'jit-mpe', straight, 66, 36],
  ['The same passage from MuScriptor’s notes', 'little-drummer-boy', 'muscriptor', straight, 66, 36],
];
const data = charts.map(([title, name, listener, make, start, span = 18]) => {
  const p = loadPiece(name), take = make(p, loadHeard(name, listener)), all = follow(p, take, p.marked, 0.4), bars = p.score.bars;
  const from = start ?? Math.max(0, take.events[1]!.from - 5), shown = all.filter(s => s.time >= from && s.time <= from + span);
  const truths = shown.flatMap(s => s.truth === null ? [] : [s.truth]), lo = Math.min(...truths), hi = Math.max(...truths);
  const first = Math.max(0, bars.findIndex(b => b > lo) - 2), last = Math.min(bars.length - 1, bars.findIndex(b => b >= hi) + 1);
  return { title, piece: titles[name], listener, from, span, bars: bars.slice(first, last + 1), firstBar: first + 1,
    samples: shown.map(s => ({ t: +s.time.toFixed(1), y: s.truth === null ? null : +s.truth.toFixed(2), on: s.playing, w: +s.width.toFixed(1), z: s.zone.map(z => [z.from, z.to, +z.weight.toFixed(2)]) })) };
});
const page = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Performance follower: zone and player</title><style>
:root{color-scheme:light;--surface:#fff;--ink:#191919;--soft:#666;--grid:#e6e6e6;--zone:#257de0;--player:#f47230}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#191919;--ink:#efefef;--soft:#9c9c9c;--grid:#333;--zone:#338ced;--player:#e76624}}
body{background:var(--surface);color:var(--ink);font:15px/1.45 system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 20px}h1{font-size:24px;margin:0 0 6px}h2{font-size:17px;margin:36px 0 0}p{margin:4px 0;color:var(--soft)}
.legend{display:flex;gap:22px;margin:14px 0;flex-wrap:wrap}.legend i{display:inline-block;width:20px;vertical-align:middle;margin-right:7px}.k1{height:12px;background:var(--zone);opacity:.55;border-radius:2px}.k2{height:2px;background:var(--player)}.k3{border-top:2px dotted var(--player)}
svg{display:block;width:100%;height:auto;overflow:visible}text{fill:var(--soft);font-size:12px}.grid{stroke:var(--grid)}.zone{fill:var(--zone)}.player{stroke:var(--player);stroke-width:2;fill:none;stroke-linejoin:round}.still{stroke-dasharray:2 4}.cross{stroke:var(--soft)}
#tip{position:fixed;pointer-events:none;background:var(--surface);border:1px solid var(--grid);border-radius:6px;padding:7px 10px;font-size:13px;white-space:pre-line;box-shadow:0 2px 10px #0003}
</style><h1>Where the follower thinks you are</h1><p>Time runs left to right and the score runs upwards, one gridline per bar. The follower hears each note 0.4 s late and draws where the player is now.</p>
<div class="legend"><span><i class="k1"></i>Confidence zone (darker is surer)</span><span><i class="k2"></i>Player, playing</span><span><i class="k3"></i>Player, stopped</span></div><main></main><div id="tip" hidden></div><script>
const data=${JSON.stringify(data)},NS='http://www.w3.org/2000/svg',tip=document.getElementById('tip');
for(const c of data){const s=document.createElement('section'),h=document.createElement('h2'),p=document.createElement('p');h.textContent=c.title;p.textContent=c.piece+', notes from '+(c.listener==='jit-mpe'?'JIT-MPE':'MuScriptor');
const W=1000,H=300,L=52,B=26,lo=c.bars[0],hi=c.bars[c.bars.length-1],X=t=>L+(t-c.from)/c.span*(W-L),Y=b=>8+(hi-b)/(hi-lo)*(H-B-8),svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('role','img');svg.setAttribute('aria-label',c.title);
const add=(n,a,t)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(t!=null)e.textContent=t;svg.append(e);return e};
const every=Math.ceil(c.bars.length/9);c.bars.forEach((b,i)=>{add('line',{class:'grid',x1:L,x2:W,y1:Y(b),y2:Y(b)});if(i<c.bars.length-1&&i%every===0)add('text',{x:L-8,y:Y(b)-3,'text-anchor':'end'},'Bar '+(c.firstBar+i))});
for(let t=0;t<c.span;t+=c.span/6)add('text',{x:X(c.from+t),y:H-6},t+' s');
const w=(W-L)/(c.span*10)+.2;for(const q of c.samples)for(const [a,b,m] of q.z){const x=Math.max(a,lo),y=Math.min(b,hi);if(y>x&&m>.02)add('rect',{class:'zone',x:X(q.t),width:w,y:Y(y),height:Y(x)-Y(y),opacity:Math.min(.8,.12+.68*m/Math.max(1,(b-a)/2))})}
let run=[],on=null;const flush=()=>{if(run.length>1)add('polyline',{class:'player'+(on?'':' still'),points:run.join(' ')});run=[]};let prev=null;for(const q of c.samples){if(q.y===null||q.on!==on||(prev!==null&&Math.abs(q.y-prev)>1.5))flush();on=q.on;prev=q.y;if(q.y!==null)run.push(X(q.t)+','+Y(q.y))}flush();
const cross=add('line',{class:'cross',y1:8,y2:H-B,x1:0,x2:0,visibility:'hidden'}),name=b=>{let i=0;while(i+2<c.bars.length&&c.bars[i+1]<=b)i++;return 'bar '+(c.firstBar+i)+' beat '+(b-c.bars[i]+1).toFixed(1)};
svg.addEventListener('pointermove',e=>{const r=svg.getBoundingClientRect(),t=c.from+((e.clientX-r.left)/r.width*W-L)/(W-L)*c.span,q=c.samples.reduce((a,b)=>Math.abs(b.t-t)<Math.abs(a.t-t)?b:a);cross.setAttribute('x1',X(q.t));cross.setAttribute('x2',X(q.t));cross.setAttribute('visibility','visible');tip.hidden=false;tip.style.left=Math.min(innerWidth-240,e.clientX+14)+'px';tip.style.top=e.clientY+14+'px';tip.textContent='Player: '+(q.y===null?'–':name(q.y)+(q.on?'':' (stopped)'))+'\\nZone: '+q.w+' beats wide'+(q.z.length>1?', in '+q.z.length+' places':'')});
svg.addEventListener('pointerleave',()=>{tip.hidden=true;cross.setAttribute('visibility','hidden')});s.append(h,p,svg);document.querySelector('main').append(s)}
</script></html>`;
const out = join(CACHE, 'timelines.html'); writeFileSync(out, page); console.log(out);
