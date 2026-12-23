import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { foldRunsOnValue, splitWorkflowJobs } from "../../scripts/workflow-runner-policy.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflowDirectory = path.join(repositoryRoot, ".github/workflows");

const TRUSTED_ACTOR_IF = "(github.actor == 'PeterShanxin' || github.actor == 'ianmeowmeow')";
const NOT_DEPENDABOT = "github.actor != 'dependabot[bot]'";
const FORBIDDEN_SECRETS = [
  "TAURI_SIGNING_PRIVATE_KEY",
  "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
  "RELEASE_MIRROR_TOKEN",
];

function workflowNames() {
  return readdirSync(workflowDirectory)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort();
}

function readWorkflow(name) {
  return readFileSync(path.join(workflowDirectory, name), "utf8");
}

function jobText(job) {
  return job.lines.join("\n");
}

function jobRunsOn(job) {
  for (let index = 0; index < job.lines.length; index += 1) {
    const value = foldRunsOnValue(job.lines, index);
    if (value !== null) {
      return value;
    }
  }
  return null;
}

function isReusableCaller(job) {
  return job.lines.some((line) => /^\s*uses:\s*\.\//.test(line));
}

function expectTrustedActorIf(job, label) {
  const text = jobText(job).replace(/\s+/g, " ");
  expect(text, `${label} missing trusted-actor if`).toContain(TRUSTED_ACTOR_IF);
  expect(text, `${label} missing Dependabot exclusion`).toContain(NOT_DEPENDABOT);
}

function expectFailClosedStep(job, label) {
  const text = jobText(job);
  expect(text, `${label} missing fail-closed step`).toContain("Require a trusted actor");
  expect(text, `${label} fail-closed missing PeterShanxin`).toContain("PeterShanxin");
  expect(text, `${label} fail-closed missing ianmeowmeow`).toContain("ianmeowmeow");
  expect(text, `${label} fail-closed missing actor refusal`).toContain(
    "Privileged job refused actor",
  );
}

function expectNoForbiddenSecrets(contents, label) {
  for (const name of FORBIDDEN_SECRETS) {
    expect(contents, `${label} must not interpolate ${name}`).not.toMatch(
      new RegExp(`secrets\\.${name}`),
    );
  }
}

describe("every job runs on GitHub-hosted infrastructure", () => {
  it("names no self-hosted runner anywhere in any workflow", () => {
    // The invariant the whole migration exists to hold: nothing in Actions may
    // wait on a machine somebody has to keep online.
    for (const name of workflowNames()) {
      expect(readWorkflow(name), name).not.toMatch(/self-hosted/);
    }
  });

  it("has no workflow that presents itself as real-hardware verification", () => {
    // A GitHub-hosted ARM64 VM is not a Snapdragon/Adreno device. Real device
    // validation is the manual Windows gate in CONTRIBUTING.md, not a CI job.
    // Prose that says so is welcome; a workflow *named* for hardware is not.
    expect(workflowNames()).not.toContain("hardware.yml");
    for (const name of workflowNames()) {
      const title = readWorkflow(name).match(/^name:\s*(.+)$/m)?.[1] ?? "";
      expect(title, name).not.toMatch(/hardware|device|snapdragon|adreno/i);
    }
  });
});

describe("Store release write boundary", () => {
  it("requires a stable published release and explicit activation before credentials are used", () => {
    const contents = readWorkflow("store-release-sync.yml");
    expect(contents).toMatch(/release:\s*\n\s*types: \[published\]/);
    expect(contents).toContain("workflow_dispatch:");
    expect(contents).toContain("!github.event.release.prerelease");
    expect(contents).toContain(TRUSTED_ACTOR_IF);
    expect(contents).toContain("STORE_RELEASE_AUTOMATION_ENABLED");
    expect(contents).toContain("steps.activation.outputs.active == 'true'");
    expect(contents).toContain("--auto true");
    expect(contents).toContain("--status true");
    expect(contents).toContain("--inventory true");
    expect(contents).toContain(
      "store_assets_missing|release_assets_unexpected|release_digest_missing",
    );
    const releaseJobs = splitWorkflowJobs(contents);
    expect(releaseJobs.map((job) => job.name)).toEqual(["submit", "status"]);
    expect(jobText(releaseJobs[0])).toContain("github.event_name == 'release'");
    expect(jobText(releaseJobs[0])).not.toContain("workflow_dispatch");
    expect(jobText(releaseJobs[1])).toContain("github.ref == 'refs/heads/main'");
    for (const job of releaseJobs) {
      expectTrustedActorIf(job, `store-release-sync.yml:${job.name}`);
    }
    expect(contents).not.toContain("secrets: inherit");
    expect(contents).toMatch(/^permissions:\n {2}contents: read$/m);
  });
});

describe("hosted PR gate is the merge gate", () => {
  it("keeps required check names, pull_request, and contents: read on hosted Windows", () => {
    const contents = readWorkflow("test.yml");
    expect(contents).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(contents).toMatch(/^ {2}pull-requests: read$/m);
    expect(contents).toMatch(/^ {2}pull_request:$/m);
    expect(contents).toMatch(/^ {2}push:$/m);

    const jobs = splitWorkflowJobs(contents);
    expect(jobs.map((job) => job.name)).toEqual([
      "scope",
      "lint_arm64",
      "lint_x64",
      "test_arm64",
      "test_x64",
      "frontend_windows",
      "lint",
      "test",
      "frontend",
    ]);
    const byName = Object.fromEntries(jobs.map((job) => [job.name, job]));

    const displayNames = jobs.map((job) => {
      const match = jobText(job).match(/^\s*name:\s*(.+)$/m);
      return match ? match[1].trim() : job.name;
    });
    expect(displayNames).toEqual([
      "Classify verification scope",
      "Lint & Format (ARM64)",
      "Lint & Format (x64)",
      "Tests (ARM64)",
      "Tests (x64)",
      "Frontend & Browser (Windows)",
      "Lint & Format",
      "Tests",
      "Frontend & Browser",
    ]);

    for (const name of ["lint_arm64", "lint_x64", "test_arm64", "test_x64", "frontend_windows"]) {
      const job = byName[name];
      expect(jobText(job), name).toContain("persist-credentials: false");
      expect(jobText(job), name).toContain("./scripts/verify.ps1");
      expect(jobText(job), name).not.toContain(TRUSTED_ACTOR_IF);
    }

    expect(jobText(byName.scope)).toContain("uses: ./.github/workflows/verification-scope.yml");
    for (const name of ["lint", "test", "frontend"]) {
      const job = byName[name];
      expect(jobRunsOn(job), name).toBe("ubuntu-24.04");
      expect(jobText(job), name).toContain("if: ${{ always() }}");
      expect(jobText(job), name).toContain("Changed-file classification failed.");
    }
  });

  it("verifies each shipped architecture on its own hosted image", () => {
    // The gate covers both architectures because the crate compiles different
    // code for each. Emulating one of them on the other host would still pass
    // this check, so the runner image is asserted alongside the target.
    const byName = Object.fromEntries(
      splitWorkflowJobs(readWorkflow("test.yml")).map((job) => [job.name, job]),
    );
    const expected = {
      lint_arm64: ["windows-11-arm", "aarch64-pc-windows-msvc"],
      test_arm64: ["windows-11-arm", "aarch64-pc-windows-msvc"],
      lint_x64: ["windows-2025", "x86_64-pc-windows-msvc"],
      test_x64: ["windows-2025", "x86_64-pc-windows-msvc"],
      frontend_windows: ["windows-11-arm", "aarch64-pc-windows-msvc"],
    };
    for (const [name, [runner, target]] of Object.entries(expected)) {
      expect(jobRunsOn(byName[name]), name).toBe(runner);
      expect(jobText(byName[name]), name).toContain(target);
    }
  });

  it("leaves no Windows job outside a required wrapper", () => {
    // Derived from the workflow rather than listed here. A hand-written list
    // proves the wrappers named in it are wired up and says nothing about a
    // sixth Windows job somebody adds, which is exactly the job whose failure
    // would never reach a required check.
    const jobs = splitWorkflowJobs(readWorkflow("test.yml"));
    const windowsJobs = jobs
      .filter((job) => (jobRunsOn(job) ?? "").startsWith("windows"))
      .map((job) => job.name);
    const wrappers = jobs.filter(
      (job) => jobRunsOn(job) === "ubuntu-24.04" && jobText(job).includes("if: ${{ always() }}"),
    );

    expect(windowsJobs.length, "the gate must still have Windows jobs").toBeGreaterThan(0);
    expect(wrappers.map((job) => job.name)).toEqual(["lint", "test", "frontend"]);

    for (const name of windowsJobs) {
      const standIn = wrappers.filter((wrapper) => {
        const text = jobText(wrapper);
        return (
          new RegExp(`^\\s*needs:.*\\b${name}\\b`, "m").test(text) &&
          text.includes(`needs.${name}.result`)
        );
      });
      expect(
        standIn.map((wrapper) => wrapper.name),
        `${name} must have exactly one wrapper`,
      ).toHaveLength(1);
    }
  });

  it("never interpolates signing or legacy-bridge secrets on the hosted gate", () => {
    expectNoForbiddenSecrets(readWorkflow("test.yml"), "test.yml");
    expectNoForbiddenSecrets(readWorkflow("change-contract.yml"), "change-contract.yml");
  });

  it("keeps Change Contract on hosted Ubuntu", () => {
    const jobs = splitWorkflowJobs(readWorkflow("change-contract.yml"));
    expect(jobs).toHaveLength(1);
    expect(jobRunsOn(jobs[0])).toBe("ubuntu-24.04");
  });
});

describe("documentation-only pull requests skip heavy work", () => {
  it("classifies on hosted Ubuntu with read-only permissions", () => {
    const contents = readWorkflow("verification-scope.yml");
    expect(contents).toMatch(/^ {2}workflow_call:$/m);
    expect(contents).toMatch(/^permissions:\n {2}contents: read\n {2}pull-requests: read$/m);
    const jobs = splitWorkflowJobs(contents);
    expect(jobs.map((job) => job.name)).toEqual(["classify"]);
    expect(jobRunsOn(jobs[0])).toBe("ubuntu-24.04");
    expect(contents).toContain('if [[ "$GITHUB_EVENT_NAME" != "pull_request" ]]; then');
    expect(contents).toContain("refusing to skip verification");
    expect(contents).toContain("previous_filename");
  });

  it("builds Store packages unless the classifier positively rules the package out", () => {
    const jobs = splitWorkflowJobs(readWorkflow("store-validation.yml"));
    expect(jobs.map((job) => job.name)).toEqual(["scope", "x64", "arm64-lifecycle"]);
    expect(jobText(jobs[0])).toContain("uses: ./.github/workflows/verification-scope.yml");
    for (const job of jobs.slice(1)) {
      const text = jobText(job).replace(/\s+/g, " ");
      expect(text, job.name).toContain("needs: scope");
      expect(text, job.name).toContain("!cancelled() && needs.scope.outputs.package != 'false'");
      expect(text, job.name).toContain(TRUSTED_ACTOR_IF);
    }
  });

  it("builds each push once and keeps packages only from failed Store runs", () => {
    const store = readWorkflow("store-validation.yml");
    const portable = readWorkflow("portable-validation.yml");
    for (const contents of [store, portable]) {
      expect(contents).toMatch(/^concurrency:\n {2}group: .+\n {2}cancel-in-progress: true$/m);
    }
    // Each group belongs to one pull request, or to one dispatched run. A shared
    // group would let one pull request cancel another.
    expect(store).toContain("  group: store-validation-${{ github.ref }}\n");
    expect(portable).toContain(
      "  group: portable-validation-${{ github.event.pull_request.number || github.run_id }}\n",
    );

    for (const job of splitWorkflowJobs(store).slice(1)) {
      const uploads = jobText(job)
        .split(/\n {6}- /)
        .filter((step) => step.includes("actions/upload-artifact@"));
      expect(uploads, job.name).toHaveLength(2);
      const [evidence, packages] = uploads;
      expect(evidence, job.name).toContain("if: always()");
      expect(evidence, job.name).toContain("retention-days: 14");
      expect(evidence, job.name).not.toContain(".msix");
      expect(packages, job.name).toContain("if: failure()");
      expect(packages, job.name).toContain("retention-days: 7");
      expect(packages, job.name).toContain("store-output/*.msix");
    }
  });

  it("keeps every verification step of both Store jobs", () => {
    const required = {
      x64: [
        "./scripts/tests/store-package.Tests.ps1",
        "./scripts/build-store.ps1 -Architecture x64",
        "scripts/tests/store-core-smoke.mjs",
        "./scripts/tests/store-wack.ps1",
      ],
      "arm64-lifecycle": [
        "./scripts/tests/store-package.Tests.ps1",
        "./scripts/tests/store-desktop.Tests.ps1",
        "./scripts/tests/store-fixture-image.Tests.ps1",
        "./scripts/build-store.ps1 -Architecture arm64",
        "./scripts/tests/prepare-store-lifecycle.ps1",
        "./scripts/tests/store-lifecycle.ps1",
      ],
    };
    for (const job of splitWorkflowJobs(readWorkflow("store-validation.yml")).slice(1)) {
      const text = jobText(job);
      for (const command of required[job.name]) {
        expect(text, job.name).toContain(command);
      }
      expect(text, job.name).not.toContain("continue-on-error");
    }
  });

  it("restores the merge gate's dependency cache in Store jobs without writing to it", () => {
    // rust-cache finds an entry only when the job key, the cached directories
    // and the CARGO_* environment all match the job that saved it.
    const store = readWorkflow("store-validation.yml");
    const gate = readFileSync(
      path.join(repositoryRoot, ".github/actions/windows-rust-gate/action.yml"),
      "utf8",
    );
    const cacheStep = (text) =>
      text.split(/\n *- /).find((step) => step.includes("uses: Swatinem/rust-cache@"));
    const pin = (step) => step.match(/Swatinem\/rust-cache@([0-9a-f]{40})/)[1];
    const directories = (step) => step.match(/\S+ -> \S+/g);
    const color = "\nenv:\n  CARGO_TERM_COLOR: always\n";
    expect(store).toContain(color);
    expect(readWorkflow("test.yml")).toContain(color);

    const testJobs = splitWorkflowJobs(readWorkflow("test.yml")).map((job) => job.name);
    const expected = { x64: "test_x64", "arm64-lifecycle": "test_arm64" };
    for (const job of splitWorkflowJobs(store).slice(1)) {
      const text = jobText(job);
      const step = cacheStep(text);
      expect(testJobs).toContain(expected[job.name]);
      expect(step, job.name).toContain(`shared-key: ${expected[job.name]}`);
      expect(step, job.name).toContain("save-if: false");
      expect(pin(step), job.name).toBe(pin(cacheStep(gate)));
      expect(directories(step), job.name).toEqual(directories(cacheStep(gate)));
      expect(text, job.name).toContain('-CargoTargetDir "$env:GITHUB_WORKSPACE/src-tauri/target"');
      expect(text.slice(0, text.indexOf(step)), job.name).not.toContain("CARGO_");
    }
  });

  it("analyzes code on every push to main, on schedule, and on non-documentation pull requests", () => {
    const contents = readWorkflow("codeql.yml");
    expect(contents).toMatch(/^ {2}push:\n {4}branches: \[main\]$/m);
    expect(contents).toMatch(/^ {2}schedule:$/m);
    const jobs = splitWorkflowJobs(contents);
    expect(jobs.map((job) => job.name)).toEqual(["scope", "analyze"]);
    expect(jobText(jobs[0])).toContain("uses: ./.github/workflows/verification-scope.yml");
    const text = jobText(jobs[1]);
    expect(text).toContain("if: ${{ !cancelled() && needs.scope.outputs.full != 'false' }}");
    expect(text).toContain("language: [actions, c-cpp, javascript-typescript, python, rust]");
    expect(text).toContain("category: /language:${{ matrix.language }}");
  });

  it("runs the full Linux target unless the classifier positively reports documentation", () => {
    const jobs = splitWorkflowJobs(readWorkflow("linux.yml"));
    expect(jobs.map((job) => job.name)).toEqual(["scope", "verify"]);
    const text = jobText(jobs[1]);
    expect(text).toContain("if: ${{ !cancelled() }}");
    expect(text).toContain("STAGE: ${{ needs.scope.outputs.full == 'false' && 'docs' || 'all' }}");
    expect(text).toContain('bash scripts/verify-linux.sh "$STAGE"');
  });
});

const classifier = readWorkflow("verification-scope.yml");

// The classifier runs only on hosted Ubuntu, so its script is executed there.
describe.skipIf(process.platform === "win32")("changed-path classifier", () => {
  function classify(files, { event = "pull_request", count = files.length } = {}) {
    const directory = mkdtempSync(path.join(tmpdir(), "meowcal-scope-"));
    try {
      const output = path.join(directory, "output");
      const listing = path.join(directory, "files");
      writeFileSync(output, "");
      writeFileSync(
        listing,
        files
          .map((file) => [file].flat().concat("").slice(0, 2))
          .map((row) => `${row.join("\t")}\n`)
          .join(""),
      );
      const script = classifier
        .slice(classifier.indexOf("        run: |\n") + 15)
        .replace(/^ {10}/gm, "");
      const result = spawnSync("bash", ["-c", `gh() { cat "$LISTING"; }\n${script}`], {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          LISTING: listing,
          GITHUB_OUTPUT: output,
          GITHUB_EVENT_NAME: event,
          GITHUB_REPOSITORY: "owner/repository",
          PR_NUMBER: "1",
          CHANGED_FILES_COUNT: String(count),
        },
      });
      return { status: result.status, output: readFileSync(output, "utf8").trim().split("\n") };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const verdict = (full, packaged) => ({
    status: 0,
    output: [`full=${full}`, `package=${packaged}`],
  });

  it("skips the package only when every path is known to stay out of it", () => {
    expect(classify(["README.md", "docs/USAGE.md"])).toEqual(verdict(false, false));
    expect(
      classify([
        "docs/user-flows/first-run.md",
        "scripts/user-flows/capture.mjs",
        "scripts/site/build.mjs",
        "site/home.css",
        "extension/src/content.js",
        "frontend-tests/unit/site.test.mjs",
        "config/maintainability-baseline.json",
        ".github/workflows/pages.yml",
      ]),
    ).toEqual(verdict(true, false));
  });

  it.each([
    "src/entries/main.ts",
    "src/site/index.ts",
    "src-tauri/src/lib.rs",
    "src-tauri/extension/lib.rs",
    "core/tests/setup.rs",
    "core/Cargo.lock",
    "services/feedback/markdown-contract.mjs",
    "evals/subtitle-eval-v1.json",
    "licenses/tencent-hy/License.txt",
    "config/meowcal-core.lock.json",
    "package.json",
    "package-lock.json",
    "vite.config.mts",
    "scripts/build-store.ps1",
    "scripts/tests/store-lifecycle.ps1",
    "scripts/site-build.mjs",
    ".github/workflows/store-validation.yml",
    ".github/workflows/verification-scope.yml",
    "a-new-directory/file.txt",
    "Site/home.css",
  ])("builds the package for %s, wherever it appears in the list", (file) => {
    expect(classify([file])).toEqual(verdict(true, true));
    expect(classify(["site/home.css", "README.md", file])).toEqual(verdict(true, true));
    expect(classify([file, "site/home.css"])).toEqual(verdict(true, true));
  });

  it.each([
    "LICENSE",
    "LICENSE-NOTICE.md",
    "licenses/tencent-hy/README.md",
    "docs/schemas/runtime-diagnostics.v1.schema.json",
    "docs/plans/2026-12-11-ocr-language-pack-spike.md",
  ])("builds the package for %s without widening the documentation rule", (file) => {
    expect(classify([file])).toEqual(verdict(false, true));
    expect(classify([file, "site/home.css"])).toEqual(verdict(true, true));
    expect(classify(["site/home.css", file])).toEqual(verdict(true, true));
  });

  it("builds the package when app code moves to or from a listed path", () => {
    expect(classify([["site/moved.ts", "src/ui/moved.ts"]])).toEqual(verdict(true, true));
    expect(classify([["src/ui/moved.ts", "site/moved.ts"]])).toEqual(verdict(true, true));
  });

  it("verifies everything outside pull requests and fails on an incomplete list", () => {
    expect(classify([], { event: "push" })).toEqual(verdict(true, true));
    for (const incomplete of [classify([]), classify(["site/home.css"], { count: 2 })]) {
      expect(incomplete.status).toBe(1);
      expect(incomplete.output).toEqual([""]);
    }
  });
});

describe("paths that skip the Store build", () => {
  it("are read by neither the app nor the Store scripts", () => {
    const patterns = classifier
      .slice(classifier.indexOf("is_outside_package()"))
      .match(/^ +(site\/.*)\)$/m)[1]
      .split("|")
      .map((pattern) => pattern.replace(/\*$/, ""));
    expect(patterns).toContain("extension/");
    // A path, or a quoted directory name. `website/` is neither.
    const escaped = patterns.map((pattern) =>
      pattern.replaceAll(".", "\\.").replaceAll("/", "[\\\\/]"),
    );
    const names = patterns
      .filter((pattern) => pattern.endsWith("/"))
      .map((pattern) => pattern.slice(0, -1).replaceAll("/", "[\\\\/]"));
    const reference = new RegExp(
      `(?<![\\w-])(?:${escaped.join("|")})|["'](?:\\.{1,2}[\\\\/])*(?:${names.join("|")})["']`,
    );
    expect("Copy-Item -LiteralPath 'extension'").toMatch(reference);
    expect("https://example.com/website/home").not.toMatch(reference);
    expect("../../site/home.css").toMatch(reference);

    const sources = ["src", "src-tauri", "core", "services", "evals"].flatMap((directory) =>
      readdirSync(path.join(repositoryRoot, directory), { recursive: true, withFileTypes: true })
        .filter(
          (entry) => entry.isFile() && /\.(?:rs|ts|js|mjs|css|html|json|toml)$/.test(entry.name),
        )
        .map((entry) => path.join(entry.parentPath, entry.name))
        .filter((file) => !/[\\/](?:target|gen|node_modules)[\\/]|\.test\.\w+$/.test(file)),
    );
    const scripts = readdirSync(path.join(repositoryRoot, "scripts"), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) =>
        /^(?:(?:prepare-|sign-|build-|inspect-|new-)?store[-.]|package-build|fetch-meowcal-core|core-runtime-bundle|check-version-sync|verify-release-assets|verify-core-package|test-core-executable|benchmark-webview)/.test(
          path.basename(file),
        ),
      );
    const manifest = JSON.parse(readFileSync(path.join(repositoryRoot, "package.json"), "utf8"));
    expect(manifest.scripts["build:web"]).toBe("vite build");
    expect(manifest).not.toHaveProperty("workspaces");
    expect(sources.length).toBeGreaterThan(100);
    expect(scripts.length).toBeGreaterThan(10);
    for (const file of [
      ...sources,
      ...scripts,
      path.join(repositoryRoot, "vite.config.mts"),
      path.join(workflowDirectory, "store-validation.yml"),
      path.join(repositoryRoot, ".github/actions/prepare-reviewed-core/action.yml"),
    ]) {
      const lines = readFileSync(file, "utf8").split("\n");
      expect(
        lines.filter((line) => reference.test(line)),
        path.relative(repositoryRoot, file),
      ).toEqual([]);
    }
  });
});

