{const le=lvEnd;lvEnd=(...a)=>window.FL&&FL.ok?le(...a):0}
/* МАКЕТ «Шахту затапливает» поверх настоящей игры */
const FL=window.FL={left:40,max:60,rate:0,on:false,lv:0,log:[],T:0,drop:0};
const css=document.createElement('style');css.textContent=`
#lvGoal .ring{width:134px!important;height:52px!important;bottom:6px!important;margin:0!important}
#mine>*{display:none!important}#mine{background:radial-gradient(70% 34% at 50% 6%,#ffcf5a55,transparent),linear-gradient(#6b4a16,#3a2509 45%,#140c03)!important}
body.th-stone .rig{background:linear-gradient(#d9a53c,#7a5012)!important;border-color:#ffd97a!important}
body.th-stone #board{background:#1a1106!important;position:relative}body.th-stone .cell:not(.blk):not(.prev){background:#33230c!important}
body.th-stone .lvp{border-color:#ffd97a77!important}body.th-stone .lvp small{color:#f3dfb0!important}
#wt{position:absolute;inset:0;overflow:hidden;border-radius:inherit;pointer-events:none;z-index:3}
#wt .w{position:absolute;left:0;top:0;width:200%;height:100%;will-change:transform}#wt svg{position:absolute;left:0;top:-14px;width:100%;height:calc(100% + 30px)}
#wt .bb{position:absolute;border-radius:50%;border:1.5px solid #dff6ff99;background:#dff6ff22}
.lvm.fl{min-width:74px}.lvm.fl b{font-variant-numeric:tabular-nums}.lvm.fl.hot b{color:#ff6b7c}
#pl5{position:absolute;z-index:40;font:700 25px Inter,sans-serif;color:#7fe3ff;text-shadow:0 0 12px #2ab4ff;right:calc(100% + 14px);top:50%;white-space:nowrap;pointer-events:none;opacity:0}
#hotf{position:fixed;inset:0;z-index:4;pointer-events:none;opacity:0;background:radial-gradient(75% 65% at 50% 50%,transparent 60%,#ff2d3f88)}
#cap{position:fixed;left:0;right:0;bottom:26px;z-index:999;text-align:center;pointer-events:none}#cap span{display:inline-block;background:#000c;color:#fff;font:600 15px Inter,sans-serif;padding:9px 16px;border-radius:14px;max-width:330px}
#fing{position:fixed;width:42px;height:42px;margin:-21px 0 0 -21px;border-radius:50%;background:#fff5;border:2px solid #fffc;z-index:998;pointer-events:none;display:none}
.ring{position:absolute;left:50%;bottom:6%;width:118%;transform:translateX(-50%)}`;document.head.appendChild(css);
FL.o={...sfx};FL.env=[];Object.keys(sfx).forEach(k=>{const f=sfx[k];sfx[k]=(...a)=>{FL.log.push([FL.T,k,a])}});
muted=true;
LEVELS[20]=['o',0,'........ ........ ........ g##.##g# ........ #.##g##. ##g####. #g##g##.',99,20,40];
const wave=(f,o,y)=>{let d='M0 '+(14+y);for(let i=0;i<16;i++)d+=`q25 ${i%2?9:-9} 50 0`;return `<svg viewBox="0 0 800 430" preserveAspectRatio="none"><path d="${d}V430H0z" fill="${f}" fill-opacity="${o}"/>${y?'':`<path d="${d}" fill="none" stroke="#e6faff" stroke-opacity=".9" stroke-width="3.5"/>`}</svg>`};
const RING='<svg class="ring" viewBox="0 0 120 46"><ellipse cx="60" cy="23" rx="50" ry="15" fill="none" stroke="#7a1020" stroke-width="17"/><ellipse cx="60" cy="22" rx="50" ry="15" fill="none" stroke="#fff" stroke-width="14"/><ellipse cx="60" cy="22" rx="50" ry="15" fill="none" stroke="#ff4d5e" stroke-width="14" stroke-dasharray="26 25"/></svg>';
FL.sync=dt=>{if(!LV)return;FL.T+=dt/1000;const L=LV;if(FL.on&&!L.over)FL.left=Math.max(0,FL.left-FL.rate*dt/1000);
 let w=document.getElementById('wt');if(!w){w=document.createElement('div');w.id='wt';w.innerHTML=`<div class="w" id="w1">${wave('#1c86d6',.24,5)}</div><div class="w" id="w2">${wave('#35b3ff',.24,0)}</div>`+[...Array(9)].map(()=>'<i class="bb"></i>').join('');boardEl.appendChild(w);
  const h=document.createElement('div');h.id='hotf';document.body.appendChild(h);const p=document.createElement('div');p.id='pl5';const q=document.querySelector('#lvTop .lvm');q.style.position='relative';q.appendChild(p)}
 const tgt=1-FL.left/FL.max,H=boardEl.clientHeight;if(FL.out)FL.lv+=(-.1-FL.lv)*Math.min(1,dt/420);else FL.lv+=(tgt-FL.lv)*Math.min(1,dt/260);
 const y=(1-FL.lv)*H,t=FL.T,W=boardEl.clientWidth/4;w1.style.transform=`translate(${-(t*26%W)}px,${y}px)`;w2.style.transform=`translate(${-W+(t*38%W)}px,${y}px)`;
 w.querySelectorAll('.bb').forEach((b,i)=>{const s=5+i%4*3,q=(t*(.22+i*.03)+i*.37)%1,yy=H-(H-y)*q;b.style.cssText=`width:${s}px;height:${s}px;left:${8+i*10.4+Math.sin(t*2+i)*1.2}%;top:${yy}px;opacity:${H-y>20&&q<.93?.75:0}`});
 const m=document.querySelector('#lvTop .lvm'),s=Math.ceil(FL.left);m.classList.add('fl');m.classList.toggle('hot',s<=10);m.querySelector('b').textContent='0:'+String(s).padStart(2,'0');m.querySelector('small').textContent='до потопа';
 document.getElementById('lvN').innerHTML='Уровень 44 <span style="color:#7fe3ff">· срочный</span>';hotf.style.opacity=FL.on&&!L.over&&s<=10?.45+.4*Math.sin(t*6):0;
 if(FL.on&&s<=10&&s!==FL._s&&!L.over){FL.log.push([FL.T,'tick2',[]]);if(s===10)lvSay('Ой! Вода уже близко!','oops')}FL._s=s;
 if(FL.pt){const q=(FL.T-FL.pt)/1.3;pl5.style.opacity=q>1?0:q<.12?q/.12:q>.7?(1-q)/.3:1;pl5.style.transform=`translateY(-50%) scale(${q<.12?.6+q*5:q<.24?1.2-(q-.12)*1.7:1})`}};
