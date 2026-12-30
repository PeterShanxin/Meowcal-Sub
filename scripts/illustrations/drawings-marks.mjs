import { arc, oval } from "./pencil.mjs";

// Small pictures for the Subtitle style page and the translation island. Each names its own box.
export const marks = {};

/** The cat and the dog of `watching`, without their screen: the page puts the preview there. */
marks.audience = [[36, 128, 300, 190], (s) => {
  const t = [[104,292],[76,298],[52,288],[44,268],[54,254],[66,260],[66,274],[82,280],[104,276]];
  const cat = [[106,302],[96,276],[98,250],[110,230],[118,218,1],[110,200],[112,182],[120,170,1],[119,154],[124,138,1],[136,148],[146,160,1],[158,159],[170,161,1],[180,149],[192,140,1],[196,156],[196,172,1],[202,184],[202,202],[194,219,1],[206,234],[216,254],[216,280],[206,302],[156,307]];
  const dog = [[232,302],[222,280],[224,254],[236,234],[246,222],[238,206],[238,188],[248,174],[264,168],[282,168],[298,175],[307,189],[306,207],[298,222],[310,236],[320,256],[322,280],[312,302],[272,307]];
  // A rim of paper keeps them apart from a dark film.
  const rim = (shape) => s.line(shape, { w: 15, closed: true, color: "paper", dry: 0 });
  rim(cat); rim(dog);
  s.group("tail", () => {
    rim(t);
    s.fill(t, { color: "solid", grain: 0.3 }).line(t, { w: 4.6, closed: true, dry: 0.3 });
  });
  s.fill(cat, { color: "solid", grain: 0.35, angle: 80 }).line(cat, { w: 4.6, closed: true, dry: 0.3 });
  s.fill(dog).line(dog, { w: 5, closed: true });
  for (const e of [[[248,176],[236,180],[228,196],[228,214],[236,222],[244,214],[248,196]],[[298,177],[310,182],[317,198],[316,215],[308,222],[301,214],[297,197]]]) s.fill(e, { color: "accent", grain: 0.4 }).line(e, { w: 4.4, closed: true });
  s.fill([[262,262],[280,254],[296,264],[298,282],[282,292],[264,284]], { color: "accent", grain: 0.4, edge: 1 });
}];

/** Where a translation first appears: the film's own line in pencil, the new one filled in. */
const place = (translated, original) => [[0, 0, 200, 124], (s) => {
  const frame = [[14,12,1],[100,8],[186,12,1],[189,62],[186,112,1],[100,115],[14,112,1],[11,62]];
  s.fill(frame, { color: "tint", grain: 0.12 });
  if (original) s.line([[52,original],[76,original-1],[96,original]], { w: 6, taper: [0.9, 0.9], dry: 0.3 }).line([[108,original],[130,original+1],[148,original]], { w: 6, taper: [0.9, 0.9], dry: 0.3 });
  const [y0, y1] = translated;
  const plate = [[42,y0,1],[100,y0-1],[158,y0,1],[159,(y0+y1)/2],[158,y1,1],[100,y1+1],[42,y1,1],[41,(y0+y1)/2]];
  s.fill(plate, { color: "accent", grain: 0.2 }).line([...plate, plate[0]], { w: 4 });
  s.line([...frame, frame[0]], { w: 5.4 });
}];
marks["place-below"] = place([76, 98], 58);
marks["place-above"] = place([36, 58], 82);
marks["place-cover"] = place([66, 90], 0);

/** The cat on the island. It dozes until there is something to translate. */
marks.lookout = [[4, 8, 92, 84], (s) => {
  const head = [[18,64],[13,46],[16,30],[18,10,1],[37,25,1],[50,23],[63,25,1],[82,10,1],[84,30],[87,46],[82,64],[68,79],[50,83],[32,79]];
  s.fill(head, { color: "solid", edge: 0.3 }).line(head, { w: 5, closed: true, dry: 0 });
  s.group("open", () => {
    for (const x of [35, 65]) s.fill(oval(x, 48, 10.5, 11), { color: "eye", edge: 0.2 });
    s.group("eyes", () => { for (const x of [36, 64]) s.fill(oval(x, 49, 5, 6.5), { color: "pupil", edge: 0.1 }); });
  });
  s.group("shut", () => { for (const x of [35, 65]) s.line(arc(x, 45, 9, 7, 15, 165), { w: 5, color: "crease", dry: 0 }); });
  s.fill([[45,63],[50,61.5],[55,63],[50,68]], { color: "crease", edge: 0.1 });
}];

/** A pencil frame in nine slices: its corners keep their size and its sides stretch. */
marks.frame = [[0, 0, 320, 160], (s) => {
  s.line([[30,7],[90,5.5],[160,8],[232,5.5],[292,8],[306,13],[313,28],[314.5,80],[312.5,130],[306,146],[290,152],[226,154],[160,151.5],[92,154],[28,151.5],[13,146],[7,131],[5.5,80],[8,29],[14,12]], { w: 5, closed: true, dry: 0.25, wobble: 0.5 });
}];
/** One long pencil line, for underlines, rules and slider tracks. */
marks.line = [[0, 0, 320, 8], (s) => {
  s.line([[3,4.2],[60,3.5],[120,4.5],[190,3.6],[250,4.4],[317,3.8]], { w: 4, dry: 0, taper: [0.7, 0.5], wobble: 0.3 });
}];
