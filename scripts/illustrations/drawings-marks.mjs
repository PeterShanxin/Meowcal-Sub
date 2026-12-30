
// Small pictures for other pages than Home. Each names its own box.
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
