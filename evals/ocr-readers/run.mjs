import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright';
import {runLeg} from '../native-playback/reader-leg.mjs';
import {stagedComparison} from './round2/staged.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const json = async file => JSON.parse(await fs.readFile(file,'utf8'));
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const {values} = parseArgs({options:{root:{type:'string'},app:{type:'string'},core:{type:'string'},
  output:{type:'string'}, tag:{type:'string'}, practice:{type:'boolean'}, reader:{type:'string'},
  resume:{type:'boolean'}, round2:{type:'boolean'}, guardStop:{type:'string'}, staged:{type:'boolean'},
  block:{type:'string'}}});
const root = path.resolve(values.root);
process.env.TMP = process.env.TEMP = path.join(root, 'temp');
const out = path.resolve(root, values.output);
const relative = path.relative(root,out);
if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
  throw Error('Output must be a new directory inside scratch');
const app = path.resolve(values.app), core = path.resolve(values.core);
const mediaDir = path.join(root,values.round2 ? 'round2-media' : 'media');
const manifest = path.join(mediaDir,values.block ? 'blocks.json' : 'media.json');
const media = await json(manifest);
const installed = await json(path.join(root,'installed.json'));
const gate = await json(path.join(here,'gate.json'));
const packPins = await json(path.join(here,'../../core/config/ocr-packs.v1.json'));
const packFor = new Map(packPins.flatMap(p => p.tags.map(t => [t, 'pack:'+p.id])));
const embedded = new Set(['pt','it','nl','cs','ms','fil','tr','pl','id','yue']);
const windows = new Map();
for (const t of installed.windows) {
  const l = new Intl.Locale(t).maximize();
  const tag = l.language === 'zh' ? 'zh-'+l.script : l.language;
  const readers = windows.get(tag) ?? [];
  readers.push('windows:'+t);
  windows.set(tag, readers);
}
const plan = [];
for (const fixture of media) {
  const tag = fixture.tag;
  if (values.tag && tag !== values.tag) continue;
  const installedReaders = windows.get(tag) ?? [];
  const baseline = tag === 'ko' ? installedReaders[0] : 'embedded';
  const candidates = values.reader ? [values.reader] :
    [packFor.get(tag) || (embedded.has(tag) ? 'embedded' : undefined), ...installedReaders].filter(Boolean);
  if (!candidates.length && tag === 'vi') candidates.push('embedded');
  for (const candidate of new Set(candidates)) {
    const video = values.block ? fixture.blocks[Number(values.block)-1] : fixture;
    plan.push({tag, candidate, baseline:baseline ?? null, clip:video.clip, sha256:video.sha256});
  }
}
if (!plan.length) throw Error('No runnable fixture for the selected language');
const identity = {commit:execFileSync('git',['rev-parse','HEAD'],{cwd:here,encoding:'utf8'}).trim(),
  architecture:process.arch, core:await digest(core), app:await digest(app), windows:installed.windows,
  media:await digest(manifest), practiceOnly:Boolean(values.practice),plan};
const header = path.join(out,'run.json');
if (values.resume) {
  if (JSON.stringify(await json(header)) !== JSON.stringify(identity))
    throw Error('Cannot resume after a build, fixture, plan or commit change');
} else {
  await fs.mkdir(out);
  await fs.writeFile(header,JSON.stringify(identity,null,2));
}
const browser = await chromium.launch({channel:'chromium',headless:false,
  args:['--kiosk','--window-position=0,0','--disable-gpu','--disable-background-timer-throttling',
    '--disable-renderer-backgrounding','--autoplay-policy=no-user-gesture-required']});
try {
  const session = await browser.newBrowserCDPSession();
  const {processInfo} = await session.send('SystemInfo.getProcessInfo');
  const playerPid = processInfo.find(p => p.type === 'browser').id;
  const player = await browser.newPage({viewport:null});
  await fs.copyFile(path.join(here,'../native-playback/reader-player.html'),path.join(mediaDir,'player.html'));
  await player.goto(pathToFileURL(path.join(mediaDir,'player.html')).href);
  for (const pair of plan) {
    const clip = path.join(mediaDir,pair.clip);
    if (await digest(clip) !== pair.sha256) throw Error('Fixture digest mismatch');
    const order = values.practice ? ['candidate'] : gate.order;
    if (values.staged) {
      if (!values.guardStop || values.resume || values.practice || plan.length !== 1)
        throw Error('Staged trials require the round 2 supervisor and a fresh comparison');
      await stagedComparison(pair, order, {player,playerPid,app,core,root,out,clip,practiceOnly:false}, values.guardStop);
      continue;
    }
    for (const [i,lane] of order.entries()) {
      if (values.guardStop && await fs.stat(values.guardStop).catch(() => null)) break;
      const reader = pair[lane];
      if (!reader) continue;
      const id = [pair.tag, pair.candidate.replace(':','-'),i,lane].join('_');
      const directory = path.join(out,id);
      if (values.resume && await fs.stat(directory).catch(() => null)) {
        if (await fs.stat(path.join(directory,'playback.json')).catch(() => null)) continue;
        await fs.rename(directory,directory+'.interrupted-'+Date.now());
      }
      console.log(id);
      await runLeg({player,playerPid,app,core,root,out:directory,tag:pair.tag,
        reader,clip,practiceOnly:identity.practiceOnly});
    }
  }
} finally {await browser.close();}
