import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Resolves symlinks through the nearest existing ancestor so a link cannot hide an in-repo target.
function realTarget(target) {
  const resolved = path.resolve(target);
  let ancestor = resolved;
  while (!existsSync(ancestor)) ancestor = path.dirname(ancestor);
  return path.join(realpathSync.native(ancestor), path.relative(ancestor, resolved));
}

export function assertOutsideRepository(target, what, root = repositoryRoot) {
  const relative = path.relative(realTarget(root).toLowerCase(), realTarget(target).toLowerCase());
  const escapes =
    relative === ".." || relative.startsWith(".." + path.sep) || relative.startsWith("../");
  if (relative === "" || (!escapes && !path.isAbsolute(relative))) {
    throw new Error(
      `Refusing ${what} inside the repository: ${target}. Use a private folder outside it.`,
    );
  }
}
