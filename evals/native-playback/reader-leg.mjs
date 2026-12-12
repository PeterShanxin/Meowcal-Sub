import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(fn, message, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw Error(message);
}

export async function runLeg({player, playerPid, app, core, root, out, tag, reader, clip, practiceOnly, stage}) {
  await fs.mkdir(out);
  const port = await freePort();
  const trace = path.join(out, 'reads.jsonl');
  const configFile = path.join(out, 'config.json');
  const installed = JSON.parse(await fs.readFile(path.join(root, 'installed.json')));
  const runtime = stage ? {...installed.runtime, port:await freePort()} : installed.runtime;
  const config = {sourceLanguage:tag, targetLanguage:tag === 'en' ? 'zh-Hans' : 'en',
    captureIntervalMs:250, translation:{localEngine:{cpuOnly:true, model:'hy-mt1.5-1.8b-q4',
      engineCacheRoot:path.join(root, 'store'), managedRuntime:runtime}}};
  await fs.writeFile(configFile, JSON.stringify(config));
  await player.evaluate(async url => {
    const v = document.querySelector('video');
    v.src = url;
    await new Promise((ok, fail) => {v.onloadeddata = ok; v.onerror = () => fail(Error('Cannot decode clip'));});
  }, pathToFileURL(clip).href);

  const env = {...process.env, LOCALAPPDATA:path.join(root,'local'), APPDATA:path.join(root,'roaming'),
    TEMP:path.join(root,'temp'), TMP:path.join(root,'temp'), MEOWCAL_LOG_DIR:path.join(out,'logs'),
    WEBVIEW2_USER_DATA_FOLDER:path.join(root,stage ? 'webview-round2-'+stage.slot : 'webview'), MEOWCAL_EVAL_CONFIG:configFile,
    MEOWCAL_CORE_EXECUTABLE:core, MEOWCAL_EVAL_READER:reader, MEOWCAL_EVAL_TRACE:trace,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=' + port};
  const child = spawn(app, [], {env, stdio:'ignore', windowsHide:true});
  const exited = once(child,'exit');
  let connection, invoke;
  try {
    const endpoint = 'http://127.0.0.1:' + port;
    await until(async () => {
      if (child.exitCode !== null) throw Error('Application exited ' + child.exitCode);
      return fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false);
    }, 'WebView startup timeout');
    connection = await chromium.connectOverCDP(endpoint);
    const pageFor = async suffix => until(() => connection.contexts().flatMap(c => c.pages())
      .find(p => p.url().endsWith(suffix)), 'Missing application window ' + suffix);
    const main = await pageFor('/');
    const overlay = await pageFor('/overlay.html');
    invoke = (name, args = {}) => main.evaluate(([n,a]) => window.__TAURI__.core.invoke(n,a), [name,args]);
    await main.waitForFunction(() => !!window.__TAURI__?.core);
    const actual = await invoke('get_settings');
    if (actual.sourceLanguage !== tag || actual.targetLanguage !== config.targetLanguage)
      throw Error('Application did not load fixture settings');
    await main.evaluate(() => localStorage.setItem('meowcal.setupAcknowledged','true'));
    await invoke('close_engine_wizard',{modelDownloaded:true, selectedModel:null});
    await invoke('wizard_start_service');
    const monitor = await main.evaluate(() => window.__TAURI__.window.currentMonitor());
    await player.bringToFront();
    const helper = fileURLToPath(new URL('./locate_player.py',import.meta.url));
    const physical = JSON.parse(execFileSync('python',[helper,String(playerPid)],{encoding:'utf8',timeout:15000}));
    const scaleFactor = monitor.scaleFactor;
    const region = {x:Math.round((physical.x-monitor.position.x)/scaleFactor),
      y:Math.round((physical.y-monitor.position.y)/scaleFactor),
      width:Math.round(physical.width/scaleFactor), height:Math.round(physical.height/scaleFactor),scaleFactor};
    const events = [];
    await overlay.exposeFunction('recordReaderUpdate', p => events.push(p));
    await overlay.evaluate(async () => window.__TAURI__.event.listen('translation-update',
      ({payload}) => window.recordReaderUpdate(payload)));
    await invoke('set_capture_region',region);
    await main.evaluate(() => window.__TAURI__.window.getCurrentWindow().minimize());
    await player.bringToFront();
    if (stage) {
      stage.ready(child.pid);
      if (!await stage.start) return;
      await player.evaluate(async () => {
        const video = document.querySelector('video');
        if (video.currentTime === 0) return;
        await new Promise(resolve => {
          video.addEventListener('seeked', resolve, {once:true});
          video.currentTime = 0;
        });
      });
    }
    await invoke('start_translation');
    await until(async () => {
      const data = await fs.readFile(trace,'utf8').catch(() => '');
      const last = data.trim().split('\n').at(-1);
      return last?.endsWith('}') && JSON.parse(last).visible;
    }, 'The two fixture markers never appeared in the captured strip');
    const load = [];
    const loadBinding = await player.exposeFunction('translationLoad', () => {
      load.push(invoke('wizard_test_translation',{sourceText:'The pier is open.', sourceLanguage:'en',
        targetLanguage:'zh-Hans'}).then(r => ({ms:r.latencyMs}), () => ({failed:true})));
    });
    const timeline = await player.evaluate(async practice => {
      const v = document.querySelector('video');
      const frames = [];
      let handle;
      let nextLoad = 2;
      function frame(_, meta) {
        frames.push({media:meta.mediaTime, utc:performance.timeOrigin+meta.expectedDisplayTime});
        if (meta.mediaTime >= nextLoad) {
          nextLoad += 2;
          void window.translationLoad();
        }
        handle = v.requestVideoFrameCallback(frame);
      }
      handle = v.requestVideoFrameCallback(frame);
      await v.play();
      if (practice) {
        await new Promise(resolve => setTimeout(resolve,1200));
        v.pause();
      } else {
        await new Promise(resolve => {v.onended = resolve;});
      }
      v.cancelVideoFrameCallback(handle);
      return {frames,endUtc:Date.now(),duration:v.duration};
    }, practiceOnly);
    const translations = await Promise.all(load);
    await loadBinding.dispose();
    await delay(1500);
    await invoke('stop_translation');
    await fs.writeFile(path.join(out,'playback.json'),JSON.stringify({tag,reader,region,
      ...timeline, events,translations,practiceOnly}));
    if (stage) {
      stage.completed();
      await stage.release;
    }
  } finally {
    if (invoke) await Promise.race([invoke('quit_initial_setup').catch(()=>{}),delay(1200)]);
    if (connection) await connection.close().catch(()=>{});
    await Promise.race([exited,delay(1500)]);
    if (child.exitCode === null && child.signalCode === null)
      spawnSync('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true});
    await exited;
  }
}
