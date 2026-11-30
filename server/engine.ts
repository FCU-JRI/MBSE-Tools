// SysML v2 解析引擎（OpenSysML）。整個伺服器共用一條連線。
import { connect } from "@openmbee/opensysml";
import { createHash } from "node:crypto";
import { extract } from "./extract.ts";
import type { Extracted } from "./extract.ts";

export interface Diagnostic {
  severity: string;
  message: string;
  file: string;
  line: number;
  column: number;
}

export interface Satisfaction {
  requirement: string;
  subject: string;
  status: string; // holds | fails | undecided
  /** 需求沒有 require constraint：解析器仍會回報 holds，但其實沒有判定任何東西 */
  noConstraint?: true;
}

/** 報告與 Excel 的每條需求判定：沒有 constraint 的 holds 是未判定；有多個滿足者時，有一個不成立就是不成立，有一個未判定就是未判定 */
export function verdictByRequirement(list: Satisfaction[]): Map<string, string> {
  const rank = ["holds", "undecided", "fails"], out = new Map<string, string>();
  for (const s of list) {
    const status = s.noConstraint ? "undecided" : s.status, had = out.get(s.requirement);
    if (had === undefined || rank.indexOf(status) > rank.indexOf(had)) out.set(s.requirement, status);
  }
  return out;
}

/** 一條需求的判定文字鍵：沒有任何判定的需求（沒有滿足者、沒有 constraint，包括只有手動標 verifyStatus 的）是未判定；評分準則等其他類別沒有判定就是空的 */
export const verdictKey = (byReq: Map<string, string>, e: { qualifiedName: string; category: string | null }): string =>
  byReq.get(e.qualifiedName) ?? (/Requirement$/.test(e.category ?? "") ? "undecided" : "");

export interface Analysis extends Extracted {
  ok: boolean;
  diagnostics: Diagnostic[];
  satisfaction: Satisfaction[];
}

export type Source = readonly [name: string, content: string];

export const ROOT_PACKAGE = "Project";
export const LIBRARY_FILE = "JRI.sysml";

let connection: Awaited<ReturnType<typeof connect>> | undefined;
async function conn() {
  connection ??= await connect();
  return connection;
}

/** 供 calc.ts 取值用：與 analyze 共用同一條解析器連線。 */
export const parserConnection = conn;

export async function shutdown(): Promise<void> {
  await connection?.close();
  connection = undefined;
}

/** 解析器的判定用語（holds／violated／fails／undecided…）統一成三種。 */
function normalize(status: string): string {
  if (status === "holds" || status === "satisfied") return "holds";
  if (status === "violated" || status === "fails" || status === "failed") return "fails";
  return "undecided";
}

const cache = new Map<string, Analysis>();

/** 解析一組檔案；語法或語意錯誤會列在 diagnostics，不會丟例外。 */
export async function analyze(sources: readonly Source[], shared: readonly string[] = []): Promise<Analysis> {
  const key = createHash("sha256").update(JSON.stringify([sources, shared])).digest("hex");
  const hit = cache.get(key);
  if (hit) return hit;

  const c = await conn();
  const model = await c.parseSources(sources.map(([n, s]) => [n, s] as const));
  const diagnostics: Diagnostic[] = model.diagnostics.map((d: any) => ({
    severity: String(d.severity ?? "error"),
    message: String(d.message ?? ""),
    file: String(d.file ?? ""),
    line: Number(d.startLine ?? 0),
    column: Number(d.startColumn ?? 0),
  }));
  const ok = !diagnostics.some((d) => d.severity === "error");

  let extracted: Extracted = { elements: [], relations: [] };
  let satisfaction: Satisfaction[] = [];
  if (ok) {
    const json = await model.toApiJson();
    const raw = (JSON.parse(json.content) as any[]).map((e) => e.payload ?? e);
    const sharedSet = new Set(shared);
    const lines = new Map(sources.map(([n, s]) => [n, s.split("\n")]));
    const { constrained, ...ex } = extract(raw, new Set(sources.map(([n]) => n).filter((n) => n !== LIBRARY_FILE && !sharedSet.has(n))), sharedSet,
      // 解析器回報的欄位是 UTF-8 位元組位置，中文字一個字佔三個位元組，不能直接當字串索引
      (file, loc) => Buffer.from(lines.get(file)?.[loc.line - 1] ?? "", "utf8").subarray(Math.max(0, loc.col - 1)).toString("utf8"));
    extracted = ex;
    try {
      const verdicts = await model.verifySatisfaction();
      satisfaction = verdicts.map((v: any) => ({
        requirement: String(v.verdict?.subject?.requirementId ?? ""),
        subject: String(v.verdict?.subject?.instanceTypeId ?? ""),
        status: normalize(String(v.verdict?.status ?? v.verdict?.kind ?? "")),
        ...(constrained.has(String(v.verdict?.subject?.requirementId ?? "")) ? {} : { noConstraint: true as const }),
      }));
    } catch {
      // 判定失敗不影響其餘結果；表格上顯示為未判定。
    }
  }
  const result: Analysis = { ok, diagnostics, satisfaction, ...extracted };
  if (cache.size > 50) cache.clear();
  cache.set(key, result);
  return result;
}
