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
    // 需求的數值條件原文（require constraint { … }，裡面沒有大括號的寫法）：TPM 的門檻與餘裕從細化 MOP 的需求讀（web/src/mop.ts）
    for (const e of ex.elements) {
      if (e.kind !== "RequirementUsage" || !e.line || !e.endLine) continue;
      const m = /require\s+constraint\s*\{([^{}]*)\}/.exec((lines.get(e.file) ?? []).slice(e.line - 1, e.endLine).join("\n"));
      if (m) e.cond = m[1].replace(/\s+/g, " ").trim();
    }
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
