// Registers the native program for one test browser, the way an installer would.
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "dev.shanxin.meowcal_sub";
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const windows = process.platform === "win32";
const suffix = windows ? ".exe" : "";

const program =
  process.env.MEOWCAL_HOST ?? here(`../../host/target/release/meowcal-browser-host${suffix}`);
export const realCore = process.env.MEOWCAL_CORE;

/** A script, because a registered program gets no arguments of ours. */
async function script(file, command, environment = {}) {
  const pairs = Object.entries(environment);
  const text = windows
    ? ["@echo off", ...pairs.map(([key, value]) => `set ${key}=${value}`), `${command} %*`]
    : [
        "#!/bin/sh",
        ...pairs.map(([key, value]) => `export ${key}='${value}'`),
        `exec ${command} "$@"`,
      ];
  const name = windows ? `${file}.bat` : file;
  await writeFile(name, text.join(windows ? "\r\n" : "\n"));
  await chmod(name, 0o755);
  return name;
}

const quoted = (...words) => words.map((word) => `"${word}"`).join(" ");

/**
 * `folder` is the browser's own profile, so on Linux nothing outside it changes. Windows keeps the
 * registration in the registry; `remove` takes it out again.
 */
export async function registerHost({ folder, extensionId, model = "installed" }) {
  const hosts = path.join(folder, "NativeMessagingHosts");
  await mkdir(hosts, { recursive: true });
  const standIn = await script(
    path.join(hosts, "stand-in-core"),
    // The last word only lets a test find the process.
    quoted(process.execPath, here("../stand-in-core.mjs"), folder),
    { MEOWCAL_STAND_IN_MODEL: model },
  );
  const timings = path.join(hosts, "timings.jsonl");
  const launcher = await script(
    path.join(hosts, "host"),
    quoted(
      program,
      ...["--core", realCore ?? standIn, "--translation-core", standIn],
      ...["--storage-root", path.join(folder, "core"), "--timings", timings],
    ),
  );
  const manifest = path.join(hosts, `${NAME}.json`);
  await writeFile(
    manifest,
    JSON.stringify({
      name: NAME,
      description: "Meowcal Sub",
      path: launcher,
      type: "stdio",
      allowed_origins: [`chrome-extension://${extensionId}/`],
    }),
  );
  if (!windows) return { timings, remove() {} };

  const keys = ["Google\\Chrome", "Chromium"].map(
    (browser) => `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${NAME}`,
  );
  // Never replaces what an installer registered on this computer.
  if (keys.some((key) => spawnSync("reg", ["query", key]).status === 0)) {
    throw new Error("Meowcal Sub is already registered for this user.");
  }
  for (const key of keys) execFileSync("reg", ["add", key, "/ve", "/d", manifest, "/f"]);
  return {
    timings,
    remove() {
      for (const key of keys) execFileSync("reg", ["delete", key, "/f"]);
    },
  };
}