FL.add=n=>{FL.left=Math.min(FL.max,FL.left+n);FL.pt=FL.T;pl5.textContent='+'+n+' сек';FL.log.push([FL.T,'drain',[]])};
FL.goal=()=>{lvGo(21);LV.left=99;lgN.textContent='Уровень 44 · срочный';lgT.innerHTML='Шахту затапливает!';lgP.innerHTML='Собери всё золото, пока вода не дошла до верха.<br><b style="color:#7fe3ff">Каждая линия откачивает воду: +5 секунд</b>';document.querySelector('#lvGoal .lgh').innerHTML='Время: <b>0:40</b> · ходы не считаем<i id="lgM" hidden></i>';{const g=document.querySelector('#lvGoal .lgm');if(!g.querySelector('.ring'))g.innerHTML=`<div style="position:relative;display:inline-block">${g.innerHTML}${RING}</div>`};
 tray=[[[1],[1],[1]],[[1],[1]],[[1,1],[1,0]]].map((s,i)=>({shape:s,color:COLORS[[3,1,4][i]]}));drawTray()};
FL.tray2=()=>{tray=[[[1],[1]],[[1,1,1]],[[1,1],[1,1]]].map((s,i)=>({shape:s,color:COLORS[[2,0,3][i]]}));drawTray()};
FL.end=(win)=>{if(win){LV.stars=2;LV.gain=0}LV.over=true;FL.ok=1;lvEnd(win);FL.ok=0;leN.textContent='Уровень 44 · срочный';
 leT.textContent=win?'Успели!':'Шахту затопило';leH.textContent=win?'В запасе осталось 0:'+String(Math.ceil(FL.left)).padStart(2,'0')+'\nДля трёх звёзд нужно 0:20':'Попробуй ещё раз. Подсказка: линия даёт +5 секунд';
 if(!win){leM.innerHTML='<div style="position:relative;display:inline-block">'+moleSvg('oops',180)+RING+'</div>'}};
FL.xy=(slot,r,c)=>{const s=slots[slot].getBoundingClientRect(),b=[...boardEl.querySelectorAll('.cell')][r*8+c].getBoundingClientRect();return{sx:s.left+s.width/2,sy:s.top+s.height/2,bx:b.left,by:b.top}};
FL.fl=()=>{const f=drag;return f?{x:f.left,y:f.top,w:f.w,h:f.h}:null};
FL.st=()=>({left:FL.left,got:LV&&LV.got.g,over:LV&&LV.over});
FL.wav=async D=>{const off=new OfflineAudioContext(1,44100*D|0,44100);muted=false;for(const[T,k,a]of FL.log){ac={currentTime:T,state:'running',sampleRate:44100,destination:off.destination,createOscillator:()=>off.createOscillator(),createGain:()=>off.createGain(),createBiquadFilter:()=>off.createBiquadFilter(),createBufferSource:()=>off.createBufferSource(),createBuffer:(...q)=>off.createBuffer(...q)};
  if(k==='tick2'){tone(988,0,.07,'square',.05);tone(740,.11,.07,'square',.04)}else if(k==='drain'){nz(0,.75,.32,500,2600);for(let i=0;i<6;i++)tone(320+i*95,.04+i*.07,.09,'sine',.09,520+i*120)}else if(k==='flood'){nz(0,.8,.5,900,120);nz(.5,.8,.4,700,90)}else if(k==='drip'){tone(900+a[0]*300,0,.1,'sine',.05,1700)}else FL.o[k](...a)}
 /* фон: журчание воды, громче к потопу */const n=off.createBufferSource(),b=off.createBuffer(1,44100*3,44100),d=b.getChannelData(0);let q=9,z=0;for(let i=0;i<d.length;i++){q=(q*16807)%2147483647;z=z*.97+(q/1073741823-1)*.03;d[i]=z*4}n.buffer=b;n.loop=true;const g=off.createGain();g.gain.setValueAtTime(.0001,0);FL.env.forEach(([t,v])=>g.gain.linearRampToValueAtTime(v,t));n.connect(g).connect(off.destination);n.start();
 const r=(await off.startRendering()).getChannelData(0);let m=0;for(const x of r)m=Math.max(m,Math.abs(x));const u=new Int16Array(r.length);for(let i=0;i<r.length;i++)u[i]=r[i]/m*.92*32767;const by=new Uint8Array(u.buffer);let o='';for(let i=0;i<by.length;i+=8192)o+=String.fromCharCode(...by.subarray(i,i+8192));return btoa(o)};

FL.ev=(c,a)=>eval('('+c+')')(a);
