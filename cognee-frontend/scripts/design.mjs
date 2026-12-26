// The screens and their components are made in a repository of their own and copied to design/.
// They are never edited here: change them there, then pull again.
//
//   node scripts/design.mjs pull <clone of that repository> [commit]   copy a commit and lock it
//   node scripts/design.mjs check                                      fail when a copy or a version differs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const COPY = join(ROOT, "design");
const LOCK = join(ROOT, "design.lock.json");

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function filesBelow(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(COPY, join(entry.parentPath, entry.name)))
    .sort();
}

/** What the copied packages need from npm, each in one exact version. */
function neededVersions() {
  const needed = {};
  for (const path of filesBelow(COPY).filter((one) => one.endsWith("package.json"))) {
    const { dependencies, peerDependencies } = readJson(join(COPY, path));
    for (const [name, version] of Object.entries({ ...dependencies, ...peerDependencies })) {
      if (!version.startsWith("workspace:")) needed[name] = version;
    }
  }
  return needed;
}

function pull(source, revision = "HEAD") {
  const git = (...args) => execFileSync("git", ["-C", source, ...args], { maxBuffer: 64 * 1024 * 1024 });
  const commit = git("rev-parse", "--verify", `${revision}^{commit}`).toString().trim();
  const paths = git("ls-tree", "-r", "-z", "--name-only", commit, "packages/").toString().split("\0").filter(Boolean);
  if (paths.length === 0) throw new Error(`${commit} has no packages/`);

  rmSync(COPY, { recursive: true, force: true });
  const files = {};
  for (const path of paths) {
    const bytes = git("cat-file", "blob", `${commit}:${path}`);
    const name = path.slice("packages/".length);
    mkdirSync(dirname(join(COPY, name)), { recursive: true });
    writeFileSync(join(COPY, name), bytes);
    files[name] = hash(bytes);
  }
  writeFileSync(LOCK, `${JSON.stringify({ commit, files }, null, 2)}\n`);
  console.log(`Copied ${paths.length} files of ${commit}.`);
}

function check() {
  const { files } = readJson(LOCK);
  const here = filesBelow(COPY);
  const problems = [
    ...Object.keys(files).filter((path) => !here.includes(path)).map((path) => `design/${path} is missing`),
    ...here.filter((path) => !(path in files)).map((path) => `design/${path} is not from the design repository`),
    ...here
      .filter((path) => path in files && hash(readFileSync(join(COPY, path))) !== files[path])
      .map((path) => `design/${path} was edited here`),
  ];
  const { dependencies, devDependencies } = readJson(join(ROOT, "package.json"));
  const installed = readJson(join(ROOT, "package-lock.json")).packages;
  for (const [name, version] of Object.entries(neededVersions())) {
    const declared = { ...devDependencies, ...dependencies }[name];
    if (declared !== version) problems.push(`package.json has ${name} ${declared ?? "not at all"}, and the screens need ${version}`);
    const locked = installed[`node_modules/${name}`]?.version;
    if (locked !== version) problems.push(`package-lock.json has ${name} ${locked ?? "not at all"}, and the screens need ${version}`);
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`The copy is unchanged: ${here.length} files.`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "pull" && args[0]) pull(...args);
else if (command === "check") check();
else {
  console.error("node scripts/design.mjs pull <clone> [commit] | check");
  process.exit(2);
}
