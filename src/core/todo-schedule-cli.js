"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isProtectedFreeZonePath, formatDateKey, dateKeyToDayIndex } = require("./parser.js");
const { collectTodayTodoReminders, formatTodoReminderDigest } = require("./todo.js");

function parseArgs(argv) {
  const args = {
    vault: "",
    date: "",
    diaryFolder: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === "--vault" && i + 1 < argv.length) {
      args.vault = argv[++i];
    } else if (cur === "--date" && i + 1 < argv.length) {
      args.date = argv[++i];
    } else if (cur === "--diary-folder" && i + 1 < argv.length) {
      args.diaryFolder = argv[++i];
    }
  }
  return args;
}

function readDiaryFolderFromSettings(vaultRoot) {
  const dataPath = path.join(vaultRoot, ".obsidian", "plugins", "obsidian-journal-timeline", "data.json");
  try {
    if (!fs.existsSync(dataPath)) return "日记";
    const parsed = JSON.parse(fs.readFileSync(dataPath, "utf8").replace(/^\uFEFF/, ""));
    const folder = typeof parsed?.diaryFolder === "string" ? parsed.diaryFolder.trim() : "";
    return folder || "日记";
  } catch (_) {
    return "日记";
  }
}

function shiftDateKey(dateStr, deltaDays) {
  const idx = dateKeyToDayIndex(dateStr);
  if (idx == null) return null;
  const d = new Date((idx + deltaDays) * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function findDiaryFile(vaultRoot, diaryFolder, dateStr) {
  const resolvedVault = path.resolve(vaultRoot);
  const rawFolder = String(diaryFolder || "日记").trim().replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(rawFolder)) return null;
  const cleanFolder = rawFolder.replace(/^\/+|\/+$/g, "") || "日记";
  const segments = cleanFolder.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "..")) return null;
  const diaryRoot = path.resolve(resolvedVault, ...segments);
  const relRoot = path.relative(resolvedVault, diaryRoot);
  if (relRoot === ".." || relRoot.startsWith(".." + path.sep) || path.isAbsolute(relRoot)) {
    return null;
  }
  if (isProtectedFreeZonePath(relRoot.replace(/\\/g, "/"))) return null;
  const standardPath = path.join(diaryRoot, dateStr.slice(0, 4), dateStr.slice(5, 7), `${dateStr}.md`);
  if (fs.existsSync(standardPath)) {
    const rel = path.relative(resolvedVault, standardPath).replace(/\\/g, "/");
    if (!isProtectedFreeZonePath(rel)) return standardPath;
  }
  if (!fs.existsSync(diaryRoot)) return null;

  const targetName = `${dateStr}.md`.toLowerCase();
  const matches = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(resolvedVault, full).replace(/\\/g, "/");
      if (isProtectedFreeZonePath(rel)) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase() === targetName) {
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(full).mtimeMs;
        } catch (_) {}
        matches.push({ full, mtimeMs });
      }
    }
  };
  walk(diaryRoot);
  if (!matches.length) return null;
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs || a.full.localeCompare(b.full));
  return matches[0].full;
}

function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const rawVault = String(args.vault || process.env.OBSIDIAN_VAULT_PATH || "").trim();
  if (!rawVault) {
    throw new Error("Missing vault path. Pass --vault <path> or set OBSIDIAN_VAULT_PATH.");
  }
  const vaultRoot = path.resolve(rawVault);
  const dateStr = args.date && dateKeyToDayIndex(args.date) != null ? args.date : formatDateKey(new Date());
  const diaryFolder = args.diaryFolder || readDiaryFolderFromSettings(vaultRoot);

  const todayPath = findDiaryFile(vaultRoot, diaryFolder, dateStr);
  if (!todayPath) {
    return {
      date: dateStr,
      diaryPath: null,
      prevPath: null,
      digest: "",
      items: [],
    };
  }

  const todayContent = fs.readFileSync(todayPath, "utf8");
  const prevDate = shiftDateKey(dateStr, -1);
  const prevPath = prevDate ? findDiaryFile(vaultRoot, diaryFolder, prevDate) : null;
  const prevContent = prevPath ? fs.readFileSync(prevPath, "utf8") : undefined;

  const { items } = collectTodayTodoReminders(todayContent, dateStr, {
    path: todayPath,
    prevDate,
    prevContent,
    prevPath: prevPath || "",
  });

  return {
    date: dateStr,
    diaryPath: todayPath,
    prevPath: prevPath || null,
    digest: formatTodoReminderDigest(items),
    items,
  };
}

if (require.main === module) {
  try {
    const out = runCli();
    process.stdout.write(JSON.stringify(out) + "\n");
  } catch (err) {
    process.stderr.write(String(err && err.stack ? err.stack : err) + "\n");
    process.exit(1);
  }
}

module.exports = { runCli, findDiaryFile, shiftDateKey };