describe("packaging builds both architectures natively", () => {
  const contents = readWorkflow("package.yml");
  const job = splitWorkflowJobs(contents)[0];

  it("selects a native hosted image per architecture", () => {
    const runsOn = jobRunsOn(job);
    expect(runsOn).toContain("inputs.architecture == 'arm64'");
    expect(runsOn).toContain("windows-11-arm");
    expect(runsOn).toContain("windows-2025");
  });

  it("offers exactly x64 and arm64, and refuses anything else fail-closed", () => {
    expect(contents).toMatch(/options:\n {10}- x64\n {10}- arm64/);
    expect(contents).toContain("Unsupported package architecture");
    expect(contents).toContain("x86_64-pc-windows-msvc");
    expect(contents).toContain("aarch64-pc-windows-msvc");
  });

  it("refuses to package on a runner of the wrong architecture", () => {
    // An unrecognized input falls through to the x64 image. That must not be
    // able to upload a bundle built for the other architecture.
    expect(contents).toContain("RuntimeInformation]::OSArchitecture");
    expect(contents).toContain("expects a $expectedOsArchitecture runner");
  });

  it("installs its own toolchain rather than inheriting one from the image", () => {
    const setup = readFileSync(
      path.join(repositoryRoot, ".github/actions/windows-package-build/action.yml"),
      "utf8",
    );
    expect(contents).toContain("actions/setup-node@");
    expect(contents).not.toContain("actions/setup-dotnet@");
    expect(contents).toContain("uses: ./.github/actions/windows-package-build");
    expect(setup).toContain("rustup toolchain install stable");
    expect(setup).toContain("rustup target add");
    expect(contents).toContain("npm ci --ignore-scripts");
  });

  it("fails before the build when the signing key did not reach the job", () => {
    expect(contents).toContain("TAURI_SIGNING_PRIVATE_KEY is empty");
    expect(contents).toContain("if-no-files-found: error");
  });
});

