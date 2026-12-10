// MOE、MOP、需求、TPM 各自是不同的東西（Mars 2026-12-10，依 NASA SP-2016-6105 Rev2 §4.1.1.2.6、§4.2.1.2.5）。前後端共用，沒有依賴任何套件。
// - MOE：任務定義層的成功判準（requirement … : MOE）。
// - MOP：所屬結構上可以量的性能特性（#mop attribute），往上用「追溯」追到 MOE，或經過上一層的 MOP。
// - 需求：某個 MOP 的門檻，用「細化」指到它所量的 MOP，數值條件直接引用那個屬性。
// - TPM：MOP 上的 #tpm 標記；各審查節點的值在 @TpmTrend，門檻與餘裕取自細化這個 MOP 的需求。

export interface MEl {
  id: string; kind: string; category: string | null; name: string; shortName: string | null; owner: string | null;
  qualifiedName: string; tags: string[]; attrs: Record<string, string>; shared?: boolean; cond?: string; constrained?: true;
}
export interface MRel { kind: string; from: string; to: string }

/** 新寫法的 MOP：#mop 標在屬性上 */
export const isMop = (e: MEl | undefined): boolean => !!e && e.category === "MOP" && e.kind === "AttributeUsage";
/** 舊格式的 MOP：寫成需求（requirement … : MOP）。只讀、可轉換 */
export const isLegacyMop = (e: MEl | undefined): boolean => !!e && e.category === "MOP" && e.kind === "RequirementUsage";
export const isTpm = (e: MEl): boolean => e.tags.includes("TPM");
/** 舊格式的 TPM：#tpm 標在不是 MOP 的屬性上 */
export const isLegacyTpm = (e: MEl): boolean => isTpm(e) && e.kind === "AttributeUsage" && !isMop(e);
export const isMoe = (e: MEl | undefined): boolean => !!e && e.category === "MOE" && e.kind === "RequirementUsage";
/** 四種需求（任務、系統、次系統、元件） */
export const isReq = (e: MEl | undefined): boolean => !!e && e.kind === "RequirementUsage" && /^(Mission|System|Subsystem|Component)Requirement$/.test(e.category ?? "");
/** MOP 往上連（到 MOE 或上一層 MOP）的關係種類：寫的時候用追溯（Mars 2026-12-10），讀的時候細化也算（之前的寫法） */
export const UP_KINDS = ["refine", "trace"];

/** 屬性名稱的寫法：識別字照寫，其他（中文等）加單引號 */
export const attrRef = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`);

export interface MopGraph {
  /** MOP 直接往上連到的 MOE 或 MOP */
  up: (mop: MEl) => MEl[];
  /** MOP 追得到的 MOE（直接，或經過上一層的 MOP） */
  moesOf: (mop: MEl) => MEl[];
  /** 追到這個 MOE 的 MOP（直接或間接） */
  mopsOf: (moe: MEl) => MEl[];
  /** 直接往上連到這個 MOP 的下一層 MOP */
  below: (mop: MEl) => MEl[];
  /** 細化這個 MOP 的需求（量它的需求） */
  reqsOf: (mop: MEl) => MEl[];
  /** 需求所量的 MOP */
  measured: (req: MEl) => MEl[];
}

export function mopGraph(elements: readonly MEl[], relations: readonly MRel[]): MopGraph {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const upOf = new Map<string, MEl[]>(), belowOf = new Map<string, MEl[]>(), reqs = new Map<string, MEl[]>(), meas = new Map<string, MEl[]>();
  const push = (m: Map<string, MEl[]>, k: string, v: MEl) => { const l = m.get(k) ?? []; if (!l.includes(v)) l.push(v); m.set(k, l); };
  for (const r of relations) {
    const from = byId.get(r.from), to = byId.get(r.to);
    if (!from || !to) continue;
    if (isMop(from) && UP_KINDS.includes(r.kind) && (isMoe(to) || isMop(to)) && from.id !== to.id) { push(upOf, from.id, to); if (isMop(to)) push(belowOf, to.id, from); }
    if (r.kind === "refine" && isReq(from) && isMop(to)) { push(reqs, to.id, from); push(meas, from.id, to); }
  }
  const moes = new Map<string, MEl[]>();
  const moesOf = (mop: MEl): MEl[] => {
    const hit = moes.get(mop.id);
    if (hit) return hit;
    const out: MEl[] = [], seen = new Set([mop.id]), queue = [mop];
    while (queue.length) for (const u of upOf.get(queue.shift()!.id) ?? []) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      if (isMoe(u)) out.push(u); else queue.push(u);
    }
    moes.set(mop.id, out);
    return out;
  };
  const mops = elements.filter(isMop);
  return {
    up: (m) => upOf.get(m.id) ?? [],
    moesOf,
    mopsOf: (moe) => mops.filter((m) => moesOf(m).some((x) => x.id === moe.id)),
    below: (m) => belowOf.get(m.id) ?? [],
    reqsOf: (m) => reqs.get(m.id) ?? [],
    measured: (r) => meas.get(r.id) ?? [],
  };
}

export interface Term { op: string; value: number; unit: string; text: string }
const unq = (s: string) => s.trim().replace(/^'(.*)'$/s, "$1").replace(/\\'/g, "'");
/** 數值條件裡講到某個屬性的那一項：「s.屬性 <= 12 [單位]」或倒過來寫「12 [單位] >= s.屬性」。找不到是 null */
export function termFor(cond: string | undefined, attr: string): Term | null {
  if (!cond) return null;
  const NAME = String.raw`(?:[A-Za-z_][A-Za-z0-9_]*|'(?:[^'\\]|\\.)*')`;
  const NUM = String.raw`(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*(\[[^\]]*\])?`;
  const left = new RegExp(String.raw`^${NAME}\.(${NAME})\s*(>=|<=|==|>|<)\s*${NUM}$`), right = new RegExp(String.raw`^${NUM}\s*(>=|<=|==|>|<)\s*${NAME}\.(${NAME})$`);
  const flip: Record<string, string> = { ">=": "<=", "<=": ">=", ">": "<", "<": ">", "==": "==" };
  for (const part of cond.split(/\s+and\s+/)) {
    const t = part.trim().replace(/^\(|\)$/g, "").trim();
    let m = left.exec(t);
    if (m && unq(m[1]) === attr) return { op: m[2], value: Number(m[3]), unit: unitText(m[4]), text: t };
    m = right.exec(t);
    if (m && unq(m[4]) === attr) return { op: flip[m[3]], value: Number(m[1]), unit: unitText(m[2]), text: t };
  }
  return null;
}
const unitText = (u: string | undefined) => (u ?? "").replace(/^\[|\]$/g, "").replace(/^'(.*)'$/, "$1").trim();

