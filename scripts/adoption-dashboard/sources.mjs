const ASSET_KINDS = [
  [/-setup\.exe$/, "Installer"],
  [/-portable\.zip$/, "Portable ZIP"],
  [/\.msi$/, "MSI"],
  [/\.msix$/, "MSIX"],
  [/^latest\.json$/, "Updater manifest"],
  [/^SHA256SUMS\.txt$/, "Checksums"],
];

/** Download counts per asset of Meowcal Sub releases (`vX.Y.Z` tags); Core releases are skipped. */
export function summarizeReleases(releases) {
  const rows = [];
  for (const release of releases) {
    if (release.draft || !/^v\d+\.\d+\.\d+/.test(release.tag_name)) continue;
    const channel = release.prerelease ? "Pre-release" : "Stable";
    for (const asset of release.assets ?? []) {
      const kind = ASSET_KINDS.find(([pattern]) => pattern.test(asset.name))?.[1] ?? "Other";
      rows.push({
        release: release.tag_name,
        channel,
        kind,
        asset: asset.name,
        downloads: asset.download_count,
      });
    }
  }
  return rows;
}

export function downloadsByChannel(rows) {
  const totals = new Map();
  for (const { channel, kind, downloads } of rows) {
    const key = JSON.stringify([channel, kind]);
    totals.set(key, (totals.get(key) ?? 0) + downloads);
  }
  return [...totals]
    .map(([key, downloads]) => ({ values: JSON.parse(key), downloads }))
    .sort((a, b) => a.values.join().localeCompare(b.values.join()));
}

/** RFC 4180 fields: quoted values, doubled quotes, embedded commas and newlines. */
function splitCsv(text) {
  const records = [];
  let field = "";
  let record = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || record.length) records.push([...record, field]);
  return records.filter((fields) => fields.some((value) => value.trim() !== ""));
}

/** Partner Center exports are shown as exported; their columns and units belong to the report. */
export function parseCsv(buffer) {
  const text = (
    buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.toString("utf16le") : buffer.toString("utf8")
  ).replace(/^\u{FEFF}/u, "");
  const [header, ...rows] = splitCsv(text);
  if (!header) throw new Error("The Partner Center CSV is empty.");
  return {
    columns: header.map((name) => name.trim()),
    rows: rows.map((row) => header.map((_, i) => row[i] ?? "")),
  };
}