describe("Windows package resources", () => {
  it("keeps the shipped Core and excludes the retired WinUI resources", () => {
    const config = JSON.parse(
      readFileSync(path.join(repositoryRoot, "src-tauri/tauri.conf.json"), "utf8"),
    );
    expect(config.bundle.resources.filter((resource) => resource.startsWith("resources/"))).toEqual(
      [
        "resources/core/meowcal-core.exe",
        "resources/core/meowcal-core.json",
        "resources/core/LICENSE",
      ],
    );
    const portable = readFileSync(
      path.join(repositoryRoot, ".github/actions/verify-portable/action.yml"),
      "utf8",
    );
    expect(portable).not.toMatch(/setup-dotnet|build-overlayhost/i);
    expect(portable).toContain("./scripts/build-portable.ps1");
    const packageScript = readFileSync(
      path.join(repositoryRoot, "scripts/build-portable.ps1"),
      "utf8",
    );
    expect(packageScript).toContain("test-portable-startup.ps1");
  });
});

describe("release and preflight share one asset contract", () => {
  it("both run the same asset verification script", () => {
    for (const name of ["release.yml", "release-preflight.yml"]) {
      expect(readWorkflow(name), name).toContain("./scripts/verify-release-assets.ps1");
      expect(readWorkflow(name), name).toContain("scripts/build-updater-manifest.mjs");
    }
  });

  it("requires one MSI, one NSIS setup, and one signature per architecture", () => {
    const script = readFileSync(
      path.join(repositoryRoot, "scripts/verify-release-assets.ps1"),
      "utf8",
    );
    expect(script).toContain('@("x64", "arm64")');
    expect(script).toContain('Pattern = "*.msi"');
    expect(script).toContain('Pattern = "*-setup.exe"');
    expect(script).toContain('Pattern = "*-setup.exe.sig"');
    expect(script).toContain("found $($found.Count)");
  });

  it("keeps checksum and manifest generation in the release path", () => {
    const contents = readWorkflow("release.yml");
    expect(contents).toContain("release-assets/SHA256SUMS.txt");
    expect(contents).toContain("release-assets/latest.json");
    expect(contents).toContain("--verify-tag");
    expect(contents).toContain("--draft");
  });

  it("never lets the preflight reserve a tag or create a release", () => {
    const contents = readWorkflow("release-preflight.yml");
    expect(contents).not.toMatch(/gh release create/);
    expect(contents).not.toMatch(/git tag/);
    expect(contents).not.toMatch(/git push/);
    expect(contents).not.toMatch(/contents: write/);
  });
});

