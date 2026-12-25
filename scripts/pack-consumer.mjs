// Installs the packed tarball into a copy of the example Storybook and checks
// that it works as a published package would. The linked example cannot show a
// file missing from the tarball, an undeclared dependency, or a second React.
//
//   node scripts/pack-consumer.mjs <directory> [--react <version>] [--storybook <version>] [--tarball <file>]
//
// Without --tarball it packs the current checkout.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const example = path.join(root, "examples/basic-storybook");
const generated = new Set(["node_modules", "storybook-static", "package-lock.json"]);

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });

function findPackageCopies(directory, name) {
  const copies = [];
  const visit = (modules, scope = "") => {
    if (!fs.existsSync(modules)) return;
    for (const entry of fs.readdirSync(modules, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const target = path.join(modules, entry.name);
      if (entry.name.startsWith("@")) {
        visit(target, `${entry.name}/`);
        continue;
      }
      if (`${scope}${entry.name}` === name) copies.push(target);
      visit(path.join(target, "node_modules"));
    }
  };
  visit(path.join(directory, "node_modules"));
  return copies;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { react: { type: "string" }, storybook: { type: "string" }, tarball: { type: "string" } },
});
if (positionals.length !== 1) throw new Error("Name the directory to create the consumer in.");
const consumer = path.resolve(positionals[0]);
if (fs.existsSync(consumer)) throw new Error(`${consumer} already exists. Choose a new directory.`);

fs.cpSync(example, consumer, {
  recursive: true,
  filter: (source) => !generated.has(path.basename(source)),
});
// npm still runs the prepare build here, and its output mixes with --json, so the file itself is read.
if (values.tarball) fs.copyFileSync(values.tarball, path.join(consumer, path.basename(values.tarball)));
else run("npm", ["pack", "--ignore-scripts", "--pack-destination", consumer], root);
const filename = fs.readdirSync(consumer).find((name) => name.endsWith(".tgz"));
const tarball = fs.readFileSync(path.join(consumer, filename));
const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;

const manifestPath = path.join(consumer, "package.json");
const manifest = readJson(manifestPath);
const packageJson = readJson(path.join(root, "package.json"));
manifest.dependencies[packageJson.name] = `file:./${filename}`;
if (values.react) Object.assign(manifest.dependencies, { react: values.react, "react-dom": values.react });
if (values.storybook) {
  for (const name of Object.keys(manifest.dependencies)) {
    if (name === "storybook" || name.startsWith("@storybook/")) manifest.dependencies[name] = values.storybook;
  }
}
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"], consumer);

const errors = [];
const codeMirrorPackages = Object.keys(packageJson.dependencies).filter((name) => name.startsWith("@codemirror/"));
for (const name of ["react", "react-dom", ...codeMirrorPackages]) {
  const copies = findPackageCopies(consumer, name);
  if (copies.length !== 1) errors.push(`expected one copy of ${name}, found ${copies.length}: ${copies.join(", ")}`);
}

const specifiers = Object.keys(packageJson.exports).map((subpath) => path.posix.join(packageJson.name, subpath));
const probe = `
  const specifiers = ${JSON.stringify(specifiers)};
  for (const specifier of specifiers) {
    if (/\\.(css|json)$/.test(specifier)) import.meta.resolve(specifier);
    else if (!Object.keys(await import(specifier)).length) throw new Error(specifier + " exports nothing");
  }
`;
const installed = path.join(consumer, "node_modules", packageJson.name);
for (const target of Object.values(packageJson.exports).flatMap((entry) => typeof entry === "string" ? entry : Object.values(entry))) {
  if (!fs.existsSync(path.join(installed, target))) errors.push(`missing from the tarball: ${target}`);
}
try {
  run(process.execPath, ["--input-type=module", "--eval", probe], consumer);
} catch {
  errors.push("a public entry point could not be imported");
}
// NodeNext resolution is stricter than a bundler's: a declaration that imports
// its neighbor without a file extension loses its types. Library checking stays
// on, because that is what reports it.
const typedSpecifiers = Object.entries(packageJson.exports)
  .filter(([, entry]) => entry.types)
  .map(([subpath]) => path.posix.join(packageJson.name, subpath));
fs.writeFileSync(
  path.join(consumer, "types-check.mts"),
  typedSpecifiers.map((specifier, index) => `export type * as entry${index} from "${specifier}";\n`).join(""),
);
for (const resolution of ["nodenext", "bundler"]) {
  try {
    execFileSync(process.execPath, [
      path.join(consumer, "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--target", "es2022", "--types", "react",
      "--module", resolution === "bundler" ? "esnext" : resolution, "--moduleResolution", resolution, "types-check.mts",
    ], { cwd: consumer, stdio: "inherit" });
  } catch {
    errors.push(`the published types fail under ${resolution} resolution`);
  }
}
if (errors.length) {
  console.error(["Packed consumer check failed:", ...errors.map((error) => `- ${error}`)].join("\n"));
  process.exit(1);
}

run("npm", ["run", "build-storybook"], consumer);
console.log(`${filename}: ${tarball.length} bytes packed, ${integrity}`);
console.log(`Storybook ${readJson(path.join(consumer, "node_modules/storybook/package.json")).version}, React ${readJson(path.join(consumer, "node_modules/react/package.json")).version}: installed, imported, and built in ${consumer}`);
