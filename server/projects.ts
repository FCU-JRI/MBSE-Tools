// 專案儲存：每個專案是一個獨立的 git 儲存庫，模型為 SysML v2 文字檔。
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./engine.ts";
import type { Analysis, Source } from "./engine.ts";
import { GATES } from "./gates.ts";
import { upgradeText } from "./upgrade.ts";
import { defaultSettings, loadFramework, normalizeSettings } from "./framework.ts";
import type { FwSettings } from "./framework.ts";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const HOME_DIR = path.resolve(process.env.JRI_HOME ?? path.join(ROOT, "data"));
export const DATA_DIR = path.join(HOME_DIR, "projects");
const TEMPLATE_DIR = path.join(ROOT, "templates");
export const LIBRARY = path.join(ROOT, "library", "JRI.sysml");

export interface Signoff {
  gate: string;
  subsystem: string | null;
  /** REVOKE：撤回紀錄。原紀錄不刪，另加一筆說明誰在何時撤回哪一筆（revokes = 被撤回那筆的 at） */
  decision: "APPROVE" | "DENY" | "REVOKE";
  revokes?: string;
  by: string;
  role: string;
  comment: string;
  at: string;
  commit: string;
}

export interface Project {
  id: string;
  name: string;
  kind: "annual" | "small";
  createdAt: string;
  gates: string[];
  /** blank 空白、sample 範本（附示範內容）、guided 流程範本（逐步引導，不可跳步） */
  template?: "blank" | "sample" | "guided";
  highPower?: boolean; // 高功率（H 級以上）：TRR／FRR 只有指導老師能核可
  manual: Record<string, boolean>;
  signoffs: Signoff[];
  /** 框架參數（PRJ-05）：只存改過的值，其餘用 framework/jri.json 的預設 */
  settings?: Partial<FwSettings>;
}

export class UserError extends Error {}

const ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const FILE = /^[A-Za-z0-9_\-一-鿿]+\.sysml$/;

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,120}$/;
const BRANCH_DIR = path.join(HOME_DIR, "branches");

/**
 * 專案參照（F-33）：`代號` 是 main，`代號@分支` 是某個分支。分支名稱裡的斜線在參照中寫成 ~
 * （git 不允許分支名稱含 ~，不會混淆），參照才能直接放進網址路徑。
 * 每個分支有自己的工作目錄（git worktree），所以讀寫專案的功能不用另外寫一套就能用在分支上。
 */
export function parseRef(ref: string): { id: string; branch: string | null } {
  const at = ref.indexOf("@");
  const id = at < 0 ? ref : ref.slice(0, at);
  if (!ID.test(id)) throw new UserError("專案代號只能用小寫英數與連字號。");
  if (at < 0) return { id, branch: null };
  const raw = ref.slice(at + 1);
  const branch = raw.replaceAll("~", "/");
  if (!BRANCH.test(raw) || branch === "main" || /\.\.|\/\/|\/$|\.lock$|\/\./.test(branch)) throw new UserError("分支名稱不合法。");
  return { id, branch };
}
export const refOf = (id: string, branch: string | null): string => (branch ? `${id}@${branch.replaceAll("/", "~")}` : id);

export function dirOf(ref: string): string {
  const { id, branch } = parseRef(ref);
  return branch ? path.join(BRANCH_DIR, id, branch.replaceAll("/", "~")) : path.join(DATA_DIR, id);
}
/** 簽核、封存、儲存庫設定是整個專案的事，不能在分支上做。 */
function mainOnly(ref: string, what: string): string {
  if (parseRef(ref).branch) throw new UserError(`${what}只能在 main 進行。`);
  return ref;
}

// 同一個專案（或同一個分支）的修改一次只做一個。每個修改都是「讀檔 → 改 → 寫回 → 提交」，
// 兩個人同時送出時若不排隊，後寫的會蓋掉先寫的，Git 也會因為鎖定而失敗。
const queues = new Map<string, Promise<void>>();
/** 排隊：等前面的做完才輪到自己。回傳的函式用來放行下一個，一定要呼叫。 */
export function lock(ref: string): Promise<() => void> {
  const prev = queues.get(ref) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => { release = r; });
  const tail = prev.then(() => mine);
  queues.set(ref, tail);
  void tail.then(() => { if (queues.get(ref) === tail) queues.delete(ref); });
  return prev.then(() => release);
}

/** 和 git() 相同，但原樣回傳輸出（不去頭尾空白），用來讀檔案內容。 */
export async function gitRaw(dir: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await run("git", args, { cwd: dir, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } });
  return stdout;
}

export async function git(dir: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd: dir, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return stdout.trim();
}

// ───────── 推送到 GitHub：每次提交後在背景推送，不擋住使用者 ─────────
export interface SyncState { remote: string; lastPushAt: string | null; error: string | null; pushing: boolean }
const sync = new Map<string, SyncState>();
const pending = new Map<string, boolean>();

export async function syncState(id: string): Promise<SyncState> {
  const dir = dirOf(id);
  const remote = await git(dir, "remote", "get-url", "origin").catch(() => "");
  const cur = sync.get(dir) ?? { remote, lastPushAt: null, error: null, pushing: false };
  cur.remote = remote;
  sync.set(dir, cur);
  return cur;
}