describe("release prepares both Store architectures", () => {
  it("uses the same explicit Store identity and version for both native builds", () => {
    for (const name of ["release.yml", "release-preflight.yml"]) {
      const contents = readWorkflow(name);
      const job = splitWorkflowJobs(contents).find((entry) => entry.name === "store-packages");
      expect(job, name).toBeDefined();
      const text = jobText(job);
      expect(text).toContain("architecture: [x64, arm64]");
      expect(text).toContain("uses: ./.github/workflows/store-package.yml");
      expect(text).not.toContain("secrets: inherit");
      for (const input of [
        "package_name",
        "publisher",
        "publisher_display_name",
        "package_version",
      ]) {
        expect(text).toContain(`inputs.store_${input}`);
      }
      const assets = splitWorkflowJobs(contents).find((entry) =>
        ["draft-release", "assets"].includes(entry.name),
      );
      expect(jobText(assets)).toContain("- store-packages");
      expect(jobText(assets)).toContain("-StorePackageVersion $env:STORE_PACKAGE_VERSION");
    }
  });

  it("publishes MSIX alongside direct installers without putting it in the updater", () => {
    expect(readWorkflow("release.yml")).toContain('$_.Extension -eq ".msix"');
    const workflow = readWorkflow("store-package.yml");
    expect(workflow).toMatch(/^ {2}workflow_call:$/m);
    expect(workflow).toContain("store-output/SHA256-*.json");
    expect(workflow).not.toContain("secrets:");
    expect(workflow).not.toContain("gh release");
  });
});

