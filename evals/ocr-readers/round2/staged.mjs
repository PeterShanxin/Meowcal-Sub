import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {runLeg} from '../../native-playback/reader-leg.mjs';

const exists = file => fs.stat(file).then(() => true, () => false);

// All four independent apps remain idle until the supervisor takes a fresh
// quiet-host preflight. Only the permitted app opens an OCR reader.
export async function stagedComparison(pair, order, common, stopFile) {
  const folder = path.dirname(stopFile);
  const release = Promise.withResolvers();
  const slots = [];
  try {
    for (const [slot, lane] of order.entries()) {
      if (!pair[lane]) continue;
      const ready = Promise.withResolvers();
      const start = Promise.withResolvers();
      const completed = Promise.withResolvers();
      const id = [pair.tag,pair.candidate.replace(':','-'),slot,lane].join('_');
      const task = runLeg({...common, tag:pair.tag, reader:pair[lane], out:path.join(common.out,id),
        stage:{slot, ready:ready.resolve, start:start.promise, completed:completed.resolve, release:release.promise}});
      const state = {start, completed, task, id};
      slots.push(state);
      state.pid = await Promise.race([ready.promise,task]);
    }
    await fs.writeFile(path.join(folder,'slots.json'),JSON.stringify(slots.map(s => s.pid)));
    await fs.writeFile(path.join(folder,'staged.ready'),'');
    while (!await exists(path.join(folder,'start-comparison'))) await delay(150);
    for (const state of slots) {
      if (await exists(stopFile)) break;
      console.log(state.id);
      await fs.writeFile(path.join(folder,'active-app.tmp'),String(state.pid));
      await fs.rename(path.join(folder,'active-app.tmp'),path.join(folder,'active-app'));
      state.start.resolve(true);
      await Promise.race([state.completed.promise,state.task]);
    }
    // Each translation service and WebView stays parked until the last timed leg ends.
    await fs.writeFile(path.join(folder,'measurement-ended'),'');
    while (!await exists(path.join(folder,'close-sessions'))) await delay(150);
  } finally {
    release.resolve();
    for (const slot of slots) slot.start.resolve(false);
    await Promise.allSettled(slots.map(slot => slot.task));
  }
}
