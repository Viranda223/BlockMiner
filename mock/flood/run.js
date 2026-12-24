const {chromium}=require('playwright'),fs=require('fs');const inj=fs.readFileSync(__dirname+'/inj.js','utf8');
const page=fs.readFileSync('/home/user/BlockMiner/index.html','utf8').replace(/<script src="https:\/\/telegram[^>]*><\/script>/,'').replace("\n/* при открытии — продолжаем",()=>"\n{"+inj+"}\n/* при открытии — продолжаем");
const still=process.argv[2]==='s',DT=still?100:40;fs.mkdirSync(__dirname+'/fr',{recursive:true});
(async()=>{const b=await chromium.launch(),c=await b.newContext({locale:'ru-RU',viewport:{width:390,height:844},deviceScaleFactor:still?1:1.85}),p=await c.newPage();p.on('pageerror',e=>console.log('ERR',e.message));
await p.route('**/*',r=>r.request().url()==='https://localhost/'?r.fulfill({contentType:'text/html; charset=utf-8',body:page}):r.abort());
await p.addInitScript(()=>{let q=77;Math.random=()=>(q=(q*48271)%2147483647)/2147483647;localStorage.bm_pmask='skip';localStorage.bm_exp_in='2';localStorage.bm_music='0';document.addEventListener('DOMContentLoaded',()=>{const s=document.documentElement.style;s.setProperty('--tg-content-safe-area-inset-top','46px')})});
await p.clock.install();await p.goto('https://localhost/');await p.clock.runFor(1500);await p.clock.pauseAt(Date.now()+60000);
await p.evaluate(()=>{document.querySelectorAll('.modal.show').forEach(e=>e.classList.remove('show'));FL.goal();const x=document.createElement('div');x.id='cap';document.body.appendChild(x);const f=document.createElement('div');f.id='fing';document.body.appendChild(f)});
let n=0,T=0;const shots=(process.argv[3]||'').split(',').map(Number);
const cap=t=>p.evaluate(t=>{cap.innerHTML=t?'<span>'+t+'</span>':''},t);
const fr=async()=>{await p.clock.runFor(DT);await p.evaluate(dt=>{document.getAnimations().forEach(a=>{try{if(a._t===undefined){a._t=0;a.pause()}else if(a.playState==='running'){a._t=0;a.pause()}a._t+=dt;const e=a.effect.getComputedTiming().endTime;if(a._t>=e){a.finish()}else a.currentTime=a._t}catch(e){}});FL.sync(dt)},DT);T+=DT/1000;
 if(!still)await p.screenshot({path:`${__dirname}/fr/${String(n).padStart(4,'0')}.jpg`,type:'jpeg',quality:92,animations:'allow'});else if(shots.some(s=>Math.abs(s-T)<DT/2000+1e-6))await p.screenshot({path:`${__dirname}/s_${T.toFixed(1)}.png`,animations:'allow'});n++};
const go=async s=>{const e=T+s-1e-6;while(T<e)await fr()};const E=(f,a)=>p.evaluate(([c,a])=>FL.ev(c,a),[f.toString(),a]);
const move=async(slot,r,c)=>{const q=await E(a=>FL.xy(...a),[slot,r,c]);let x=q.sx,y=q.sy;const F=(x,y,on)=>E(([x,y,o])=>{fing.style.display=o?'block':'none';fing.style.left=x+'px';fing.style.top=y+'px'},[x,y,on]);await p.mouse.move(x,y);await F(x,y,1);await go(.2);await p.mouse.down();await go(.08);
 await p.mouse.move(x+2,y-4);let f=await E(()=>FL.fl());const dx=q.bx-f.x,dy=q.by-f.y,k=Math.round(.75*1000/DT);for(let i=1;i<=k;i++){const u=i/k,e=u*u*(3-2*u);await p.mouse.move(x+2+dx*e,y-4+dy*e);await F(x+dx*e,y+dy*e+16,1);await fr()}await go(.25);await p.mouse.up();await F(0,0,0)};
await cap('');await go(3.2);await E(()=>{lgGo.click();FL.on=true;FL.rate=1;FL.left=40});await cap('Вода поднимается. Чем выше, тем меньше времени');await go(2.4);
await cap('Две линии сразу — откачали воду');await move(0,5,7);await E(()=>FL.add(10));await go(1.8);
await move(1,4,1);await E(()=>FL.add(5));await cap('Ещё линия — ещё +5 секунд');await go(1.7);await E(()=>FL.tray2&&0);
await cap('⏩ Ускорено: если долго думать…');await E(()=>{FL.rate=9});await go(4.3);await E(()=>{FL.rate=1});await cap('Последние секунды: тревога, Пухляш волнуется');await go(.6);await E(()=>FL.tray2());await go(1.2);
await move(0,2,3);await E(()=>{FL.add(5);LV.over=true;FL.on=false});await cap('Всё золото собрано!');await go(.9);await E(()=>{FL.out=true;FL.log.push([FL.T,'drain',[]])});await go(1.3);await cap('');console.log(await E(()=>FL.st()));await E(()=>FL.end(true));await go(3);
// поражение
await E(()=>{lvEnd_=0;document.getElementById('lvEnd').classList.remove('show');lvStart_=0;FL.out=false;FL.goal();document.getElementById('lvGoal').classList.remove('show');FL.left=5;FL.lv=.9;FL.on=true;FL.rate=1.7});await cap('А если не успеть…');await go(2.9);await E(()=>{FL.log.push([FL.T,'flood',[]]);FL.left=0;FL.on=false;LV.over=true});await go(.9);await cap('');await E(()=>FL.end(false));await go(2.8);
console.log('кадров',n,'сек',T);if(!still){const w=await E(D=>{FL.env=[[.1,.01],[3,.05],[6,.09],[7,.05],[14,.05],[18,.3],[21,.25],[22.7,.04],[25,.02],[27.5,.3],[30,.5],[32,.1],[D,.01]];return FL.wav(D)},T);fs.writeFileSync(__dirname+'/s.raw',Buffer.from(w,'base64'))}await b.close()})()