describe("Core release and preflight share one asset contract", () => {
  it("builds both architectures through the native Core packager", () => {
    const contents = readWorkflow("core-package.yml");
    expect(contents).toContain("inputs.architecture == 'arm64'");
    expect(contents).toContain("windows-11-arm");
    expect(contents).toContain("windows-2025");
    expect(contents).toContain("RuntimeInformation]::OSArchitecture");
    expect(contents).toContain("CARGO_BUILD_JOBS=$env:NUMBER_OF_PROCESSORS");
    expect(contents).toContain("scripts/package-core.ps1");
    expect(contents).toContain("cargo test --release --manifest-path core/Cargo.toml --locked");
    expect(contents).not.toContain("SkipExecutableContractCheck");
    expect(
      readFileSync(path.join(repositoryRoot, "scripts/test-core-executable.ps1"), "utf8"),
    ).toContain("--version-json");
  });

  it("uses the same release asset verifier and never writes latest.json", () => {
    for (const name of ["core-release.yml", "core-release-preflight.yml"]) {
      const contents = readWorkflow(name);
      expect(contents, name).toContain("scripts/verify-core-release-assets.ps1");
      expect(contents, name).not.toContain("latest.json");
    }
  });

  it("keeps preflight read-only and release separate from the app latest release", () => {
    const preflight = readWorkflow("core-release-preflight.yml");
    expect(preflight).not.toMatch(/gh release create/);
    expect(preflight).not.toMatch(/git tag/);
    expect(preflight).not.toMatch(/contents: write/);

    const release = readWorkflow("core-release.yml");
    expect(release).toContain("core-v$env:CORE_VERSION");
    expect(release).toContain("--latest=false");
  });
});