/** TPM 各節點欄位（server/metamodel.ts 的 TPM_GATES） */
export const TPM_FIELDS: [gate: string, field: string, zh: string][] = [["proposal", "atProposal", "提案"], ["mdr", "atMDR", "MDR"], ["pdr", "atPDR", "PDR"], ["cdr", "atCDR", "CDR"], ["trr", "atTRR", "TRR"], ["frr", "atFRR", "FRR"]];
const num = (s: string | undefined) => { const m = String(s ?? "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

export interface TpmInfo {
  gates: [string, string, string][]; vals: (number | null)[];
  /** 門檻；dir：le＝越小越好（≤），ge＝越大越好（≥） */
  thr: number | null; dir: "le" | "ge"; unit: string;
  last: number | null; lastGate: string | null;
  /** 餘裕＝門檻與最新值的差（≤ 為門檻 − 目前，≥ 為目前 − 門檻）；負的就是超出門檻 */
  margin: number | null;
  /** 門檻從哪裡來：細化這個 MOP 的需求、舊寫法的 @TPM target，或沒有 */
  source: "req" | "target" | null;
  req: MEl | null;
}

/** 一個 TPM 的各節點值、門檻與餘裕。enabled：專案啟用的審查節點 */
export function tpmInfo(e: MEl, g: MopGraph | null, enabled: readonly string[]): TpmInfo {
  const gates = TPM_FIELDS.filter(([gate]) => enabled.includes(gate));
  const vals = gates.map(([, f]) => num(e.attrs[f]));
  let thr: number | null = null, dir: "le" | "ge" = "le", unit = "", source: TpmInfo["source"] = null, req: MEl | null = null;
  for (const r of g && isMop(e) ? g.reqsOf(e) : []) {
    const t = termFor(r.cond, e.name);
    if (!t || !Number.isFinite(t.value)) continue;
    thr = t.value; dir = t.op === ">=" || t.op === ">" ? "ge" : "le"; unit = t.unit; source = "req"; req = r;
    break;
  }
  if (source === null && (e.attrs.target ?? "").trim()) {
    const t = e.attrs.target;
    thr = num(t); dir = /≥|>=/.test(t) ? "ge" : "le"; unit = t.replace(/^[^\d-]*-?\d+(\.\d+)?\s*/, "").trim(); source = thr == null ? null : "target";
  }
  let at = -1;
  vals.forEach((v, i) => { if (v != null) at = i; });
  const last = at >= 0 ? vals[at] : null;
  const margin = last == null || thr == null ? null : dir === "le" ? thr - last : last - thr;
  return { gates, vals, thr, dir, unit, last, lastGate: at >= 0 ? gates[at][0] : null, margin, source, req };
}

/** 方案比較的分數屬性名稱：需求用編號（REQ-SYS-001 → score_REQ_SYS_001），MOP 用名稱（score_觸水下降率） */
export function criterionKey(e: MEl): string | null {
  if (isMop(e)) return `score_${e.name}`;
  return e.shortName ? `score_${e.shortName.replace(/\W/g, "_")}` : null;
}
