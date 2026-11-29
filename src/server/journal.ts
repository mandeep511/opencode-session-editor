import fs from "node:fs";
import path from "node:path";
import type { Paths } from "./config";
import type { RecoveryReport } from "../shared/types";
import { verifyDatabaseFile } from "./backup";

interface SwapJournal {
  kind: "swap";
  db_path: string;
  old_path: string;
  stage_path: string;
  state: "prepared" | "swapping" | "done";
  started_at: number;
  session_id: string;
}

export function writeSwapJournal(paths: Paths, journal: SwapJournal): string {
  const file = path.join(paths.journalDir, `swap-${journal.started_at}-${process.pid}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(journal, null, 2), "utf8");
  fs.renameSync(tmp, file);
  return file;
}

export function clearJournal(file: string): void {
  try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
}

/**
 * Runs before the database is opened. A swap interrupted between the two
 * renames would otherwise leave OpenCode without a database file.
 */
export function recoverPendingSwap(paths: Paths, expectedDbPath: string): RecoveryReport | null {
  let files: string[] = [];
  try {
    files = fs.readdirSync(paths.journalDir).filter((name) => name.startsWith("swap-") && name.endsWith(".json"));
  } catch {
    return null;
  }

  let report: RecoveryReport | null = null;
  for (const name of files) {
    const file = path.join(paths.journalDir, name);
    let journal: SwapJournal;
    try {
      journal = JSON.parse(fs.readFileSync(file, "utf8")) as SwapJournal;
    } catch {
      clearJournal(file);
      continue;
    }
    if (journal.db_path !== expectedDbPath) continue;
    if (journal.state === "done") {
      clearJournal(file);
      continue;
    }

    const dbExists = fs.existsSync(journal.db_path);
    const oldExists = fs.existsSync(journal.old_path);
    const stageExists = fs.existsSync(journal.stage_path);

    if (!dbExists) {
      if (oldExists) {
        fs.renameSync(journal.old_path, journal.db_path);
        removeSidecars(journal.db_path);
        report = {
          needed: true,
          journal: file,
          state: journal.state,
          recovered: true,
          message: "An interrupted swap was rolled back to the previous database. No data was lost.",
        };
      } else if (stageExists) {
        fs.renameSync(journal.stage_path, journal.db_path);
        removeSidecars(journal.db_path);
        report = {
          needed: true,
          journal: file,
          state: journal.state,
          recovered: true,
          message: "An interrupted swap was completed from the staged database.",
        };
      } else {
        report = {
          needed: true,
          journal: file,
          state: journal.state,
          recovered: false,
          message: "An interrupted swap left no database file. Restore a safety snapshot from the Backups screen.",
        };
      }
      if (report?.recovered) {
        try { fs.rmSync(journal.stage_path, { force: true }); } catch { /* ignore */ }
        clearJournal(file);
      }
      continue;
    }

    const verification = verifyDatabaseFile(journal.db_path);
    if (verification.ok) {
      try { if (oldExists) fs.rmSync(journal.old_path, { force: true }); } catch { /* ignore */ }
      try { if (stageExists) fs.rmSync(journal.stage_path, { force: true }); } catch { /* ignore */ }
      clearJournal(file);
      report = {
        needed: true,
        journal: file,
        state: journal.state,
        recovered: true,
        message: "An interrupted swap left a healthy database in place. Cleanup completed.",
      };
    } else if (oldExists) {
      try { fs.rmSync(journal.db_path, { force: true }); } catch { /* ignore */ }
      fs.renameSync(journal.old_path, journal.db_path);
      removeSidecars(journal.db_path);
      clearJournal(file);
      report = {
        needed: true,
        journal: file,
        state: journal.state,
        recovered: true,
        message: "An interrupted swap left an unhealthy database. The previous database was restored automatically.",
      };
    } else {
      report = {
        needed: true,
        journal: file,
        state: journal.state,
        recovered: false,
        message: `The database failed verification (${verification.detail}) and no previous file was found. Restore a safety snapshot.`,
      };
    }
  }
  return report;
}

export function removeSidecars(dbPath: string): void {
  for (const suffix of ["-wal", "-shm"]) {
    try { fs.rmSync(`${dbPath}${suffix}`, { force: true }); } catch { /* ignore */ }
  }
}