describe("host trust is PeterShanxin and ianmeowmeow only", () => {
  it("gates every job that can reach a release credential on both trusted actors", () => {
    const expected = {
      "core-package.yml": ["package"],
      "core-release.yml": ["validate", "package-x64", "package-arm64", "release"],
      "core-release-preflight.yml": ["package-x64", "package-arm64", "assets"],
      "package.yml": ["package"],
      "release.yml": [
        "validate",
        "package-x64",
        "package-arm64",
        "store-packages",
        "draft-release",
      ],
      "release-preflight.yml": ["package-x64", "package-arm64", "store-packages", "assets"],
      "publish-legacy-update-bridge.yml": ["publish"],
      "mirror-release.yml": ["mirror"],
    };
    for (const [name, jobNames] of Object.entries(expected)) {
      const jobs = splitWorkflowJobs(readWorkflow(name));
      expect(
        jobs.map((job) => job.name),
        name,
      ).toEqual(jobNames);
      for (const job of jobs) {
        expectTrustedActorIf(job, `${name}:${job.name}`);
        if (!isReusableCaller(job)) {
          expectFailClosedStep(job, `${name}:${job.name}`);
        }
      }
    }
  });

  it("does not add pull_request to packaging or release workflows", () => {
    for (const name of [
      "core-package.yml",
      "core-release.yml",
      "core-release-preflight.yml",
      "package.yml",
      "release.yml",
      "release-preflight.yml",
      "publish-legacy-update-bridge.yml",
      "mirror-release.yml",
    ]) {
      const contents = readWorkflow(name);
      expect(contents, name).not.toMatch(/^\s*pull_request:/m);
      expect(contents, name).toMatch(/^permissions:\n {2}contents: read$/m);
    }
  });

  it("keeps the legacy bridge manifest-only and pointed at canonical assets", () => {
    const contents = readWorkflow("publish-legacy-update-bridge.yml");
    expect(contents).toContain("--pattern latest.json");
    expect(contents).toContain("bridge-assets/latest.json");
    expect(contents).toContain("https://github.com/$env:GITHUB_REPOSITORY/releases/download/");
    expect(contents).not.toContain("export-showcase");
  });
});

