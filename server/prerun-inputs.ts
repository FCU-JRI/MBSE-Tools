// 預跑結果還算不算數（ANA-12）：記下預跑讀了哪些輸入（只存雜湊），之後拿分支目前的內容重算來比。
// 不比提交編號：送審、留言本身就會產生提交，但不影響預跑結果。
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { FRAMEWORK_FILE } from "./framework.ts";
import { settingsOf } from "./process.ts";
import { dirOf, git, gitRaw, LIBRARY, listShared, readShared, SHARED_FILE } from "./projects.ts";
import type { Project } from "./projects.ts";
import { inputsForCompare, simEnvironment } from "./sim.ts";
import { upgradeText } from "./upgrade.ts";
import { branchRef } from "./versions.ts";
import type { PrerunCheck } from "../web/src/prerun.ts";

/** 預跑的計算規則改變（判定、框架檢查、衝突、質量預算…）時加一，舊結果就會顯示已過期 */
const PRERUN_RULES = 1;
const ROOT = path.resolve(import.meta.dirname, "..");

/** 會影響預跑結果的輸入。簽核、人工確認、任務、成本、版面、討論、送審紀錄、模擬結果與寫回對應都不影響，所以不在這裡。 */
export const INPUT_ZH = {
  model: "模型", library: "元模型庫", shared: "共用元件庫", framework: "框架定義",
  settings: "專案設定（審查節點、FMEA 門檻、最少候選數）", docs: "有沒有登記來源文件",
  sim: "模擬輸入", simEnv: "模擬環境", base: "和 main 比較的起點", merged: "分支是否已合併", tool: "工具的計算規則或解析器版本",
} as const;
type Part = keyof typeof INPUT_ZH;
export type InputParts = Record<Part, string>;
/** seal：把結果和輸入綁在一起。兩份紀錄被逐欄位合併（merge3）後會對不起來，就不能當成有效 */
export interface PrerunInputs { v: 1; parts: InputParts; seal: string }

/** 鍵的順序不影響結果 */
const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(",")}}` : JSON.stringify(v ?? null);
const sha = (v: unknown) => createHash("sha256").update(canon(v)).digest("hex").slice(0, 16);

interface Tree { names: string[]; read: (name: string) => Promise<string> }
/** 某個提交的檔案。讀不到會丟錯，不會當成空的 */
async function treeAt(dir: string, commit: string): Promise<Tree> {
  const names = (await gitRaw(dir, ["ls-tree", "-r", "-z", "--name-only", commit, "--", "model", "project.json", "pm.json", "sim.json"])).split("\0").filter(Boolean);
  return { names, read: (n) => gitRaw(dir, ["show", `${commit}:${n}`]) };
}
/** 工作目錄的檔案：預跑讀的就是這一份 */
async function treeOf(dir: string): Promise<Tree> {
  const model = (await fs.readdir(path.join(dir, "model"))).map((n) => `model/${n}`);
  const data = (await fs.readdir(dir)).filter((n) => ["project.json", "pm.json", "sim.json"].includes(n));
  return { names: [...model, ...data], read: (n) => fs.readFile(path.join(dir, n), "utf8") };
}

async function models(t: Tree, own: boolean): Promise<[string, string][]> {
  const names = t.names.filter((n) => /^model\/[^/]+\.sysml$/.test(n)).map((n) => n.slice(6)).filter((n) => !own || (!SHARED_FILE.test(n) && n !== "JRI.sysml")).sort();
  return Promise.all(names.map(async (n): Promise<[string, string]> => [n, upgradeText(await t.read(`model/${n}`)).trimEnd()]));
}
/** pm.json、sim.json 壞掉或沒有時，預跑當成空的，這裡也一樣 */
async function json(t: Tree, name: string): Promise<any> {
  if (!t.names.includes(name)) return {};
  const raw = await t.read(name);
  try { return JSON.parse(raw) ?? {}; } catch { return {}; }
}

async function collect(dir: string, head: string, t: Tree): Promise<InputParts> {
  const project = JSON.parse(await t.read("project.json")) as Project;
  const s = settingsOf(project), pm = await json(t, "pm.json"), base = await git(dir, "merge-base", "main", head);
  const parser = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")).dependencies["@openmbee/opensysml"];
  return {
    model: sha(await models(t, true)),
    library: sha(await fs.readFile(LIBRARY, "utf8")),
    shared: sha(await Promise.all((await listShared()).map(async (f) => [f, await readShared(f)]))),
    framework: sha(await fs.readFile(FRAMEWORK_FILE, "utf8")),
    settings: sha([project.gates, s.fmeaThreshold, s.minAlternatives]),
    docs: sha((pm.docs?.length ?? 0) > 0),
    sim: sha(inputsForCompare(await json(t, "sim.json"))),
    simEnv: sha(await simEnvironment()),
    base: sha(await models(await treeAt(dir, base), false)),
    merged: sha(Number(await git(dir, "rev-list", "--count", `main..${head}`)) === 0),
    tool: sha([PRERUN_RULES, parser]),
  };
}

/** 預跑會讀到的輸入（分支的工作目錄） */
export async function currentInputs(ref: string): Promise<InputParts> {
  const dir = dirOf(ref);
  return collect(dir, await git(dir, "rev-parse", "HEAD"), await treeOf(dir));
}
export const sameInputs = (a: InputParts, b: InputParts) => canon(a) === canon(b);

type Stored = { inputs?: PrerunInputs } & Record<string, any>;
const sealOf = (pre: Stored, parts: InputParts) => sha([{ ...pre, inputs: undefined }, parts]);
export const sealInputs = (pre: object, parts: InputParts): PrerunInputs => ({ v: 1, parts, seal: sealOf(pre as Stored, parts) });

/** 這次預跑的結果現在還算不算數。分不出來就是 unknown，不會當成有效；只讀取，不改寫紀錄。 */
export async function checkPrerun(id: string, branch: string, pre: object | null): Promise<PrerunCheck | null> {
  if (!pre) return null;
  const unknown = (reason: string): PrerunCheck => ({ state: "unknown", reasons: [reason] });
  const p = pre as Stored, parts = p.inputs?.parts, keys = Object.keys(INPUT_ZH) as Part[];
  if (p.inputs?.v !== 1 || !parts || typeof parts !== "object" || keys.some((k) => typeof parts[k] !== "string")) {
    return unknown(typeof p.inputsNote === "string" ? p.inputsNote : "這筆紀錄沒有記下預跑當時的內容（可能是舊紀錄）");
  }
  if (p.inputs.seal !== sealOf(p, parts)) return unknown("預跑結果和當時的內容對不起來（紀錄可能合併過或被修改）");
  const dir = dirOf(id);
  const commit = String(p.commit ?? "");
  if (!/^[0-9a-f]{4,40}$/.test(commit) || !(await git(dir, "cat-file", "-e", `${commit}^{commit}`).then(() => true, () => false))) return unknown(`找不到預跑當時的提交${commit ? ` ${commit.slice(0, 12)}` : ""}`);
  const head = await branchRef(dir, branch).catch(() => "");
  if (!head) return unknown("找不到這個分支");
  const now = await treeAt(dir, head).then((t) => collect(dir, head, t)).catch(() => null);
  if (!now) return unknown("讀不到分支目前的內容");
  const changed = keys.filter((k) => now[k] !== parts[k]);
  return changed.length ? { state: "expired", reasons: changed.map((k) => INPUT_ZH[k]) } : { state: "current", reasons: [] };
}
