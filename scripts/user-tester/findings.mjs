// Counts for the merged findings. Severity follows from what happened to the
// testers, not from an opinion, and a finding must cite troubles that exist.

const ORDER = ["Stops people", "Slows people down", "Annoys people"];
const BAD = { stopped: 0, slowed: 1, annoyed: 2 };

/** Everything wrong with a findings file, as sentences. */
export function findingProblems(findings, troubles, standIns) {
  const known = new Map(troubles.map((trouble) => [trouble.id, trouble]));
  const used = new Set();
  const problems = [];
  for (const { title, what, troubles: ids = [], standIns: keys = [] } of findings) {
    if (!title || !what) problems.push("A finding needs a title and what happened.");
    if (!ids.length) problems.push(`"${title}" cites no trouble.`);
    for (const id of ids) {
      if (!known.has(id)) problems.push(`"${title}" cites ${id}, which does not exist.`);
      if (used.has(id)) problems.push(`${id} is cited twice.`);
      used.add(id);
    }
    for (const key of keys)
      if (!(key in standIns)) problems.push(`"${title}" names an unknown stand-in: ${key}.`);
  }
  return problems;
}

/** The findings with severity, counts and quotes, worst and most common first. */
export function summarize(findings, troubles, runs) {
  const byId = new Map(troubles.map((trouble) => [trouble.id, trouble]));
  return findings
    .map((finding) => {
      const cited = finding.troubles.map((id) => {
        const trouble = byId.get(id);
        // Whoever went on and got a translated line was slowed, not stopped.
        const wentOn = runs.some(({ id: run, translated }) => run === trouble.run && translated);
        return trouble.bad === "stopped" && wentOn ? { ...trouble, bad: "slowed" } : trouble;
      });
      // `places` names the same place in the other language.
      const places = new Set([...cited.map(({ place }) => place), ...(finding.places ?? [])]);
      const met = new Set(cited.map(({ run }) => run));
      const reached = runs.filter(
        (run) => met.has(run.id) || run.places.some((place) => places.has(place)),
      );
      const worst = cited.toSorted((a, b) => BAD[a.bad] - BAD[b.bad]);
      return {
        ...finding,
        severity: ORDER[BAD[worst[0].bad]],
        met: met.size,
        reached: reached.length,
        personas: [...new Set(cited.map(({ persona }) => persona))],
        quotes: worst.slice(0, 2),
        picture: worst[0].picture,
      };
    })
    .sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || b.met - a.met);
}
