const fs = require('node:fs');
const path = require('node:path');
const { spawn,execFileSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const root = path.resolve(__dirname,'../..');
const core = 'http://127.0.0.1:55558/health';
const stt = 'http://127.0.0.1:9881/health';
async function status(url) {
  try {const r=await fetch(url,{signal:AbortSignal.timeout(1800)});return r.ok?await r.json():null;}
  catch{return null;}
}
async function ready(url,count) {
  for(let i=0;i<count;i++){const data=await status(url);if(data)return data;await wait(700);}
  throw Error('Service did not become ready: '+url);
}
const ps = code => execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; "+code],{encoding:'utf8',windowsHide:true,timeout:25000}).trim();
function start(exe,args,cwd,env=process.env) {
  const p=spawn(exe,args,{cwd,env,detached:true,windowsHide:true,stdio:'ignore'});p.unref();
}
async function main(){
  const entry=path.join(__dirname,'dist/main.js');
  fs.accessSync(entry); fs.accessSync(path.join(__dirname,'dist/assistant/assistant-tools.js'));
  const before=await status(core);
  const currentHtml=fs.readFileSync(path.join(root,'apps/web/dist/index.html'),'utf8').trim();
  if(before){
    const ui=await fetch('http://127.0.0.1:55558/',{signal:AbortSignal.timeout(3000)});
    if(!before.ok || !Number.isInteger(before.clients) || (await ui.text()).trim()!==currentHtml)
      throw Error('Port 55558 does not match this MyAgent installation; left it running.');
  }
  if(process.argv.includes('--check')){console.log('Build and live server identity checked.');return;}
  if(before){
    const proc=JSON.parse(ps("$l=Get-NetTCPConnection -State Listen -LocalPort 55558 | Select-Object -First 1; $p=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$l.OwningProcess); @{id=$p.ProcessId;exe=$p.Name;cmd=$p.CommandLine;host=$l.LocalAddress} | ConvertTo-Json -Compress"));
    if(!Number.isSafeInteger(proc.id) || proc.exe.toLowerCase()!=='node.exe' || !/(?:^|[\s"\\/])dist[\\/]main(?:\.js)?(?:[\s"]|$)/i.test(proc.cmd))
      throw Error('Unrecognized main process; left it running.');
    if(/--role\s+gateway/i.test(proc.cmd))throw Error('Listener is a gateway; left it running.');
    // Keep the original path and flags. Start-Process receives an argument string, never shell code.
    const args=proc.cmd.trim().replace(/^(?:"[^"]+"|\S+)\s+/,'');
    const quote=s=>"'"+s.replaceAll("'","''")+"'";
    ps("$l=Get-NetTCPConnection -State Listen -LocalPort 55558 | Select-Object -First 1; if($l.OwningProcess -ne "+proc.id+"){throw 'Listener changed'}; Stop-Process -Id "+proc.id+" -ErrorAction Stop; Wait-Process -Id "+proc.id+" -Timeout 12 -ErrorAction SilentlyContinue; $env:HOST="+quote(proc.host)+"; Start-Process -FilePath "+quote(process.execPath)+" -ArgumentList "+quote(args)+" -WorkingDirectory "+quote(__dirname)+" -WindowStyle Hidden");
  } else start(process.execPath,[entry],__dirname);
  const online=await ready(core,100);
  console.log('MyAgent is ready on 55558. Connected clients: '+online.clients);
  if(!await status(stt)){
    const py='C:\\Dev\\CosyVoice\\.venv\\Scripts\\python.exe';
    fs.accessSync(py);start(py,[path.join(root,'scripts/voice/stt_server.py')],root);
    await ready(stt,180);
  }
  console.log('Local speech recognition is ready on 9881.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