// 推送因為 GitHub 上有這裡沒有的提交而被拒絕時要做的事（由 versions.ts 登記：接上那些提交再推一次）
let rejected: ((dir: string) => void) | null = null;
export function onPushRejected(fn: (dir: string) => void): void { rejected = fn; }
/** 從工作目錄反推專案參照；不是專案或分支的資料夾回傳 null。 */
export function refOfDir(dir: string): string | null {
  const p = path.relative(DATA_DIR, dir).split(path.sep);
  if (p.length === 1 && ID.test(p[0])) return p[0];
  const b = path.relative(BRANCH_DIR, dir).split(path.sep);
  return b.length === 2 && ID.test(b[0]) && BRANCH.test(b[1]) ? `${b[0]}@${b[1]}` : null;
}

export function pushLater(dir: string): void {
  if (pending.get(dir)) return;
  pending.set(dir, true);
  setTimeout(async () => {
    pending.set(dir, false);
    const remote = await git(dir, "remote", "get-url", "origin").catch(() => "");
    if (!remote) return;
    const st = sync.get(dir) ?? { remote, lastPushAt: null, error: null, pushing: false };
    st.remote = remote; st.pushing = true; sync.set(dir, st);
    try {
      // 分支的工作目錄推自己的分支；基線標籤只跟著 main 推
      const head = await git(dir, "rev-parse", "--abbrev-ref", "HEAD").catch(() => "");
      const branch = head && head !== "HEAD" ? head : "main";
      await run("git", ["push", "--follow-tags", "origin", branch], { cwd: dir, windowsHide: true, timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
      if (branch === "main") await run("git", ["push", "origin", "--tags"], { cwd: dir, windowsHide: true, timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
      st.lastPushAt = new Date().toISOString(); st.error = null;
    } catch (e) {
      const text = String((e as { stderr?: string }).stderr ?? (e as Error).message);
      st.error = text.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
      if (/non-fast-forward|fetch first/.test(text)) rejected?.(dir);
    } finally { st.pushing = false; }
  }, 1500);
}

const REMOTE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/;
export async function setRemote(id: string, url: string): Promise<SyncState> {
  const dir = dirOf(mainOnly(id, "儲存庫設定"));
  await readProject(id);
  const u = url.trim();
  if (u && !REMOTE.test(u)) throw new UserError("儲存庫網址必須是 https://github.com/組織/名稱 的形式。");
  const has = await git(dir, "remote", "get-url", "origin").catch(() => "");
  if (!u) { if (has) await git(dir, "remote", "remove", "origin"); }
  else if (has) await git(dir, "remote", "set-url", "origin", u);
  else await git(dir, "remote", "add", "origin", u);
  sync.delete(dir);
  if (u) pushLater(dir);
  return syncState(id);
}

// ───────── 自動建立 GitHub 儲存庫（F-23）─────────
// 用伺服器帳號已登入的 GitHub CLI（gh auth login）建立。憑證只存在 gh 自己的設定裡，工具不經手。
const GH = process.env.JRI_GH || "gh";
export const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export interface AutoRepo { enabled: boolean; owner: string; visibility: "public" | "private" }
const errText = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).split("\n").map((s) => s.trim()).filter(Boolean).slice(-2).join(" ").slice(0, 300);

/** 在 GitHub 建立 擁有者/專案代號 並設為推送目標。失敗不丟例外，錯誤記在同步狀態，版本畫面會顯示。 */
export async function createRepo(id: string, description: string, opt: AutoRepo): Promise<SyncState> {
  const dir = dirOf(mainOnly(id, "儲存庫設定"));
  await readProject(id);
  try {
    if (!GITHUB_OWNER.test(opt.owner)) throw new Error("管理頁的 GitHub 擁有者名稱不合法。");
    if (await git(dir, "remote", "get-url", "origin").catch(() => "")) throw new Error("這個專案已經設定儲存庫。");
    const { stdout } = await run(GH, ["repo", "create", `${opt.owner}/${id}`, opt.visibility === "private" ? "--private" : "--public", "--description", description.slice(0, 200)],
      { windowsHide: true, timeout: 60_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } });
    const url = stdout.trim().split("\n").pop()?.trim() || `https://github.com/${opt.owner}/${id}`;
    return await setRemote(id, url);
  } catch (e) {
    const st = await syncState(id);
    st.error = `自動建立 GitHub 儲存庫失敗：${errText(e)}`;
    return st;
  }
}

export async function commit(dir: string, author: string, message: string): Promise<string> {
  await git(dir, "add", "-A");
  const status = await git(dir, "status", "--porcelain");
  if (status) {
    const name = author.trim() || "JRI MBSE";
    await git(dir, "-c", `user.name=${name}`, "-c", "user.email=mbse@jri.local", "commit", "-m", message);
    pushLater(dir);
  }
  return git(dir, "rev-parse", "--short", "HEAD");
}

/** 把分析方法（skill）放進專案儲存庫。成員用 Claude Code 開啟儲存庫時會自動載入，不需另外設定。 */
async function syncSkill(dir: string): Promise<void> {
  const src = await fs.readFile(path.join(TEMPLATE_DIR, "skill", "SKILL.md"), "utf8").catch(() => "");
  if (!src) return;
  const target = path.join(dir, ".claude", "skills", "jri-mbse", "SKILL.md");
  if ((await fs.readFile(target, "utf8").catch(() => "")) === src) return;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, src, "utf8");
}

/** 專案儲存庫一律不轉換換行字元：Windows 預設的 autocrlf 會在還原與合併時把檔案改成 CRLF，
 *  造成工作目錄被視為有變更，原始碼位置的計算也會跟著偏移。 */
export async function repoConfig(dir: string): Promise<void> {
  await git(dir, "config", "core.autocrlf", "false");
}

export async function listProjects(): Promise<Project[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const out: Project[] = [];
  for (const d of await fs.readdir(DATA_DIR, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try {
      out.push(await readProject(d.name));
    } catch {
      // 不是專案資料夾就略過
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readProject(id: string): Promise<Project> {
  const raw = await fs.readFile(path.join(dirOf(id), "project.json"), "utf8").catch(() => {
    throw new UserError("找不到這個專案。");
  });
  return JSON.parse(raw) as Project;
}

async function writeProject(ref: string, p: Project): Promise<void> {
  await fs.writeFile(path.join(dirOf(ref), "project.json"), JSON.stringify(p, null, 2) + "\n", "utf8");
}

export async function createProject(input: { id: string; name: string; kind: "annual" | "small"; gates?: string[]; template?: string; author: string }): Promise<Project> {
  const template: Project["template"] = input.template === "blank" || input.template === "guided" ? input.template : "sample";
  const dir = dirOf(mainOnly(input.id, "建立專案"));
  if (!input.name.trim()) throw new UserError("請填專案名稱。");
  if (await fs.stat(dir).catch(() => null)) throw new UserError("這個專案代號已經被使用。");
  const all = GATES.map((g) => g.id);
  const gates = input.kind === "annual" ? all : all.filter((g) => (input.gates ?? []).includes(g));
  if (gates.length === 0) throw new UserError("小型專案至少要保留一個節點。");

  await fs.mkdir(path.join(dir, "model"), { recursive: true });
  await fs.mkdir(path.join(dir, "lib"), { recursive: true });
  await fs.copyFile(path.join(TEMPLATE_DIR, template === "sample" ? "sounding-rocket" : "blank", "model.sysml"), path.join(dir, "model", "model.sysml"));
  await syncSkill(dir);
  await fs.copyFile(LIBRARY, path.join(dir, "lib", "JRI.sysml"));
  await fs.copyFile(path.join(TEMPLATE_DIR, "CLAUDE.md"), path.join(dir, "CLAUDE.md")).catch(() => {});
  const project: Project = { id: input.id, name: input.name.trim(), kind: input.kind, template, createdAt: new Date().toISOString(), gates, manual: {}, signoffs: [] };
  await writeProject(input.id, project);
  await git(dir, "init", "-b", "main");
  await repoConfig(dir);
  await commit(dir, input.author, `建立專案：${project.name}`);
  return project;
}

/** 改專案名稱、類型、節點。代號是儲存庫名稱，不能改。已有簽核紀錄的節點不能移除（紀錄不刪）。 */
export async function updateProject(ref: string, input: { name?: unknown; kind?: unknown; gates?: unknown; settings?: unknown; author: string }): Promise<Project> {
  const p0 = await readProject(ref);
  // 框架參數（PRJ-05）：檢查後只存跟預設不同的值
  let p = p0, settingsNote = "";
  if (input.settings !== undefined) {
    const f = loadFramework();
    const def = defaultSettings(f, p0.template);
    let next: FwSettings;
    try { next = normalizeSettings(f, { ...def, ...p0.settings, owners: { ...(p0.settings?.owners ?? {}) } } as FwSettings, input.settings); }
    catch (e) { throw new UserError((e as Error).message); }
    const diff: Partial<FwSettings> = {};
    for (const k of Object.keys(next) as (keyof FwSettings)[]) if (k !== "owners" && next[k] !== def[k]) (diff as Record<string, unknown>)[k] = next[k];
    if (Object.keys(next.owners).length) diff.owners = next.owners;
    if (JSON.stringify(diff) !== JSON.stringify(p0.settings ?? {})) { p = { ...p0, settings: diff }; settingsNote = "框架參數"; }
  }
  const name = input.name === undefined ? p.name : String(input.name).trim().slice(0, 80);
  if (!name) throw new UserError("請填專案名稱。");
  const kind = input.kind === undefined ? p.kind : input.kind;
  if (kind !== "annual" && kind !== "small") throw new UserError("專案類型只能是年度專案或小型專案。");
  const all = GATES.map((g) => g.id);
  let gates: string[];
  if (kind === "annual") gates = all;
  else {
    const want = input.gates === undefined ? p.gates : input.gates;
    if (!Array.isArray(want)) throw new UserError("節點格式不正確。");
    const bad = want.find((g) => !all.includes(String(g)));
    if (bad !== undefined) throw new UserError(`沒有「${String(bad)}」這個節點。`);
    gates = all.filter((g) => want.includes(g));
  }
  if (gates.length === 0) throw new UserError("至少要保留一個節點。");
  const dropped = p.gates.filter((g) => !gates.includes(g));
  const locked = dropped.filter((g) => p.signoffs.some((s) => s.gate === g));
  if (locked.length > 0) throw new UserError(`節點 ${locked.map((g) => g.toUpperCase()).join("、")} 已有簽核紀錄，不能移除。`);
  if (name === p.name && kind === p.kind && gates.join() === p.gates.join() && !settingsNote) return p;
  const next: Project = { ...p, name, kind, gates };
  await writeProject(ref, next);
  const parts = [name !== p.name && `名稱 → ${name}`, kind !== p.kind && `類型 → ${kind === "annual" ? "年度專案" : "小型專案"}`, gates.join() !== p.gates.join() && `節點 → ${gates.join("、")}`, settingsNote].filter(Boolean);
  await commit(dirOf(ref), input.author, `更新專案設定：${parts.join("；")}`);
  return next;
}

export async function listFiles(id: string): Promise<string[]> {
  const names = await fs.readdir(path.join(dirOf(id), "model"));
  return names.filter((n) => n.endsWith(".sysml") && !SHARED_FILE.test(n) && n !== "JRI.sysml").sort();
}

export async function readFile(id: string, file: string): Promise<string> {
  if (!FILE.test(file)) throw new UserError("檔名不合法。");
  return fs.readFile(path.join(dirOf(id), "model", file), "utf8");
}

const SHARED_DIR = path.join(HOME_DIR, "shared");
export const SHARED_FILE = /^shared-[a-z0-9-]{1,40}\.sysml$/;

export async function listShared(): Promise<string[]> {
  const names = await fs.readdir(SHARED_DIR).catch(() => [] as string[]);
  return names.filter((n) => SHARED_FILE.test(n)).sort();
}
export async function readShared(file: string): Promise<string> {
  if (!SHARED_FILE.test(file)) throw new UserError("共用元件庫的檔名必須是 shared-名稱.sysml（小寫英數與連字號）。");
  return upgradeText(await fs.readFile(path.join(SHARED_DIR, file), "utf8").catch(() => ""));
}
/** 共用元件庫存檔前，連同元模型庫一起解析；有錯誤不寫入。 */
export async function saveShared(file: string, content: string): Promise<{ saved: boolean; analysis: Analysis }> {
  if (!SHARED_FILE.test(file)) throw new UserError("共用元件庫的檔名必須是 shared-名稱.sysml（小寫英數與連字號）。");
  const others: Source[] = [];
  for (const f of await listShared()) if (f !== file) others.push([f, await readShared(f)]);
  const analysis = await analyze([["JRI.sysml", await fs.readFile(LIBRARY, "utf8")], ...others, [file, upgradeText(content)]], [...others.map(([n]) => n), file]);
  if (!analysis.ok) return { saved: false, analysis };
  await fs.mkdir(SHARED_DIR, { recursive: true });
  await fs.writeFile(path.join(SHARED_DIR, file), upgradeText(content), "utf8");
  return { saved: true, analysis };
}

export async function sources(id: string, override?: { file: string; content: string } | Map<string, string>): Promise<Source[]> {
  // 一次改好幾個檔案（例如性能量度的舊格式轉換）時傳 Map：檔名 → 內容
  const over = override instanceof Map ? override : new Map(override ? [[override.file, override.content]] : []);
  const dir = dirOf(id);
  await readProject(id); // 專案不存在就到此為止，不要在下面替它建出空資料夾
// 元模型庫以工具內的版本為準；專案內的副本（給 Claude 與離線閱讀用）不同時就更新，隨下一次儲存提交
  const lib = await fs.readFile(LIBRARY, "utf8");
  const copy = path.join(dir, "lib", "JRI.sysml");
  if ((await fs.readFile(copy, "utf8").catch(() => "")) !== lib) await fs.writeFile(copy, lib, "utf8").catch(() => {});
  await syncSkill(dir).catch(() => {});
  const out: Source[] = [["JRI.sysml", lib]];
  // 共用元件庫：所有專案都看得到，副本放進專案的 lib/ 讓儲存庫自給自足
  for (const f of await listShared()) {
    const text = await readShared(f);
    out.push([f, text]);
    if ((await fs.readFile(path.join(dir, "lib", f), "utf8").catch(() => "")) !== text) await fs.writeFile(path.join(dir, "lib", f), text, "utf8").catch(() => {});
  }
  const files = await listFiles(id);
  for (const f of over.keys()) if (!files.includes(f)) files.push(f);
  for (const f of files) {
    if (over.has(f)) { out.push([f, upgradeText(over.get(f)!)]); continue; }
    // 舊寫法（#derive dependency 等）轉成標準庫的寫法並寫回檔案，隨下一次儲存提交（F-36）
    const text = await fs.readFile(path.join(dir, "model", f), "utf8");
    const next = upgradeText(text);
    if (next !== text) await fs.writeFile(path.join(dir, "model", f), next, "utf8").catch(() => {});
    out.push([f, next]);
  }
  return out;
}

export async function analyzeProject(id: string, override?: { file: string; content: string } | Map<string, string>): Promise<Analysis> {
  return analyze(await sources(id, override), await listShared());
}

/** 儲存前先解析；有錯誤就不寫入，回傳診斷讓使用者修正。 */
export async function saveFile(id: string, file: string, content: string, author: string, message: string): Promise<{ saved: boolean; analysis: Analysis; commit?: string }> {
  if (!FILE.test(file) || SHARED_FILE.test(file) || file === "JRI.sysml") throw new UserError("檔名不合法。");
  content = upgradeText(content); // 手寫的舊寫法照樣收，存成標準庫的寫法
  const analysis = await analyzeProject(id, { file, content });
  if (!analysis.ok) return { saved: false, analysis };
  const dir = dirOf(id);
  await fs.writeFile(path.join(dir, "model", file), content, "utf8");
  const sha = await commit(dir, author, message || `更新 ${file}`);
  return { saved: true, analysis, commit: sha };
}

/** 一次存好幾個檔案，只提交一次（復原一步就整個回去）。先解析，有錯誤就全部不寫。 */
export async function saveFiles(id: string, changes: Map<string, string>, author: string, message: string): Promise<{ saved: boolean; analysis: Analysis; commit?: string }> {
  for (const file of changes.keys()) if (!FILE.test(file) || SHARED_FILE.test(file) || file === "JRI.sysml") throw new UserError("檔名不合法。");
  const next = new Map([...changes].map(([f, c]) => [f, upgradeText(c)]));
  const analysis = await analyzeProject(id, next);
  if (!analysis.ok) return { saved: false, analysis };
  const dir = dirOf(id);
  for (const [file, content] of next) await fs.writeFile(path.join(dir, "model", file), content, "utf8");
  const sha = await commit(dir, author, message);
  return { saved: true, analysis, commit: sha };
}

export async function setManual(id: string, key: string, done: boolean, author: string): Promise<Project> {
  const p = await readProject(id);
  p.manual[key] = done;
  await writeProject(id, p);
  await commit(dirOf(id), author, `${done ? "確認" : "取消確認"}檢查項目 ${key}`);
  return p;
}

export async function signoff(id: string, input: Omit<Signoff, "at" | "commit">): Promise<Project> {
  const p = await readProject(mainOnly(id, "節點簽核"));
  if (!p.gates.includes(input.gate)) throw new UserError("這個專案沒有此節點。");
  if (!input.by.trim()) throw new UserError("請填簽核人姓名。");
  const dir = dirOf(id);
  const head = await git(dir, "rev-parse", "--short", "HEAD");
  p.signoffs.push({ ...input, at: new Date().toISOString(), commit: head });
  await writeProject(id, p);
  await commit(dir, input.by, `${input.gate.toUpperCase()}${input.subsystem ? `（${input.subsystem}）` : ""} 簽核：${input.decision}`);
  if (input.decision === "APPROVE") {
    // 節點通過時打標籤作為基線
    const tag = `baseline/${input.gate}${input.subsystem ? "-" + Buffer.from(input.subsystem).toString("hex").slice(0, 12) : ""}-${Date.now()}`;
    await git(dir, "tag", tag);
    pushLater(dir);
  }
  return p;
}

/**
 * 撤回簽核：按錯時用。不刪原紀錄，另加一筆 REVOKE，記下誰、何時、撤回哪一筆。
 * 只能撤回同一節點（與次系統）最新一筆、尚未撤回的簽核；核可時打的基線標籤保留在版本紀錄裡。
 */
export async function revokeSignoff(id: string, at: string, input: { by: string; role: string; comment: string }): Promise<{ project: Project; revoked: Signoff }> {
  const p = await readProject(mainOnly(id, "撤回簽核"));
  const target = p.signoffs.find((s) => s.at === at && s.decision !== "REVOKE");
  if (!target) throw new UserError("找不到這筆簽核。");
  const revoked = new Set(p.signoffs.filter((s) => s.decision === "REVOKE").map((s) => s.revokes));
  if (revoked.has(target.at)) throw new UserError("這筆簽核已經撤回過了。");
  const latest = [...p.signoffs].reverse().find((s) => s.gate === target.gate && (s.subsystem ?? null) === (target.subsystem ?? null) && s.decision !== "REVOKE" && !revoked.has(s.at));
  if (latest !== target) throw new UserError("只能撤回這個節點最新一筆、尚未撤回的簽核。");
  if (!input.by.trim()) throw new UserError("請填撤回人姓名。");
  const dir = dirOf(id);
  const head = await git(dir, "rev-parse", "--short", "HEAD");
  p.signoffs.push({ gate: target.gate, subsystem: target.subsystem, decision: "REVOKE", revokes: target.at, by: input.by, role: input.role, comment: input.comment.trim().slice(0, 200), at: new Date().toISOString(), commit: head });
  await writeProject(id, p);
  await commit(dir, input.by, `${target.gate.toUpperCase()}${target.subsystem ? `（${target.subsystem}）` : ""} 撤回簽核：${target.decision}（${target.by}，${target.at}）`);
  return { project: p, revoked: target };
}

export async function history(id: string): Promise<{ commit: string; author: string; date: string; message: string }[]> {
  const out = await git(dirOf(id), "log", "-n", "100", "--pretty=format:%h%x09%an%x09%aI%x09%s");
  return out.split("\n").filter(Boolean).map((l) => {
    const [c, author, date, ...m] = l.split("\t");
    return { commit: c, author, date, message: m.join("\t") };
  });
}

/** w、h 只有套件用：套件在圖上是一個可調大小的框。 */
export type Layout = Record<string, Record<string, { x: number; y: number; w?: number; h?: number }>>;

/**
 * 元素搬進或搬出套件後，它（與它裡面的東西）的識別碼會跟著完整名稱改變。
 * 把版面與自訂圖裡的舊識別碼換成新的，位置與成員才不會遺失。pairs：[舊, 新]，id 與完整名稱都可以。
 */
export async function remapIds(id: string, pairs: [string, string][], qnames: [string, string][]): Promise<void> {
  if (pairs.length === 0) return;
  await locked(id, () => remap(id, pairs, qnames));
}
async function remap(id: string, pairs: [string, string][], qnames: [string, string][]): Promise<void> {
  const swap = (s: string, list: [string, string][], sep: string) => {
    for (const [a, b] of list) { if (s === a) return b; if (s.startsWith(a + sep)) return b + s.slice(a.length); }
    return s;
  };
  // 工具框的代號裡也有元素的識別碼：〔表〕方案比較（方案）、設計示意（風險）
  const node = (s: string) => { const m = s.match(/^(tool:(?:trade|it):)(.*)$/s); return m ? m[1] + swap(m[2], pairs, "__") : swap(s, pairs, "__"); };
  // p: 是層級圖（系統、次系統、元件那一層），和舊圖一樣用完整名稱
  const diagram = (s: string) => { const m = s.match(/^(ibd|stm|act|p):(.*)$/s); return m ? `${m[1]}:${swap(m[2], qnames, "::")}` : s; };
  const layout = await readLayout(id);
  const nextLayout: Layout = {};
  for (const [d, nodes] of Object.entries(layout)) nextLayout[diagram(d)] = Object.fromEntries(Object.entries(nodes).map(([n, p]) => [node(n), p]));
  await fs.writeFile(path.join(dirOf(id), "layout.json"), JSON.stringify(nextLayout, null, 1) + "\n", "utf8");
  // 直接改原本的檔案內容，不經過 cleanDiagrams：只換識別碼，其他一律原樣保留
  const dg = await rawDiagrams(id);
  const next = { ...dg, custom: dg.custom.map((c) => (Array.isArray(c?.members) ? { ...c, members: c.members.map((m) => (typeof m === "string" ? node(m) : m)) } : c)), notes: Object.fromEntries(Object.entries(dg.notes).map(([d, list]) => [diagram(d), list])) };
  await writeRawDiagrams(id, next);
}

/** 同一個專案的版面與標註一次只改一份：兩個人同時存不同的圖，才不會讀到對方寫到一半的檔案或蓋掉對方 */
const busyFiles = new Map<string, Promise<unknown>>();
export function locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const run = (busyFiles.get(id) ?? Promise.resolve()).then(fn, fn);
  const done = run.then(() => undefined, () => undefined);
  busyFiles.set(id, done);
  void done.then(() => { if (busyFiles.get(id) === done) busyFiles.delete(id); });
  return run;
}

export async function readLayout(id: string): Promise<Layout> {
  const raw = await fs.readFile(path.join(dirOf(id), "layout.json"), "utf8").catch(() => "{}");
  try { return JSON.parse(raw) as Layout; } catch { return {}; }
}

export async function writeLayout(id: string, layout: Layout): Promise<void> {
  await readProject(id);
  const clean: Layout = {};
  for (const [diagram, nodes] of Object.entries(layout ?? {})) {
    if (typeof nodes !== "object" || nodes === null) continue;
    clean[diagram] = {};
    for (const [node, pos] of Object.entries(nodes)) {
      if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) continue;
      clean[diagram][node] = { x: Math.round(pos.x), y: Math.round(pos.y) };
      if (Number.isFinite(pos.w) && Number.isFinite(pos.h)) Object.assign(clean[diagram][node], { w: Math.min(8000, Math.max(96, Math.round(pos.w as number))), h: Math.min(8000, Math.max(64, Math.round(pos.h as number))) });
    }
  }
  await fs.writeFile(path.join(dirOf(id), "layout.json"), JSON.stringify(clean, null, 1) + "\n", "utf8");
}

/** 自訂圖與圖上的標註。自訂圖只記錄「放了哪些模型項目」；標註（註解、外框、文字）只是說明，不進模型。 */
export interface Annotation { id: string; type: "note" | "frame" | "text"; x: number; y: number; w: number; h: number; text: string }
export interface Diagrams { custom: { id: string; title: string; members: string[] }[]; notes: Record<string, Annotation[]> }

export async function readDiagrams(id: string): Promise<Diagrams> {
  const raw = await fs.readFile(path.join(dirOf(id), "diagrams.json"), "utf8").catch(() => "{}");
  try { return cleanDiagrams(JSON.parse(raw)); } catch { return { custom: [], notes: {} }; }
}

type RawDiagrams = { custom: ({ id?: unknown; members?: unknown[] } & Record<string, unknown>)[]; notes: Record<string, unknown> } & Record<string, unknown>;
/** 檔案裡的原始內容，不整理也不丟掉任何東西。檔案存在但讀不懂就報錯，不當成空的，免得存檔時把內容洗掉。 */
async function rawDiagrams(id: string): Promise<RawDiagrams> {
  const text = await fs.readFile(path.join(dirOf(id), "diagrams.json"), "utf8").catch((e) => { if ((e as NodeJS.ErrnoException).code === "ENOENT") return "{}"; throw e; });
  let v: Record<string, unknown> | null = null;
  try { v = JSON.parse(text) as Record<string, unknown> | null; } catch { /* 下面一起報錯 */ }
  const obj = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x);
  if (!v || !obj(v) || (v.custom !== undefined && !Array.isArray(v.custom)) || (v.notes !== undefined && !obj(v.notes))) throw new UserError("diagrams.json 的內容讀不懂，沒有儲存。請到版本紀錄把它換回上一版。");
  return { ...v, custom: (v.custom ?? []) as RawDiagrams["custom"], notes: (v.notes ?? {}) as Record<string, unknown> };
}
const writeRawDiagrams = (id: string, d: RawDiagrams) => fs.writeFile(path.join(dirOf(id), "diagrams.json"), JSON.stringify(d, null, 1) + "\n", "utf8");

/**
 * 只改一張圖的標註（notes），或一張自訂圖（custom；remove＝刪除），其他內容原封不動。
 * 超過上限就拒絕並說明原因，不會像整份寫入（PUT）那樣默默丟掉。
 */
export async function patchDiagrams(id: string, input: unknown): Promise<void> {
  await readProject(id);
  const body = (input ?? {}) as { notes?: { diagram?: unknown; list?: unknown }; custom?: { id?: unknown; title?: unknown; members?: unknown; remove?: unknown } };
  if (!!body.notes === !!body.custom) throw new UserError("一次只能存一張圖的標註或一張自訂圖。");
  await locked(id, async () => {
    const raw = await rawDiagrams(id);
    if (body.notes) {
      const key = String(body.notes.diagram ?? ""), list = body.notes.list;
      if (!key) throw new UserError("沒有指定是哪一張圖。");
      if (key.length > 400) throw new UserError("這張圖的名稱（含套件）太長，超過 400 個字，標註存不進去。請縮短名稱。");
      if (!Array.isArray(list)) throw new UserError("標註的格式不正確，沒有儲存。");
      if (list.length > 200) throw new UserError("一張圖最多 200 則標註，沒有儲存。");
      const had = Object.hasOwn(raw.notes, key);
      if (list.length && !had && Object.keys(raw.notes).length >= 200) throw new UserError("最多只能有 200 張圖放標註，沒有儲存。");
      for (const n of list as Annotation[]) {
        if (typeof n?.text === "string" && n.text.length > 500) throw new UserError("一則標註最多 500 個字，沒有儲存。");
        if (Number(n?.w) > 4000 || Number(n?.h) > 4000 || Math.abs(Number(n?.x)) > 100000 || Math.abs(Number(n?.y)) > 100000) throw new UserError("標註太大（寬、高上限 4000）或離原點太遠，沒有儲存。");
      }
      const clean = cleanDiagrams({ notes: { k: list } }).notes.k ?? [];
      if (clean.length !== list.length) throw new UserError("有標註的格式不正確或代號重複，沒有儲存。");
      // defineProperty：圖的名稱剛好是 __proto__ 也照樣存成一般的鍵
      if (clean.length) Object.defineProperty(raw.notes, key, { value: clean, enumerable: true, configurable: true, writable: true }); else delete raw.notes[key];
    } else {
      const c = body.custom!, cid = String(c.id ?? ""), at = raw.custom.findIndex((x) => x?.id === cid);
      if (!/^custom:[A-Za-z0-9_-]{1,32}$/.test(cid)) throw new UserError("自訂圖的代號不正確，沒有儲存。");
      if (c.remove === true) { if (at >= 0) raw.custom.splice(at, 1); }
      else {
        if (at < 0 && raw.custom.length >= 50) throw new UserError("最多 50 張自訂圖，沒有儲存。請先刪除不用的。");
        if (typeof c.title !== "string" || c.title.length > 60) throw new UserError("自訂圖的名稱最多 60 個字，沒有儲存。");
        if (!Array.isArray(c.members) || c.members.some((m) => typeof m !== "string")) throw new UserError("自訂圖的項目格式不正確，沒有儲存。");
        const members = [...new Set(c.members as string[])];
        if (members.length > 500) throw new UserError("一張自訂圖最多 500 個項目，沒有儲存。");
        if (members.some((m) => m.length > 400)) throw new UserError("有項目的名稱（含套件）太長，放不進自訂圖，沒有儲存。請縮短名稱。");
        const next = { ...(at >= 0 ? raw.custom[at] : {}), id: cid, title: c.title.trim() || "自訂圖", members };
        if (at >= 0) raw.custom[at] = next; else raw.custom.push(next);
      }
    }
    await writeRawDiagrams(id, raw);
  });
}

function cleanDiagrams(input: unknown): Diagrams {
  const src = (input ?? {}) as { custom?: unknown; notes?: unknown };
  const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
  const num = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
  const out: Diagrams = { custom: [], notes: {} };
  const seen = new Set<string>();
  for (const c of Array.isArray(src.custom) ? src.custom.slice(0, 50) : []) {
    const cid = str(c?.id, 40);
    if (!/^custom:[A-Za-z0-9_-]{1,32}$/.test(cid) || seen.has(cid)) continue;
    seen.add(cid);
    const members = Array.isArray(c?.members) ? [...new Set<string>(c.members.filter((m: unknown) => typeof m === "string" && m.length <= 400))].slice(0, 500) : [];
    out.custom.push({ id: cid, title: str(c?.title, 60).trim() || "自訂圖", members });
  }
  if (src.notes && typeof src.notes === "object") {
    for (const [diagram, list] of Object.entries(src.notes as Record<string, unknown>).slice(0, 200)) {
      if (diagram.length > 400 || !Array.isArray(list)) continue;
      const ids = new Set<string>();
      const clean: Annotation[] = [];
      for (const n of list.slice(0, 200)) {
        const nid = str(n?.id, 40);
        if (!/^note:[A-Za-z0-9_-]{1,32}$/.test(nid) || ids.has(nid)) continue;
        if (n?.type !== "note" && n?.type !== "frame" && n?.type !== "text") continue;
        ids.add(nid);
        clean.push({ id: nid, type: n.type, x: num(n.x, -100000, 100000), y: num(n.y, -100000, 100000), w: num(n.w, 48, 4000), h: num(n.h, 24, 4000), text: str(n.text, 500) });
      }
      if (clean.length > 0) out.notes[diagram] = clean;
    }
  }
  return out;
}

export async function writeDiagrams(id: string, input: unknown): Promise<Diagrams> {
  await readProject(id);
  const clean = cleanDiagrams(input);
  await locked(id, () => fs.writeFile(path.join(dirOf(id), "diagrams.json"), JSON.stringify(clean, null, 1) + "\n", "utf8"));
  return clean;
}

/** 封存專案：整個資料夾移到 archive，不真的刪除。必須輸入專案名稱確認。 */
export async function archiveProject(id: string, confirmName: string): Promise<string> {
  const p = await readProject(mainOnly(id, "封存專案"));
  if (confirmName.trim() !== p.name) throw new UserError("輸入的專案名稱不符，未封存。");
  // 分支的工作目錄不跟著封存：還沒提交的變更先存進分支，再收掉。分支本身留在儲存庫裡
  const opened = path.join(BRANCH_DIR, id);
  for (const d of await fs.readdir(opened).catch(() => [] as string[])) await commit(path.join(opened, d), "JRI MBSE", "封存前儲存未提交的變更").catch(() => "");
  await fs.rm(opened, { recursive: true, force: true });
  await git(dirOf(id), "worktree", "prune").catch(() => "");
  const archive = path.join(HOME_DIR, "archive");
  await fs.mkdir(archive, { recursive: true });
  const target = path.join(archive, `${id}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await fs.rename(dirOf(id), target);
  return target;
}

// ───────── 復原與重做 ─────────
// 每一次對模型的修改都是一次提交。復原＝把 model/ 換回上一步的內容再提交一次，重做＝換回下一步。
// 歷史本身不會被改寫；走到哪一步記在 git 資料夾裡的 jri-undo.json（不進版本紀錄）。分支的工作目錄各有一份。
interface Hist { tip: string; snaps: string[]; pos: number }
const HIST_MAX = 200;
const histFile = async (dir: string) => path.join(await git(dir, "rev-parse", "--absolute-git-dir"), "jri-undo.json");
const lastModelCommit = (dir: string) => git(dir, "log", "-1", "--first-parent", "--pretty=%H", "HEAD", "--", "model").catch(() => "");

async function loadHist(dir: string): Promise<Hist> {
  const tip = await lastModelCommit(dir);
  let h: Hist | null = null;
  try { h = JSON.parse(await fs.readFile(await histFile(dir), "utf8")) as Hist; } catch { /* 還沒有紀錄 */ }
  if (h && h.tip === tip && h.snaps?.[h.pos]) return h;
  const list = async (...range: string[]) => (await git(dir, "log", "--first-parent", "--reverse", "--pretty=%H", ...range, "--", "model").catch(() => "")).split("\n").filter(Boolean);
  let snaps: string[];
  if (h && h.snaps?.[h.pos] && await git(dir, "merge-base", "--is-ancestor", h.tip, "HEAD").then(() => true, () => false)) {
    // 復原之後又做了新的修改：丟掉可以重做的部分，接上新的步驟
    snaps = [...h.snaps.slice(0, h.pos + 1), ...(await list(`${h.tip}..HEAD`))];
  } else snaps = await list("-n", String(HIST_MAX), "HEAD");
  snaps = snaps.slice(-HIST_MAX);
  const next = { tip, snaps, pos: snaps.length - 1 };
  await fs.writeFile(await histFile(dir), JSON.stringify(next), "utf8").catch(() => undefined);
  return next;
}

/** 目前能不能復原、重做。 */
export async function historyState(id: string): Promise<{ undo: boolean; redo: boolean }> {
  const h = await loadHist(dirOf(id)).catch(() => null);
  return { undo: !!h && h.pos > 0, redo: !!h && h.pos < h.snaps.length - 1 };
}

/** 復原（step = -1）或重做（step = 1）一步。只換 model/ 的內容；簽核、時程等其他資料不受影響。 */
export async function stepHistory(id: string, author: string, step: -1 | 1): Promise<void> {
  const dir = dirOf(id);
  await readProject(id);
  await repoConfig(dir);
  // 先把未提交的變更（例如圖的版面）存起來
  if (await git(dir, "status", "--porcelain")) await commit(dir, author, "儲存圖的版面");
  const h = await loadHist(dir);
  const tree = (rev: string) => git(dir, "rev-parse", `${rev}:model`).catch(() => "");
  const cur = await tree("HEAD");
  let to = h.pos + step;
  while (h.snaps[to] && (await tree(h.snaps[to])) === cur) to += step; // 內容相同的步驟直接跳過
  if (!h.snaps[to]) throw new UserError(step < 0 ? "沒有可以復原的步驟了。" : "沒有可以重做的步驟。");
  const subject = await git(dir, "log", "-1", "--pretty=%s", h.snaps[step < 0 ? to + 1 : to]);
  const putBack = () => git(dir, "restore", "--source=HEAD", "--staged", "--worktree", "--", "model").catch(() => "");
  try { await git(dir, "restore", `--source=${h.snaps[to]}`, "--staged", "--worktree", "--", "model"); }
  catch { await putBack(); throw new UserError("無法回到那一步。"); }
  const a = await analyzeProject(id);
  if (!a.ok) { await putBack(); throw new UserError(`${step < 0 ? "復原" : "重做"}後的模型會有錯誤，已取消。`); }
  // 圖的位置與自訂圖的成員：保留現在的，只把那一步有、現在沒有的補回來（被刪掉又救回來的項目才會回到原位）
  const old = async <T>(file: string, fallback: T): Promise<T> => { try { return JSON.parse(await git(dir, "show", `${h.snaps[to]}:${file}`)) as T; } catch { return fallback; } };
  const ids = new Set(a.elements.map((e) => e.id));
  const oldLayout = await old<Layout>("layout.json", {}), was = new Map((await old<Partial<Diagrams>>("diagrams.json", {})).custom?.map((c) => [c.id, c.members ?? []]) ?? []);
  await locked(id, async () => {
    const layout = await readLayout(id);
    for (const [d, nodes] of Object.entries(oldLayout)) {
      if (typeof nodes !== "object" || nodes === null) continue;
      layout[d] = { ...nodes, ...(layout[d] ?? {}) };
    }
    await writeLayout(id, layout);
    // 只補自訂圖的成員，檔案裡的其他內容原樣保留
    const dg = await rawDiagrams(id);
    for (const c of dg.custom) {
      const list = Array.isArray(c?.members) ? c.members : [], add = (was.get(String(c?.id)) ?? []).filter((m) => ids.has(m) && !list.includes(m));
      if (add.length) c.members = [...list, ...add];
    }
    await writeRawDiagrams(id, dg);
  });
  await commit(dir, author, `${step < 0 ? "復原" : "重做"}：${subject}`.slice(0, 200));
  await fs.writeFile(await histFile(dir), JSON.stringify({ tip: await lastModelCommit(dir), snaps: h.snaps, pos: to }), "utf8");
}
