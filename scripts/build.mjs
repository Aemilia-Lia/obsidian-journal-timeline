import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function writeRawAtomic(target, buffer) {
  const temp = target + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(temp, "wx");
  try {
    try {
      fs.writeFileSync(fd, buffer);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export function writeUtf8Atomic(target, content) {
  writeRawAtomic(target, Buffer.from(content.replace(/\r\n/g, "\n"), "utf8"));
}

function preflightWriteTarget(filePath, checkedDirs) {
  let stat = null;
  try {
    stat = fs.lstatSync(filePath);
  } catch (err) {
    if (!err || err.code !== "ENOENT") throw err;
  }
  if (stat) {
    if (stat.isDirectory()) {
      throw new Error(`Target path is a directory: "${filePath}"`);
    }
    const fd = fs.openSync(filePath, "r+");
    fs.closeSync(fd);
  }
  const dir = path.dirname(filePath);
  if (checkedDirs.has(dir)) return;
  if (fs.existsSync(dir)) {
    const dirStat = fs.lstatSync(dir);
    if (!dirStat.isDirectory()) {
      throw new Error(`Target parent is not a directory: "${dir}"`);
    }
    const probe = path.join(dir, ".build-probe-" + randomUUID() + ".tmp");
    const fd = fs.openSync(probe, "wx");
    try {
      fs.closeSync(fd);
    } finally {
      if (fs.existsSync(probe)) fs.unlinkSync(probe);
    }
    checkedDirs.add(dir);
    return;
  }
  let ancestor = dir;
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) {
      throw new Error(`No existing ancestor directory for "${filePath}"`);
    }
    ancestor = parent;
  }
  if (!fs.lstatSync(ancestor).isDirectory()) {
    throw new Error(`Target ancestor is not a directory: "${ancestor}"`);
  }
  fs.accessSync(ancestor, fs.constants.W_OK);
  checkedDirs.add(dir);
}

export function assertSafeRealPath(targetPath, trustedRootDir) {
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const inside = (root, child) => {
    const r = path.relative(norm(root), norm(child));
    return r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r);
  };
  const resolvedRoot = path.resolve(trustedRootDir);
  const realRoot = fs.realpathSync(resolvedRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (!inside(resolvedRoot, resolvedTarget) && !inside(realRoot, resolvedTarget)) {
    throw new Error(`Path escape blocked: "${resolvedTarget}" is outside "${realRoot}"`);
  }
  let cur = resolvedTarget;
  while (true) {
    try {
      fs.lstatSync(cur);
      break;
    } catch (err) {
      if (err && err.code === "ENOENT") {
        const parent = path.dirname(cur);
        if (parent === cur) throw err;
        cur = parent;
      } else throw err;
    }
  }
  for (let p = cur; norm(p) !== norm(resolvedRoot) && norm(p) !== norm(realRoot); p = path.dirname(p)) {
    if (fs.lstatSync(p).isSymbolicLink()) {
      throw new Error(`Symlink/junction blocked: "${p}"`);
    }
  }
  const realCur = fs.realpathSync(cur);
  if (!inside(realRoot, realCur)) {
    throw new Error(`Path escape blocked: "${resolvedTarget}" -> "${realCur}" is outside "${realRoot}"`);
  }
  return resolvedTarget;
}

const ALLOWED_EXTERNALS = new Set([
  "obsidian",
  "@codemirror/view",
  "@codemirror/state",
]);

const MODULES = [
  { id: "./core/parser.js", file: "src/core/parser.js" },
  { id: "./core/screentime.js", file: "src/core/screentime.js" },
  { id: "./core/todo.js", file: "src/core/todo.js" },
  { id: "./core/stats.js", file: "src/core/stats.js" },
  { id: "./core/reconcile.js", file: "src/core/reconcile.js" },
  { id: "./core/search.js", file: "src/core/search.js" },
  { id: "./core/svg.js", file: "src/core/svg.js" },
  { id: "./core/export.js", file: "src/core/export.js" },
  { id: "./plugin/editor.js", file: "src/plugin/editor.js" },
  { id: "./plugin/view.js", file: "src/plugin/view.js" },
  { id: "./plugin/main.js", file: "src/plugin/main.js" },
];

const CLI_EXTERNALS = new Set([
  "node:fs",
  "node:path",
]);

const CLI_MODULES = [
  { id: "./core/parser.js", file: "src/core/parser.js" },
  { id: "./core/todo.js", file: "src/core/todo.js" },
  { id: "./core/todo-schedule-cli.js", file: "src/core/todo-schedule-cli.js" },
];

function buildBundleSource(modules, allowedExternals, entryId, headerComment) {
  const normalizeReq = (fromId, rawReq) => {
    if (allowedExternals.has(rawReq)) return rawReq;
    if (!rawReq.startsWith(".")) {
      throw new Error(`Disallowed external require "${rawReq}" in ${fromId}`);
    }
    const fromDir = path.posix.dirname(fromId);
    let resolved = path.posix.normalize(path.posix.join(fromDir, rawReq));
    if (!resolved.startsWith("./")) resolved = "./" + resolved;
    if (!modules.some((m) => m.id === resolved)) {
      throw new Error(`Unresolved local require "${rawReq}" -> "${resolved}" in ${fromId}`);
    }
    return resolved;
  };
  const entries = [];
  for (const mod of modules) {
    const absPath = assertSafeRealPath(path.join(ROOT, mod.file), ROOT);
    let code = fs.readFileSync(absPath, "utf8").replace(/\r\n/g, "\n");
    code = code.replace(/require\(\s*["']([^"']+)["']\s*\)/g, (_m, reqPath) => {
      const normalized = normalizeReq(mod.id, reqPath);
      if (allowedExternals.has(normalized)) {
        return `require(${JSON.stringify(normalized)})`;
      }
      return `__localRequire(${JSON.stringify(normalized)})`;
    });
    entries.push(
      `  ${JSON.stringify(mod.id)}: function(module, exports, __localRequire) {\n${code}\n  }`
    );
  }
  const bundle = [
    `"use strict";`,
    headerComment,
    `const __modules = {`,
    entries.join(",\n"),
    `};`,
    `const __cache = {};`,
    `function __localRequire(id) {`,
    `  if (__cache[id]) return __cache[id].exports;`,
    `  const factory = __modules[id];`,
    `  if (!factory) throw new Error("Unknown bundled module: " + id);`,
    `  const mod = { exports: {} };`,
    `  __cache[id] = mod;`,
    `  factory(mod, mod.exports, __localRequire);`,
    `  return mod.exports;`,
    `}`,
    `module.exports = __localRequire(${JSON.stringify(entryId)});`,
    ``,
  ].join("\n");

  const foundRequires = [...bundle.matchAll(/(?<!__local)require\(\s*["']([^"']+)["']\s*\)/g)].map(
    (m) => m[1]
  );
  for (const req of foundRequires) {
    if (!allowedExternals.has(req)) {
      throw new Error(`Bundle verification failed: unexpected require("${req}")`);
    }
  }
  return { bundle, foundRequires };
}

function buildBundle() {
  const { bundle, foundRequires } = buildBundleSource(
    MODULES,
    ALLOWED_EXTERNALS,
    "./plugin/main.js",
    `// Auto-generated single-file Obsidian plugin bundle (zero external runtime deps).`
  );
  const { bundle: cliBundle } = buildBundleSource(
    CLI_MODULES,
    CLI_EXTERNALS,
    "./core/todo-schedule-cli.js",
    `// Auto-generated standalone zero-dependency todo reminder schedule CLI.`
  );
  const cliOut = assertSafeRealPath(
    path.join(ROOT, "scripts", "windows-reminder", "todo-schedule.cjs"),
    ROOT
  );
  const cliWithMain = cliBundle.replace(
    /module\.exports = __localRequire\("\.\/core\/todo-schedule-cli\.js"\);/,
    [
      `const __entry = __localRequire("./core/todo-schedule-cli.js");`,
      `if (require.main === module) {`,
      `  try {`,
      `    process.stdout.write(JSON.stringify(__entry.runCli()) + "\\n");`,
      `  } catch (err) {`,
      `    process.stderr.write(String(err && err.stack ? err.stack : err) + "\\n");`,
      `    process.exit(1);`,
      `  }`,
      `}`,
      `module.exports = __entry;`,
    ].join("\n")
  );
  const distDir = assertSafeRealPath(path.join(ROOT, "dist"), ROOT);
  const manifestSrc = assertSafeRealPath(path.join(ROOT, "manifest.json"), ROOT);
  const stylesSrc = assertSafeRealPath(path.join(ROOT, "src", "plugin", "styles.css"), ROOT);
  const manifestContent = fs.readFileSync(manifestSrc, "utf8");
  const stylesContent = fs.readFileSync(stylesSrc, "utf8");

  const targets = [
    { dir: distDir, root: ROOT, label: "dist" },
  ];
  const demoVaultRoot = path.join(ROOT, "demo-vault");
  if (fs.existsSync(demoVaultRoot) && fs.lstatSync(demoVaultRoot).isDirectory()) {
    const demoPluginDir = assertSafeRealPath(
      path.join(demoVaultRoot, ".obsidian", "plugins", "obsidian-journal-timeline"),
      ROOT
    );
    targets.push({ dir: demoPluginDir, root: ROOT, label: "demo-vault" });
  }
  const customVaultEnv = String(process.env.OBSIDIAN_VAULT_PATH || "").trim();
  if (customVaultEnv) {
    const customVaultRoot = path.resolve(customVaultEnv);
    if (fs.existsSync(customVaultRoot)) {
      const customPluginDir = assertSafeRealPath(
        path.join(customVaultRoot, ".obsidian", "plugins", "obsidian-journal-timeline"),
        customVaultRoot
      );
      targets.push({ dir: customPluginDir, root: customVaultRoot, label: "OBSIDIAN_VAULT_PATH" });
    }
  }

  const plannedWrites = [
    { file: cliOut, content: cliWithMain, label: "todo-schedule.cjs" },
  ];
  for (const { dir, root, label } of targets) {
    assertSafeRealPath(dir, root);
    plannedWrites.push(
      { file: assertSafeRealPath(path.join(dir, "main.js"), root), content: bundle, label: `${label}/main.js` },
      { file: assertSafeRealPath(path.join(dir, "manifest.json"), root), content: manifestContent, label: `${label}/manifest.json` },
      { file: assertSafeRealPath(path.join(dir, "styles.css"), root), content: stylesContent, label: `${label}/styles.css` }
    );
  }

  const checkedDirs = new Set();
  const preflightErrors = [];
  for (const item of plannedWrites) {
    try {
      preflightWriteTarget(item.file, checkedDirs);
    } catch (err) {
      preflightErrors.push(`${item.file}: ${err && err.message ? err.message : err}`);
    }
  }
  if (preflightErrors.length > 0) {
    console.error(`Build preflight failed; aborted before writing any target file.`);
    console.error(`Blocked targets:\n  - ${preflightErrors.join("\n  - ")}`);
    console.error(`Unsynced target files:\n  - ${plannedWrites.map((w) => w.file).join("\n  - ")}`);
    throw new Error(`Build preflight failed for ${preflightErrors.length} target(s).`);
  }

  const applied = [];
  let writeIndex = 0;
  try {
    for (; writeIndex < plannedWrites.length; writeIndex++) {
      const item = plannedWrites[writeIndex];
      fs.mkdirSync(path.dirname(item.file), { recursive: true });
      let existed = false;
      let backup = null;
      if (fs.existsSync(item.file)) {
        existed = true;
        backup = fs.readFileSync(item.file);
      }
      writeUtf8Atomic(item.file, item.content);
      applied.push({ file: item.file, existed, backup });
    }
  } catch (err) {
    const rollbackErrors = [];
    for (let i = applied.length - 1; i >= 0; i--) {
      const prev = applied[i];
      try {
        if (prev.existed) {
          writeRawAtomic(prev.file, prev.backup);
        } else if (fs.existsSync(prev.file)) {
          fs.unlinkSync(prev.file);
        }
      } catch (rbErr) {
        rollbackErrors.push(`${prev.file}: ${rbErr && rbErr.message ? rbErr.message : rbErr}`);
      }
    }
    const unsynced = plannedWrites.slice(writeIndex).map((w) => w.file);
    console.error(`Build sync failed at: ${plannedWrites[writeIndex]?.file ?? "unknown"}`);
    console.error(`Reason: ${err && err.message ? err.message : err}`);
    if (rollbackErrors.length > 0) {
      console.error(`Rollback errors:\n  - ${rollbackErrors.join("\n  - ")}`);
    } else if (applied.length > 0) {
      console.error(`Rolled back ${applied.length} previously updated file(s).`);
    }
    console.error(`Unsynced target files:\n  - ${unsynced.join("\n  - ")}`);
    throw err;
  }

  console.log(
    `Built dist/main.js (${Buffer.byteLength(bundle, "utf8")} bytes) and synced to: ${targets.map((t) => t.label).join(", ")}.`
  );
  console.log(`External requires verified: ${Array.from(new Set(foundRequires)).join(", ")}`);
}

export { buildBundle };

const isDirectRun = (() => {
  if (import.meta.main === true) return true;
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);
  } catch (_) {
    return path.resolve(process.argv[1]) === __filename;
  }
})();

if (isDirectRun) {
  buildBundle();
}
