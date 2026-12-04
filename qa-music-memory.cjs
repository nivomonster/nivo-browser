'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mib = (bytes) => Math.round(bytes / 1048576);
async function run(api) {
  const file = path.join(api.data, 'nivo-check.txt');
  const log = (line) => fs.appendFileSync(file, line + '\n');
  const exe = path.join(path.dirname(process.execPath), 'MemoryProbe.exe');
  const read = (pids) => JSON.parse(execFileSync(exe, pids.map(String), { windowsHide: true, timeout: 1800, encoding: 'utf8' }));
  const capture = (stage) => {
    const ps = api.metrics();
    const overall = read(ps.map((item) => item.pid));
    if (overall.processes !== ps.length) throw new Error('Could not account for all Nivo processes');
    log(JSON.stringify({ stage, private: mib(overall.resident), working: mib(overall.working), commit: mib(overall.commit),
      processes: ps.map(({ pid, type, serviceName }) => { const stats = read([pid]); return { type, serviceName, private: mib(stats.resident), commit: mib(stats.commit) }; }) }));
    return mib(overall.resident);
  };
  try {
    await wait(1000);
    capture('start');
    api.navigate('https://music.youtube.com/watch?v=X-Xxqt6Xdio');
    let page;
    for (let attempt = 0; attempt < 60; attempt++) {
      page = api.live();
      if (page?.loaded) break;
      await wait(240);
    }
    if (!page?.loaded) throw new Error('Music page failed to load');
    const media = (play = false) => page.contents.executeJavaScript(`(() => {
      const videos = [...document.querySelectorAll('audio,video')];
      if (${play}) for (const item of videos) { item.volume=.025; item.play().catch(()=>{}); }
      return videos.map(item=>({time:item.currentTime, paused:item.paused, width:item.videoWidth, height:item.videoHeight,
        ready:item.readyState, duration:item.duration, dropped:item.getVideoPlaybackQuality?.().droppedVideoFrames, ahead:item.buffered.length ? Math.round(item.buffered.end(item.buffered.length-1) - item.currentTime) : 0}));
    })()`, play);
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await media(true)).some((item) => item.time > 0.5 && !item.paused)) break;
      if (attempt === 29) throw new Error('Playback failed');
      await wait(350);
    }
    let last = 0;
    let playbackTime = 0;
    const samples = [];
    for (const seconds of [0, 5, 12, 22, 33, 45, 60, 75]) {
      await wait((seconds - last) * 1000);
      const delta = seconds - last;
      last = seconds;
      const state = (await media()).find((item) => !item.paused && item.time > 0.5);
      const track = new URL(page.contents.getURL()).searchParams.get('v');
      log(JSON.stringify({ seconds, title: page.contents.getTitle(), track, media: state }));
      if (!state || track !== 'X-Xxqt6Xdio' || state.time - playbackTime < delta - 1.5) throw new Error('The same track did not continue playing');
      playbackTime = state.time;
      samples.push(capture('music+' + seconds));
    }
    log(`YouTube Music foreground private RAM over 75 seconds: ${Math.min(...samples)}–${Math.max(...samples)} MiB.`);
    api.addTab();
    await wait(3300);
    if (!(await media()).some((item) => !item.paused && item.time - playbackTime >= 2.3)) throw new Error('Playback stopped when switching tabs');
    capture('music-in-background');
    api.closeTabSet();
    log('The same track continued when switching tabs.');
    log('PASS');
  } catch (error) { log('FAIL: ' + error.message); }
  finally { api.quit(); }
}
module.exports = { run };
