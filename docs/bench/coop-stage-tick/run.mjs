import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const here=path.dirname(fileURLToPath(import.meta.url));
const root=process.env.MYAGENT_BENCH_ROOT || path.resolve(here,'../../..');
const entry=path.join(root,'apps/server/dist/main.js');
const levels=(process.argv[2] || '1,8,16,32,64,64,32,16,8,1').split(',').map(Number);
const duration=Number(process.argv[3] || 18), output=process.argv[4] || 'repeat.json';
assert(levels.every(n=>Number.isInteger(n)&&n>=1&&n<=128) && duration>=4);
const ws=fs.mkdtempSync(path.join(os.tmpdir(),'noi-sian-tick-'));
const profile=path.join(ws,'profile'), workspace=path.join(ws,'workspace');
fs.mkdirSync(path.join(profile,'.myagent'),{recursive:true});
fs.mkdirSync(path.join(workspace,'.myagent'),{recursive:true});
fs.writeFileSync(path.join(workspace,'.myagent/settings.json'),JSON.stringify({agents:[{id:'noi',name:'노이'},{id:'sian',name:'시안'}],mcpServers:{},proactive:{enabled:false}}));
const finder=net.createServer();
finder.listen(0,'127.0.0.1');await once(finder,'listening');
const port=finder.address().port;
await new Promise(ok=>finder.close(ok));
const env={...process.env,USERPROFILE:profile,REDIS_URL:'off',HOST:'127.0.0.1',STT_URL:'http://127.0.0.1:1',TTS_URL:'http://127.0.0.1:1'};
for(const k of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN','MYAGENT_TEAMMATE','MYAGENT_ROLE'])delete env[k];
const log=fs.openSync(path.join(ws,'server.log'),'w');
const server=fork(entry,['--workspace',workspace,'--node','tick-bench-core','--port',String(port)],{cwd:root,env,execArgv:['--import',pathToFileURL(path.join(here,'tick-probe.mjs')).href],stdio:['ignore',log,log,'ipc'],windowsHide:true});
fs.closeSync(log);
console.log('Benchmark started on isolated loopback port',port,'in',ws);
const addr='http://127.0.0.1:'+port;
const headers={'content-type':'application/json','x-myagent-work':'board'};
async function post(resource,body,cookie) {
 const r=await fetch(addr+'/api/workboard/'+resource,{method:'POST',headers:cookie?{...headers,cookie}:headers,body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error(resource+' HTTP '+r.status+' '+(await r.text()).slice(0,130));
 return {cookie:r.headers.get('set-cookie')?.split(';')[0],body:await r.json()};
}
async function register(name) {
 const r=await post('register',{name,password:randomUUID()});assert(r.cookie);return {name,cookie:r.cookie,seq:0};
}
const pairs=[];
async function setup(count) {
 for(let i=0;i<count;i+=3) {
  const made=await Promise.all(Array.from({length:Math.min(3,count-i)},async(_,j)=>{
   const id=randomUUID();
   const users=await Promise.all(['a','b'].map(s=>register('bench'+(i+j)+s)));
   const result=await post('games',{id,mode:'duo',peer:users[1].name},users[0].cookie);assert.equal(result.body.id,id);
   return {id,users};
  }));
  pairs.push(...made);
 }
}
function subscribe(user,id,role) {
 let pending='',res,closing=false,ready=false;const st={count:0,last:-1,errors:[],closed:false};
 let accept,fail;
 const opened=new Promise((ok,no)=>{accept=ok;fail=no});
 function fault(e){if(!closing){st.errors.push(String(e));if(!ready)fail(e);}}
 const req=http.get(addr+'/api/workboard/updates?gameDeltas=1',{headers:{cookie:user.cookie,accept:'text/event-stream'},agent:false},r=>{
  res=r;if(r.statusCode!==200){fault(Error('SSE HTTP '+r.statusCode));r.resume();return;}
  r.setEncoding('utf8');r.on('error',fault);r.on('end',()=>fault(Error('SSE ended')));
  r.on('data',part=>{
   pending+=part;let n;
   while((n=pending.indexOf('\n\n'))>=0){
    const ev=pending.slice(0,n);pending=pending.slice(n+2);
    if(!ev.startsWith('event: game'))continue;
    try {
     const initial=ev.startsWith('event: games\n');
     const value=JSON.parse(ev.slice(ev.indexOf('data: ')+6));
     const game=initial?value.find(g=>g.id===id):value;
     assert(game?.id===id && game.role===role && game.state.course==='nes-1-1');
     if(game.state.revision<st.last)throw Error('State order regressed');
     st.last=game.state.revision;
     if(initial){ready=true;accept();}else st.count++;
    }catch(e){fault(e);}
   }
  });
 });
 req.on('error',fault);
 return {st,opened,close(){closing=true;req.destroy();res?.destroy();}};
}
function msg(what,kind) {
 return new Promise((ok,no)=>{
  const timer=setTimeout(()=>{server.off('message',listen);no(Error('no probe '+kind));},15000);
  function listen(m){if(m.kind===kind){clearTimeout(timer);server.off('message',listen);ok(m);}}
  server.on('message',listen);server.send(what);
 });
}
function percentile(sorted,q){return sorted[Math.max(0,Math.ceil(sorted.length*q)-1)];}
function reduce(raw,ids) {
 const total=[],roomP99=[],rates=[];
 assert.deepEqual(Object.keys(raw.ticks).sort(),[...ids].sort());
 const short=[];
 for(const id of ids){
  const t=raw.ticks[id];assert(t.length>=5);
  const deltas=t.slice(1).map((v,i)=>v-t[i]);assert(deltas.every(d=>d>0));
  const edges=[t[0]-raw.start,raw.end-t.at(-1)];
  total.push(...deltas);deltas.sort((a,b)=>a-b);
  rates.push((t.length-1)*1000/(t.at(-1)-t[0]));
  roomP99.push(percentile(deltas,.99));short.push(Math.max(...edges));
 }
 total.sort((a,b)=>a-b);roomP99.sort((a,b)=>a-b);
 return {samples:total.length,p50:percentile(total,.5),p95:percentile(total,.95),p99:percentile(total,.99),max:total.at(-1),
  mean:total.reduce((a,b)=>a+b,0)/total.length,above60:total.filter(x=>x>60).length,above66:total.filter(x=>x>66).length,above120:total.filter(x=>x>120).length,
  worstRoomP99:roomP99.at(-1),slowestRoomHz:Math.min(...rates),maxEdgeMs:Math.max(...short),cpuCorePct:raw.cpuMs*100/(raw.end-raw.start),
  rssEndMiB:raw.rssEnd/1048576};
}
async function round(n) {
 const rooms=pairs.slice(0,n);
 const agents=rooms.flatMap(({id,users})=>users.map((u,k)=>({u,id,stream:subscribe(u,id,k?'sian':'noi'),turn:0})));
 let running=true;
 const err=[];
 try{
  await Promise.all(agents.map(a=>a.stream.opened));
  const promises=agents.map(async(a,j)=>{
   try{
    await sleep(Math.floor(200*j/agents.length));
    const epoch=performance.now();let cycle=0;
    while(running){
     const dir=(Math.floor(a.turn/6)%2)?-1:1;
     const r=await post('games/'+a.id+'/input',{seq:a.u.seq,controls:{dir,jump:a.turn%9===2,down:false}},a.u.cookie);
     assert.equal(r.body.seq,a.u.seq+1);a.u.seq=r.body.seq;a.turn++;cycle++;
     await sleep(Math.max(1,epoch+cycle*200-performance.now()));
    }
   }catch(e){err.push(String(e));}
  });
  await sleep(3500);
  const counts=agents.map(a=>[a.turn,a.stream.st.count]);
  await msg('start','started');
  await sleep(duration*1000);const raw=await msg('stop','samples');
  const inputs=agents.map((a,i)=>a.turn-counts[i][0]),updates=agents.map((a,i)=>a.stream.st.count-counts[i][1]);
  running=false;await Promise.all(promises);
  for(const a of agents)err.push(...a.stream.st.errors);
  assert(!err.length,JSON.stringify(err.slice(0,3)));assert(Math.min(...updates)>0 && Math.min(...inputs)>0,'unserved client');
  const sum=v=>v.reduce((a,b)=>a+b,0);
  const result={rooms:n,clients:n*2,seconds:(raw.end-raw.start)/1000,inputs:sum(inputs),minInputs:Math.min(...inputs),events:sum(updates),minEvents:Math.min(...updates),inputErrors:err.length,stats:reduce(raw,rooms.map(r=>r.id)),tickTimesMs:rooms.map(r=>raw.ticks[r.id].map(t=>Math.round((t-raw.start)*1000)/1000))};
  console.log(JSON.stringify({...result,tickTimesMs:undefined}));return result;
 }finally{
  running=false;for(const a of agents)a.stream.close();
  await sleep(1100);
 }
}
const result={host:{cpu:os.cpus()[0].model.trim(),logicalCPUs:os.cpus().length,ramGiB:os.totalmem()/2**30,os:os.release(),node:process.version},plan:{levels,durationSeconds:duration,warmupSeconds:3.5,inputMs:200,streamsPerRoom:2,tickMs:60},runs:[],build:{}};
for(const f of ['shared-work/coop.service.js','shared-work/world-one.js','shared-work/workboard.controller.js'])result.build[f]=createHash('sha256').update(fs.readFileSync(path.join(root,'apps/server/dist',f))).digest('hex');
try{
 for(let k=0;k<100;k++){
  if(server.exitCode!==null)throw Error('Server exited: '+fs.readFileSync(path.join(ws,'server.log'),'utf8').slice(-1200));
  try{if((await fetch(addr+'/health')).ok)break;}catch{}
  await sleep(150);
 }
 await setup(Math.max(...levels));console.log('Independent rooms and accounts ready');
 for(const n of levels){result.runs.push(await round(n));fs.writeFileSync(path.join(here,output),JSON.stringify(result));}
}finally{
 if(server.exitCode===null && server.signalCode===null){const done=once(server,'exit');server.kill();await done;}
}

