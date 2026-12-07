import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';

// Only the isolated benchmark process loads this probe. It timestamps the call
// just before real physics executes, after the room state was read from SQLite.
let active;
let installed = false;
const marker = 'tickCourse(current, !row.guest, now, now - start);';
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.endsWith('/dist/shared-work/coop.service.js')) return loaded;
    const source = String(loaded.source);
    if (source.split(marker).length !== 2) throw Error('Cannot identify the course tick in this build');
    installed = true;
    return {...loaded, source: source.replace(marker,'globalThis.__recordCourseTick(row.id); ' + marker)};
  }
});
globalThis.__recordCourseTick = (id) => {
  if (!active) return;
  let series = active.ticks[id];
  if (!series) series = active.ticks[id] = [];
  series.push(performance.now());
};
process.on('message', msg => {
  if (msg === 'start') {
    if (!installed || active) throw Error('Probe was not ready');
    active = {start:performance.now(), cpu:process.cpuUsage(), mem:process.memoryUsage.rss(), ticks:{}};
    process.send({kind:'started'});
  }
  if (msg === 'stop') {
    const finish=performance.now(), cpu=process.cpuUsage(active.cpu);
    const data={kind:'samples',start:active.start,end:finish,ticks:active.ticks,cpuMs:(cpu.user+cpu.system)/1000,rssStart:active.mem,rssEnd:process.memoryUsage.rss()};
    active=undefined;
    process.send(data);
  }
});