describe("workflow files", () => {
  // No YAML parser is installed, so this catches the cheapest way to break a
  // workflow: a stray line at column 0 ends every block above it, and GitHub
  // then refuses the whole file.
  it.each(workflowNames())("%s has only top-level keys at column 0", (name) => {
    const stray = readWorkflow(name)
      .split("\n")
      .filter((line) => /^\S/.test(line) && !/^#/.test(line) && !/^[\w"'-]+:/.test(line));
    expect(stray).toEqual([]);
  });
});

describe("release mirror", () => {
  const contents = readWorkflow("mirror-release.yml");

  it("defines the R2 endpoint and key root before the upload uses them", () => {
    const upload = contents.indexOf('"$root/v$VERSION/"');
    for (const assignment of [
      'endpoint="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"',
      'root="s3://$R2_BUCKET/$KEY_PREFIX"',
    ]) {
      const at = contents.indexOf(assignment);
      expect(at, assignment).toBeGreaterThan(-1);
      expect(at, assignment).toBeLessThan(upload);
    }
    for (const name of ["VERSION:", "IS_LATEST:", "KEY_PREFIX:"]) {
      expect(contents.slice(0, upload), name).toContain(name);
    }
  });

  it("stays inert until every R2 setting exists, and then touches nothing before it", () => {
    for (const name of [
      "vars.RELEASE_MIRROR_R2_ACCOUNT_ID",
      "vars.RELEASE_MIRROR_R2_BUCKET",
      "secrets.RELEASE_MIRROR_R2_ACCESS_KEY_ID",
      "secrets.RELEASE_MIRROR_R2_SECRET_ACCESS_KEY",
    ]) {
      expect(contents).toContain(name);
    }
    const [job] = splitWorkflowJobs(contents);
    const steps = jobText(job)
      .split(/\n {6}- /)
      .slice(1);
    const activation = steps.findIndex((step) => step.includes("id: activation"));
    expect(activation).toBe(1);
    for (const step of steps.slice(activation + 1)) {
      expect(step).toContain("steps.activation.outputs.active == 'true'");
    }
  });

  it("mirrors only published stable releases and verifies every byte before upload", () => {
    expect(contents).toMatch(/release:\s*\n\s*types: \[published\]/);
    expect(contents).toContain("!github.event.release.prerelease");
    expect(contents).toContain("sha256sum --check --strict");
    expect(contents).not.toContain("secrets: inherit");
    expectNoForbiddenSecrets(contents, "mirror-release.yml");
  });

  it("publishes latest.json only for GitHub's latest release, after its files", () => {
    const upload = contents.indexOf('"$root/v$VERSION/"');
    const manifest = contents.indexOf('"$root/latest.json"');
    expect(upload).toBeGreaterThan(-1);
    expect(manifest).toBeGreaterThan(upload);
    expect(contents.lastIndexOf('if [ "$IS_LATEST" != true ]', manifest)).toBeGreaterThan(upload);
  });
});
