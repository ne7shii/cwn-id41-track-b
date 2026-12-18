/**
 * web/components/buildStamp.ts · ข้อความ build-stamp (DESIGN §7.4 · FR-14) · ใช้ฝั่ง server เท่านั้น
 *   `hw-41b-ra2vua · mock · <git sha 7 ตัว> · <UTC>`   (โหมด GPU ต่อท้าย `· vast:<instance id>`)
 *
 * git sha หาตามลำดับ: env GIT_SHA · GIT_COMMIT · SOURCE_COMMIT · COMMIT_SHA · NEXT_PUBLIC_GIT_SHA
 *   → ไฟล์ GIT_SHA / .git-sha ใน cwd หรือโฟลเดอร์แม่ → โฟลเดอร์ .git ที่ใกล้ที่สุด (HEAD → ref → packed-refs)
 *   → ไม่พบ = "0000000"
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const DEFAULT_TAG = "hw-41b-ra2vua";
export const NO_SHA = "0000000";

const SHA_RE = /^[0-9a-f]{7,40}$/i;

function short(v: string | undefined | null): string | null {
  const s = (v ?? "").trim();
  return SHA_RE.test(s) ? s.slice(0, 7).toLowerCase() : null;
}

function parents(start: string): string[] {
  const out: string[] = [];
  let d = path.resolve(start);
  for (let i = 0; i < 8; i++) {
    out.push(d);
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

function readGitDir(gitDir: string): string | null {
  try {
    const head = readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (!head.startsWith("ref:")) return short(head);
    const ref = head.slice(4).trim();
    const refFile = path.join(gitDir, ref);
    if (existsSync(refFile)) return short(readFileSync(refFile, "utf8"));
    const packed = path.join(gitDir, "packed-refs");
    if (existsSync(packed)) {
      for (const line of readFileSync(packed, "utf8").split("\n")) {
        const [sha, name] = line.trim().split(" ");
        if (name === ref) return short(sha);
      }
    }
  } catch {
    /* อ่านไม่ได้ → ลองที่อื่นต่อ */
  }
  return null;
}

/** หา git sha 7 ตัวจากไฟล์บนดิสก์ */
export function gitShaFromDisk(start = process.cwd()): string | null {
  for (const dir of parents(start)) {
    for (const f of ["GIT_SHA", ".git-sha"]) {
      const p = path.join(dir, f);
      try {
        if (existsSync(p)) {
          const s = short(readFileSync(p, "utf8"));
          if (s) return s;
        }
      } catch {
        /* ข้าม */
      }
    }
    const git = path.join(dir, ".git");
    try {
      if (!existsSync(git)) continue;
      if (statSync(git).isDirectory()) {
        const s = readGitDir(git);
        if (s) return s;
      } else {
        // worktree / submodule: ไฟล์ .git มี "gitdir: <path>"
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, "utf8"));
        if (m) {
          const s = readGitDir(path.resolve(dir, m[1].trim()));
          if (s) return s;
        }
      }
    } catch {
      /* ข้าม */
    }
  }
  return null;
}

let cachedSha: string | null = null;

export function gitSha(env: NodeJS.ProcessEnv = process.env): string {
  for (const k of ["GIT_SHA", "GIT_COMMIT", "SOURCE_COMMIT", "COMMIT_SHA", "NEXT_PUBLIC_GIT_SHA"]) {
    const s = short(env[k]);
    if (s) return s;
  }
  if (cachedSha === null) cachedSha = gitShaFromDisk() ?? NO_SHA;
  return cachedSha;
}

/** เวลา UTC แบบ ISO ไม่มีมิลลิวินาที: 2026-12-18T08:30:12Z */
export function utcStamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19) + "Z";
}

/** สร้างข้อความ build-stamp (pure · ส่ง env/sha/now เข้ามาเพื่อทดสอบได้) */
export function buildStampText(
  env: Record<string, string | undefined> = process.env,
  sha: string = gitSha(env as NodeJS.ProcessEnv),
  now: Date = new Date(),
): string {
  const tag = (env.STUDENT_TAG || DEFAULT_TAG).trim();
  const mode = (env.AI_MODE || "mock").trim();
  const parts = [tag, mode, sha, utcStamp(now)];
  if (mode !== "mock") parts.push(`vast:${(env.VAST_INSTANCE_ID || "").trim() || "-"}`);
  return parts.join(" · ");
}
