/**
 * A steady player who goes to another bar mid-bar without stopping: seconds to find them, usual / 27th of 30, and how many of 30 never were.
 *   npx vite-node --config vitest.config.ts experiments/performance-follower/jumps.ts
 */
import { PASSAGES } from '../../src/playalong/passages.ts';
import { piece } from './players.ts';
import { CANDIDATES } from './candidates.ts';
import { random } from './scenarios.ts';
for (const id of ['repeating-pattern','moving-hand','slow-thumb-busy-fingers','ukulele-picking']) { const p = piece(id, await PASSAGES.find(x=>x.id===id)!.load()), bps=p.timeline.bpm/60;
 for (const f of ['today','note-by-note']) { const res:string[]=[];
  for (const by of [1,-1,-2]) { const waits:number[]=[]; for (let seed=1;seed<=30;seed++){ const r=random(seed*31), at=8+Math.floor(r()*3)*4+r()*3.9, to=(Math.floor(at/4)+by)*4, tj=1+at/bps;
   const h=[]; for(const n of p.timeline.notes){ const t=1+n.beat/bps; if(t<tj&&r()>.1)h.push({time:t+(r()-.5)*.05,midi:n.midi}); const u=tj+(n.beat-to)/bps; if(n.beat>=to&&r()>.1)h.push({time:u+(r()-.5)*.05,midi:n.midi}); }
   h.sort((a,b)=>a.time-b.time); const fo=CANDIDATES[f]!({score:p.timeline,from:0,bpm:p.timeline.bpm}); let g=0,found=Infinity,ok=0; const end=tj+(32-to)/bps;
   for(let t=.05;t<Math.min(end,tj+20);t+=.05){const x=[];while(g<h.length&&h[g]!.time<t)x.push(h[g++]!);const e=fo.hear(t,x);if(t>tj){const good=Math.abs(e.places[0]!.beat-(to+(t-tj)*bps))<.6; ok=good?ok+1:0; if(ok===20&&found===Infinity)found=t-1-tj; if(!good&&found<Infinity&&ok===0){}}}
   waits.push(found);} waits.sort((a,b)=>a-b); res.push(`${by>0?'+':''}${by}: ${waits[15]!.toFixed(1)}/${waits[26]!.toFixed(1)} lost ${waits.filter(w=>w===Infinity).length}`);} console.log(id.padEnd(26),f.padEnd(14),res.join('   ')); } }
