// 層級圖的自動排版（C＋D）：固定區帶、不可拖拉。版面規則照框架示意（Mars 認可，2026-11-26）。
// 需求帶（上一層輸入＋本層需求）、設計迴圈帶（提案 → 方案分析 → FMEA → 是否解決 → CAD／示意 → 計算 → 是否符合需求）、架構帶（組成、配額、方向性介面）。
// 角色（畫法見 svgString.ts，用線型分、不用顏色）：in＝上一層給的（點線）、build＝本層建的（實線）、out＝往下一層交的（雙線）、table＝工具產生的表（虛線）。
import type { TableGroup } from "../../workspace.ts";
import type { Model, U } from "./views.ts";
import { GATE_ZH, viewKeyOfPart } from "./views.ts";

export type Tone = "in" | "build" | "out" | "table" | "frame";
export type Go = { view: string } | { el: string } | { table: TableGroup };
export interface Block { name: string; sub: string; hi: boolean }
export interface DNode {
  id: string; x: number; y: number; w: number; h?: number; hfix?: number; kw?: string; name: string; lines: string[]; tone: Tone;
  def?: boolean; frame?: boolean; badge?: [string, string] | null; blocks?: Block[]; caption?: string[]; go?: Go; el?: string;
  /** 設計示意這一版的 CAD（@CadLink）：圖片網址就畫縮圖，其他給連結 */
  cad?: { url: string; version: string; image: boolean };
  /** 工具產生的框（〔表〕比較等）：沒有自己的模型元素，畫布上只能移動與跳轉，不能選取、連線或刪除 */
  tool?: boolean;
  /** 工具框存位置用的代號：不能用陣列順序，多一版或少一版才不會對錯框 */
  key?: string;
  /** 這個框代表的零件使用（同一個定義在一張圖出現好幾次時用來分辨） */
  use?: string;
}
export interface DEdge {
  /** 這條線代表的元素（介面） */
  el?: string;
  /** 畫布上兩端在同一邊、從框外繞過去的線：哪一邊、第幾條（錯開用） */
  loop?: [Side, number];
  f?: string; t?: string; fs?: Side; ts?: Side; fo?: number; to?: number; k: "rel" | "flow" | "derive" | "trace" | "fb" | "comp" | "iface" | "satisfy" | "dep";
  label?: string; pts?: [number, number][]; mx?: number; my?: number; bad?: boolean; /** 「不一致」放在標籤上面（右邊放不下時） */ over?: boolean; lx?: number; ly?: number; la?: "start" | "middle" | "end";
}
export type Side = "l" | "r" | "t" | "b";
/** 區帶右上角的「新增」：要新增的類別（右欄打開新增表單） */
export interface Add { label: string; category: string }
export interface Zone { y: number; h: number; label: string; add?: Add[] }
export interface Spec { label: string; nodes: DNode[]; edges: DEdge[]; zones?: Zone[]; heads?: { x: number; y: number; t: string }[] }

export const WIDTH = 1200;
/** 框的尺寸，和原本 SysML 節點（shapes.ts）一致：關鍵字＋名稱的高度、沒有關鍵字時的高度、隔間每列的高度 */
export const HEAD_KW = 46, HEAD_PLAIN = 30, LINE_H = 16;
/** 文字寬度的估計：全形＝字級，半形＝0.6 字級 */
export const textW = (t: string, size: number) => [...t].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.6), 0);
const FS = 10.5; // 隔間文字的字級
// 運算子＋數值＋單位，例如「≤ 1.5 s」「<= 2.0 [kg]」「3 cm/px」「30×30 m」
const QTY = String.raw`(?:[≤≥<>=]+\s*)?[+−-]?\d[\d.]*(?:[×–~-]\d[\d.]*)*(?:\s?(?:\[[^\]]{1,8}\]|(?:°C|[°%]|[A-Za-zµΩ]{1,4}(?![A-Za-z]))(?:[·/][A-Za-z]{1,4}\d?(?![A-Za-z]))*))?`;
const WORDS = new RegExp(String.raw`（[^（）]{1,14}）|餘裕 ?${QTY}|${QTY}|[A-Za-z0-9_.:%°#«»@'+\-]+|\s+|.`, "gu");
/** 依寬度折行。英數、數值（連同前面的運算子和後面的單位）不拆開；短的「（…）」整組不拆；收尾標點不放行首，開頭括號不放行尾。 */
export function wrap(s: string, w: number, max?: number): string[] {
  const room = w - 16;
  const raw = String(s ?? "").match(WORDS) ?? [];
  const tokens: string[] = [];
  for (const t of raw) {
    const prev = tokens[tokens.length - 1];
    if (prev !== undefined && (/^[），。；：、」』！？)\],;]/.test(t) || /[（「『([]$/.test(prev)) && textW(prev + t, FS) <= room) tokens[tokens.length - 1] = prev + t;
    else tokens.push(t);
  }
  const out: string[] = []; let cur = "";
  const flush = () => { if (cur.trim()) out.push(cur.trimEnd()); cur = ""; };
  for (const t of tokens) {
    if (textW(cur + t.trimEnd(), FS) <= room) { cur += !cur && !t.trim() ? "" : t; continue; }
    flush();
    if (textW(t, FS) <= room) { cur = t.trimStart(); continue; }
    for (const ch of t) { if (cur && textW(cur + ch, FS) > room) flush(); cur += ch; } // 一個詞就超過一行：只好逐字拆
  }
  flush();
  if (max && out.length > max) { out.length = max; out[max - 1] = [...out[max - 1]].slice(0, -1).join("") + "…"; }
  return out;
}
/** 截成一行，放不下加「…」 */
export function clip(s: string, w: number): string {
  if (textW(s, FS) <= w - 16) return s;
  let out = "";
  for (const ch of s) { if (textW(out + ch, FS) + FS > w - 16) break; out += ch; }
  return out + "…";
}
export function nodeH(n: DNode): number {
  if (n.hfix) return n.hfix;
  return (n.kw ? HEAD_KW : HEAD_PLAIN) + 4 + (n.lines.length ? n.lines.length * LINE_H + 5 : 0);
}
export function anchor(n: DNode, s: Side = "b", o = 0.5): [number, number] {
  const h = nodeH(n);
  if (s === "r") return [n.x + n.w, n.y + h * o];
  if (s === "l") return [n.x, n.y + h * o];
  if (s === "t") return [n.x + n.w * o, n.y];
  return [n.x + n.w * o, n.y + h];
}

const score = (L: number | null, C: number | null) => (L == null || C == null ? null : L * C);
const fixApplies = (r: U) => !!r.fix.trim() && !/^(待|無|暫不改)/.test(r.fix.trim());
export const stBadge = (st: U["st"]): [string, string] => [...({ ok: ["通過", "ok"], pend: ["待驗證", "pend"], bad: ["不通過", "bad"] } as const)[st ?? "pend"]];
/** 計算框的一列。ok 沒有值（undefined）＝未判定：不是通過，也不是不符合 */
export interface CalcRow { t: string; s: string; ok?: boolean }
/** 計算框的標籤：有不符合 → 有不符合；否則有未判定 → N 項未判定；全部都判定且符合才是全部符合；沒有任何項目就沒有標籤 */
export function calcBadge(rows: Pick<CalcRow, "ok">[]): [string, string] | null {
  if (!rows.length) return null;
  if (rows.some((x) => x.ok === false)) return ["有不符合", "bad"];
  const open = rows.filter((x) => x.ok === undefined).length;
  return open ? [`${open} 項未判定`, "pend"] : ["全部符合", "ok"];
}
/** 每一列都寫出結果（✓／✗／未判定）；條件太長時截短條件，不截掉結果 */
export const calcLines = (rows: CalcRow[], w: number): string[] => rows.flatMap((x) => {
  const mark = x.ok === true ? "　✓" : x.ok === false ? "　✗" : "　未判定";
  return [clip(x.t, w - textW(mark, FS)) + mark, ...wrap(x.s, w, 3).map((l) => "$ " + l)];
});
/** 本層需求沒有進計算的：待驗證（或沒有狀態）算未判定，不通過算不符合；已通過的不重複列 */
export const openReqRows = (els: U[], boxed: Set<string>): CalcRow[] => els.filter((e) => e.kind === "req" && !boxed.has(e.id) && e.st !== "ok")
  .map((e) => ({ t: `${label(e)}${e.name}`, s: `沒有列入計算；需求狀態：${stBadge(e.st)[0]}`, ok: e.st === "bad" ? false : undefined }));
const label = (u: U) => (u.sn ? `${u.sn} ` : "");
const tradeTotal = (t: U, v: { scores: Record<string, number>; adj: Record<string, number> }, adj: boolean) =>
  t.crit.reduce((a, c) => a + c.w * ((adj ? v.adj[c.id] ?? v.scores[c.id] : v.scores[c.id]) ?? 0), 0);
/** MOP 的顯示名稱：所屬結構．名稱 */
const mopName = (M: Model) => (id: string) => { const u = M.U.get(id); return u ? `${M.U.get(u.el.owner ?? "")?.name ?? ""}．${u.name}` : ""; };
const tpmOk = (t: U) => { const cur = t.vals[t.vals.length - 1]?.v; return cur == null || t.thr == null ? null : t.dir === "le" ? cur <= t.thr : cur >= t.thr; };
const fmt = (n: number | null | undefined) => (n == null ? "—" : String(+n.toFixed(3)));

/** 框上緣到連線的距離：落在關鍵字與名稱那一區，不會壓到隔間線 */
const TOP = 23;

/** 一個元素的框 */
export function box(M: Model, e: U, x: number, y: number, w: number, o: { tone?: Tone; lines?: string[] } = {}): DNode {
  const n: DNode = { id: e.id, x, y, w, name: e.name, lines: [], tone: o.tone ?? "build", go: { el: e.el.id }, el: e.el.id };
  const L = n.lines, W = (s: string, m = 2) => L.push(...wrap(s, w, m)), name = (id: string) => M.U.get(id)?.sn || M.U.get(id)?.name || "";
  switch (e.kind) {
    case "req":
      n.kw = "«requirement» " + e.sn; W(e.text, 2); if (e.expr) L.push("$ " + clip(e.expr, w));
      if (e.from.length) L.push(clip("← «derive» " + e.from.map(name).join("、"), w)); if (e.basis.length) L.push(clip("#basis " + e.basis.map(name).join("、"), w));
      if (e.mop?.measures.length) L.push(clip("«refine» MOP " + e.mop.measures.map(mopName(M)).join("、"), w));
      n.badge = stBadge(e.st); break;
    case "alt": n.kw = `«variation ${e.vkind || "part"} def» ${e.sn}`; n.def = true; e.variants.forEach((v) => L.push(clip((v.picked ? "✓ " : "✗ ") + v.name, w))); break;
    case "trade": n.kw = "〔表〕方案比較 " + e.sn; n.tone = "table"; n.tool = true; n.go = { table: "trade" };
      e.variants.forEach((v) => { const t0 = tradeTotal(e, v, false), t1 = Object.keys(v.adj).length ? tradeTotal(e, v, true) : null; L.push(clip(`${v.name}：${fmt(t0)}${t1 != null ? " → " + fmt(t1) : ""}`, w)); });
      if (e.merged.length) L.push(clip("歸併 " + e.merged.map(name).join("、"), w)); break;
    case "risk": { n.kw = "〔表〕風險 " + e.sn; n.tone = "table"; n.go = { table: "fmea" }; const s0 = score(e.L, e.C), s1 = score(e.L2, e.C2); L.push(`分數 ${s0 ?? "?"} → ${s1 ?? "?"}　${e.state}`); W("緩解：" + e.mitig, 2); break; }
    case "decision": n.kw = "«@DesignDecision» " + e.sn; if (e.chosen) W("選 " + e.chosen, 2); if (e.by) L.push("decidedBy " + e.by); if (e.on) L.push("decidedOn " + e.on);
      if (e.gate === "hold") W("喊卡：" + e.holdWhy, 2); n.badge = e.gate === "ok" ? ["已放行", "ok"] : ["喊卡中", "hold"]; break;
    case "conflict": n.kw = "〔表〕衝突 " + e.sn; n.tone = "table"; n.go = { table: "conflicts" }; W(e.text, 2); L.push(clip(e.state, w)); break;
    case "part": n.kw = "«part» " + e.sn; n.tone = "out"; L.push(`配額 ${fmt(e.alloc)}／目前 ${fmt(e.mass)} kg`); if (e.owner) L.push(clip("負責 " + e.owner, w));
      if (M.V.has(viewKeyOfPart(e.id))) { L.push("▸ 打開下一層"); n.go = { view: viewKeyOfPart(e.id) }; } break;
    case "action": n.kw = "«action» " + e.sn; n.tone = "out"; W(e.text, 3); break;
    case "state": n.kw = "«state» " + e.sn; W(e.text, 2); e.transitions.forEach((t) => L.push(clip("→ " + (M.U.get(t.to)?.name ?? "") + (t.on ? "：" + t.on : ""), w))); break;
    case "moe": n.kw = "«requirement» @MOE " + e.sn; if (e.moe) L.push(`最低 ${e.moe.min}／完全 ${e.moe.full}／延伸 ${e.moe.ext}`, `目前 ${e.moe.current} ${e.moe.unit}`);
      // 追到這個 MOE 的性能量度（MOP）：每個 MOE 至少一個，通常兩個以上
      L.push(clip(e.mop?.below.length ? `← MOP ${e.mop.below.length}：${e.mop.below.map(mopName(M)).join("、")}` : "← MOP：還沒有", w)); break;
    case "mop": case "tpm": n.kw = `«attribute» #mop${e.kind === "tpm" ? " #tpm" : ""}`; L.push(clip(`↑ ${e.mop?.moes.map(name).join("、") || "還沒追到 MOE"}`, w));
      if (e.mop?.reqs.length) L.push(clip("← «refine» " + e.mop.reqs.map(name).join("、"), w)); break;
    case "usecase": n.kw = "«use case» " + e.sn + (e.abnormal ? "（異常）" : ""); n.def = true; W(e.text, 2); break;
    case "source": n.kw = "需求書 " + e.sn; n.tone = "in"; W(e.text, 1); break;
    case "stakeholder": n.kw = "«stakeholder» " + e.sn; n.def = true; W(e.text, 1); break;
    case "concern": n.kw = "«concern» " + e.sn; W(e.text, 2); break;
    default: n.kw = `«${e.kind}» ${e.sn}`; W(e.text, 2);
  }
  if (o.lines) n.lines = o.lines;
  return n;
}
function column(items: U[], x: number, y0: number, w: number, gy: number, mk: (e: U, x: number, y: number, w: number) => DNode) {
  const nodes: DNode[] = []; let y = y0;
  for (const e of items) { const n = mk(e, x, y, w); nodes.push(n); y += nodeH(n) + gy; }
  return { nodes, bottom: items.length ? y - gy : y0 };
}
function grid(items: U[], x0: number, y0: number, cols: number, w: number, gx: number, gy: number, mk: (e: U, x: number, y: number, w: number) => DNode) {
  const nodes: DNode[] = []; let y = y0;
  for (let i = 0; i < items.length; i += cols) {
    const row = items.slice(i, i + cols).map((e, j) => mk(e, x0 + j * (w + gx), y, w));
    const h = Math.max(...row.map(nodeH)); row.forEach((n) => (n.hfix = h)); nodes.push(...row); y += h + gy;
  }
  return { nodes, bottom: items.length ? y - gy : y0 };
}

/** 伺服器算的真值（E 包）：計算引擎的質量預算（ANA-11）與需求判定（ANA-09）、版本紀錄（VER-06）、專案的 FMEA 門檻（PRJ-05）。沒有時退回只用模型值。 */
export interface Live {
  budget: { element: string; name: string; limitKg: number; sumKg: number; marginKg: number; status: "PASS" | "FAIL"; items: { name: string; massKg: number | null }[] }[];
  verdicts: { qualifiedName: string; requirement: string; condition: string; status: "holds" | "fails" | "undecided"; terms: { attribute: string; op: string; threshold: string; value: number | null; unit: string; margin: number | null }[]; note: string }[];
  iterations: { commit: string; date: string; author: string; message: string; touched: string[]; cad: { part: string; url: string; version: string }[]; marked: boolean }[];
  fmeaThreshold: number | null;
}
/** reqs：這一圈要符合、但不歸在本層的需求（第 2 層要符合上一層給的任務需求） */
interface Ctx { owner?: string; reqs?: U[]; blocks?: () => { id: string; sn: string; name: string; sub: string }[]; live?: Live | null }
/** 設計迴圈帶：方案 → 比較表 → 風險（回頭修正用點劃線）→ 決策 → TPM；下半排是設計示意與計算 */
function loopBand(M: Model, y0: number, els: U[], ctx: Ctx) {
  const alt = els.find((e) => e.kind === "alt"), trade = els.find((e) => e.kind === "trade" && e.alt === alt?.id) ?? els.find((e) => e.kind === "trade");
  const dec = els.find((e) => e.kind === "decision" && e.alt === alt?.id) ?? els.find((e) => e.kind === "decision");
  const risks = els.filter((e) => e.kind === "risk"), tpms = els.filter((e) => e.kind === "tpm"), mops = els.filter((e) => e.kind === "mop"), confs = els.filter((e) => e.kind === "conflict");
  const nodes: DNode[] = [], edges: DEdge[] = []; let bottom = y0;
  const push = (n: DNode) => { nodes.push(n); bottom = Math.max(bottom, n.y + nodeH(n)); return n; };
  // 上排各框的連線都走同一個高度（TOP），線是直的；框距放得下標籤
  const at = (n: DNode, dy: number) => dy / nodeH(n);
  const nA = alt ? push(box(M, alt, 24, y0, 230)) : null;
  const nT = trade ? push(box(M, trade, 300, y0, 225)) : null;
  const rc = column(risks, 300, (nT ? nT.y + nodeH(nT) : y0) + 16, 225, 12, (e, x, y, w) => box(M, e, x, y, w));
  rc.nodes.forEach(push);
  const nD = dec ? push(box(M, dec, 571, y0, 205)) : null;
  // 設計迴圈產出的性能量度（MOP）：每個 MOP 往上追到 MOE；標成 TPM 的列各節點的值與門檻（Mars 2026-12-10）
  if (tpms.length || mops.length) {
    const tl = tpms.map((t) => { const cur = t.vals[t.vals.length - 1]; const ok = tpmOk(t); return clip(`TPM ${label(t)}${t.name} ${cur ? `${cur.v}（${GATE_ZH[cur.gate]}）` : "—"}／${fmt(t.thr)} ${t.unit} ${ok == null ? "" : ok ? "✓" : "✗"}`, 190); });
    const ml = mops.map((m) => clip(`${m.name} ↑${m.mop?.moes.length ? m.mop.moes.map((x) => M.U.get(x)?.sn || M.U.get(x)?.name).join("、") : "未追到 MOE"}`, 190));
    push({ id: "tpm", x: 835, y: y0, w: 190, kw: tpms.length ? "«attribute» #mop #tpm" : "«attribute» #mop", name: mops.length ? "MOP／TPM" : "TPM", lines: [...tl, ...ml], tone: "out", go: { table: "tpm" } });
    if (nD) edges.push({ k: "rel", f: nD.id, t: "tpm", pts: [[nD.x + nD.w, y0 + TOP], [835, y0 + TOP]], label: "產出 MOP" });
  }
  column(confs, 1045, y0, 140, 12, (e, x, y, w) => box(M, e, x, y, w)).nodes.forEach(push);
  if (nA && nT) edges.push({ k: "rel", f: nA.id, t: nT.id, pts: [[nA.x + nA.w, y0 + TOP], [nT.x, y0 + TOP]], label: "評分" });
  // 方案 → 各風險共用一條主幹；各風險 → 決策依序錯開，箭頭不擠在一起
  const step = nD ? Math.min(24, (nodeH(nD) - TOP - 40) / Math.max(1, rc.nodes.length)) : 0;
  rc.nodes.forEach((n, i) => {
    if (nA) edges.push({ f: nA.id, fs: "r", fo: at(nA, nodeH(nA) - 16), t: n.id, ts: "l", to: at(n, TOP), k: "rel", mx: 277 });
    if (nD) edges.push({ f: n.id, fs: "r", fo: 0.5, t: nD.id, ts: "l", to: at(nD, TOP + 28 + i * step), k: "rel", mx: 535 + i * 6 });
  });
  // 風險回頭修正（#fix）：點劃線回到方案
  rc.nodes.filter((n) => fixApplies(M.U.get(n.id)!)).forEach((n, i) => {
    if (!nA) return;
    const [x1, y1] = anchor(n, "l", 0.8), bx = nA.x + 34 + i * Math.min(40, 180 / Math.max(1, rc.nodes.length)), abot = nA.y + nodeH(nA);
    if (y1 > abot + 8) edges.push({ k: "fb", f: n.id, t: nA.id, loop: ["l", i], pts: [[x1, y1], [bx, y1], [bx, abot]], label: i === 0 ? "回頭修正" : "", lx: bx - 6, ly: y1 - 6, la: "end" });
  });
  if (nT && nD) edges.push({ k: "rel", f: nT.id, t: nD.id, pts: [[nT.x + nT.w, y0 + TOP], [nD.x, y0 + TOP]] });
  const R2 = designRow(M, bottom + 50, els, ctx, { nT, nD, risks: rc.nodes });
  nodes.push(...R2.nodes); edges.push(...R2.edges);
  return { nodes, edges, bottom: Math.max(bottom, R2.bottom), dec: nD, adopt: R2.adopt ?? nD };
}

/** 迴圈下半排：每一輪的設計示意，加上計算框。有版本紀錄時一次提交一版（E 包）；沒有時退回「初始提案＋每個回頭修正的風險各一版」的方塊配置圖。 */
function designRow(M: Model, y: number, els: U[], ctx: Ctx, k: { nT: DNode | null; nD: DNode | null; risks: DNode[] }) {
  const nodes: DNode[] = [], edges: DEdge[] = [];
  const alt = els.find((e) => e.kind === "alt");
  if (!alt || !ctx.blocks) return { nodes, edges, bottom: y, adopt: null as DNode | null };
  const picked = alt.variants.find((v) => v.picked)?.name ?? "";
  const base = ctx.blocks();
  const hit = (txt: string, b: { sn: string; name: string }) => !!txt && ((!!b.sn && txt.includes(b.sn)) || (b.name.length >= 2 && txt.includes(b.name)));
  const fixes = els.filter((e) => e.kind === "risk" && fixApplies(e));
  // 有版本紀錄就用它（E 包）：改到本層定義或組成零件的提交，各一版（最近 5 版）；這一版改到的零件、#fix 的目標用粗線；有 CAD 就附連結或縮圖
  const owner = ctx.owner ? M.U.get(ctx.owner) : undefined;
  const keys = (u: { sn: string; name: string }) => [u.sn, u.name].filter(Boolean);
  const fixTargets = new Set(M.list.filter((r) => r.kind === "risk" && fixApplies(r)).flatMap((r) => r.targets));
  // 只算兩種提交（Mars 2026-11-27）：寫入了本層定義或組成零件的 CAD 版本（@CadLink），或修改說明以「設計：」開頭且改到本層
  const layerKeys = owner ? [owner, ...owner.kids.map((c) => M.U.get(c)!).filter(Boolean)].flatMap(keys) : [];
  const mine = owner && ctx.live ? ctx.live.iterations.filter((it) => it.cad.some((c) => layerKeys.includes(c.part)) || (it.marked && it.touched.some((k) => layerKeys.includes(k)))).slice(-5) : [];
  type It = { id: string; key: string; ver: string; title: string; cap: string; touched: string[]; go: Go; rid: string; cad?: { url: string; version: string } };
  const its: It[] = mine.length
    ? mine.map((it, i) => ({ id: `it${i}`, key: `it:${it.commit}`, ver: `v${i + 1}`, title: `${it.date.slice(0, 10)} ${it.commit}`, cap: it.message, touched: it.touched, go: { el: owner!.el.id } as Go, rid: it.commit,
        cad: it.cad.filter((c) => layerKeys.includes(c.part)).pop() }))
    : [{ id: "it0", key: "it:first", ver: "v1", title: "初始提案", cap: picked ? "選定 " + picked : "還沒有選定", touched: [], go: { el: alt.el.id } as Go, rid: "" },
      ...fixes.map((r, i) => ({ id: `it${i + 1}`, key: `it:${r.id}`, ver: `v${i + 2}`, title: `${label(r)}修正後`, cap: r.fix, touched: [] as string[], go: { el: r.el.id } as Go, rid: r.sn, txt: r.fix }))];
  // 目前這一版的 CAD：本層定義上的 @CadLink（沒有就看版本紀錄裡最後寫入的）
  const curCad = owner?.el.attrs.cadUrl ? { url: owner.el.attrs.cadUrl, version: owner.el.attrs.cadVersion ?? "" } : undefined;
  if (its.length && curCad) its[its.length - 1].cad = curCad;
  // 版與版之間留得下箭頭上的標籤；版數多時計算框窄一點
  const n = its.length, calcW = n > 3 ? 360 : 400, avail = 1185 - 24 - calcW - 46;
  const gap = Math.max(24, ...its.map((it) => textW(it.rid, 10) + 16));
  const w = Math.min(250, (avail - (n - 1) * gap) / n), cols = w < 200 ? 2 : 3, rows = Math.max(1, Math.ceil(base.length / cols));
  const caps = its.map((it) => [...wrap(it.cap, w, it.cad ? 2 : 3), ...(it.cad ? [clip(`CAD ${it.cad.version}`, w)] : [])]), capN = Math.max(...caps.map((c) => c.length));
  const h = HEAD_KW + 10 + rows * 36 + 10 + capN * 14 + 4;
  its.forEach((it, i) => {
    const last = i === n - 1;
    const txt = (it as It & { txt?: string }).txt ?? "";
    const changed = (b: { id: string; sn: string; name: string }) => keys(b).some((k) => it.touched.includes(k)) || (mine.length > 0 && fixTargets.has(b.id) && keys(b).some((k) => it.touched.includes(k))) || hit(txt, b);
    nodes.push({ id: it.id, key: it.key, x: 24 + i * (w + gap), y, w, hfix: h, kw: `設計示意 ${it.ver}${last ? "（目前）" : ""}${mine.length ? "・版本紀錄" : ""}`, name: it.title, lines: [],
      blocks: base.map((b) => ({ name: b.name, sub: last ? b.sub : "", hi: changed(b) })), caption: caps[i], tone: last ? "build" : "in", go: it.go,
      ...(it.cad ? { cad: { ...it.cad, image: /\.(png|jpe?g|gif|svg|webp)(\?|$)/i.test(it.cad.url) } } : {}) });
    if (i) edges.push({ k: "flow", f: its[i - 1].id, t: it.id, pts: [[24 + i * (w + gap) - gap, y + TOP], [24 + i * (w + gap), y + TOP]], label: it.rid });
  });
  const rowsC = calcRows(M, els, ctx);
  const cn: DNode = { id: "calc", x: 1185 - calcW, y, w: calcW, kw: ctx.live ? "«calc» 計算（計算引擎＋模型值）" : "«calc» 計算（帶入模型值）", name: "計算與判定", lines: calcLines(rowsC, calcW), tone: "build", badge: calcBadge(rowsC), go: { table: "formula" } };
  nodes.push(cn);
  const src = k.risks.length ? k.risks[k.risks.length - 1] : k.nT;
  if (src) edges.push({ f: src.id, fs: "b", t: "it0", ts: "t", k: "rel", label: "是否解決 → CAD／示意", my: y - 28 });
  edges.push({ k: "flow", f: its[n - 1].id, t: cn.id, pts: [[24 + n * (w + gap) - gap, y + TOP], [cn.x, y + TOP]], label: "帶入" });
  if (k.nD) edges.push({ f: "calc", fs: "t", fo: 0.15, t: k.nD.id, ts: "b", to: 0.5, k: "rel", label: "是否符合需求", my: y - 14 });
  return { nodes, edges, bottom: y + Math.max(h, nodeH(cn)), adopt: cn as DNode | null };
}

/** 質量加總（模型值）：超過配額是不符合；沒有配額、或還有零件沒有質量，就是未判定（已知的加總已經超過時仍是不符合） */
export function massRow(o: U, kids: U[]): CalcRow[] {
  if (!kids.length) return [];
  const known = kids.filter((c) => c.mass != null), missing = kids.length - known.length, sum = known.reduce((a, c) => a + (c.mass ?? 0), 0);
  if (!known.length && o.alloc == null) return [];
  const over = o.alloc != null && sum > o.alloc + 1e-9;
  const why = o.alloc == null ? "，還沒有配額" : missing ? `，${missing} 個零件還沒有質量` : `（餘裕 ${(o.alloc - sum).toFixed(2)}）`;
  return [{ t: `質量 m(${o.name}) = Σ 子零件 ≤ 配額（模型值）`, s: `${known.map((c) => (c.mass ?? 0).toFixed(2)).join(" + ") || "—"} = ${sum.toFixed(2)} kg${o.alloc != null ? ` ≤ ${fmt(o.alloc)} kg` : ""}${why}`,
    ok: over ? false : o.alloc == null || missing ? undefined : true }];
}

/** 計算：用模型裡已有的值帶入（質量加總、加權總分、風險分數、TPM 餘裕） */
export function calcRows(M: Model, els: U[], ctx: Ctx): CalcRow[] {
  const out: CalcRow[] = [];
  const o = ctx.owner ? M.U.get(ctx.owner) : undefined;
  // 質量預算：計算引擎（ANA-11）對頂層實例算出的那一列；用組成零件的名稱對到本層的定義
  const usageNames = o ? M.list.filter((x) => x.kind === "part" && o.kids.includes(x.id)).map((x) => x.name) : [];
  const brow = o && ctx.live ? ctx.live.budget.map((r) => ({ r, hit: r.items.filter((i) => usageNames.includes(i.name)).length })).filter((x) => x.hit > 0).sort((a, b) => b.hit - a.hit)[0]?.r : undefined;
  if (o && brow) {
    const items = brow.items.filter((i) => i.massKg != null);
    // 有組成零件算不出質量：沒超過配額也只能是未判定
    const missing = usageNames.filter((name) => !items.some((i) => i.name === name)).length;
    out.push({ t: `質量 Σ m(子零件) ≤ m 配額（${o.name}，計算引擎）`, s: `${items.map((i) => (i.massKg ?? 0).toFixed(2)).join(" + ") || "—"} = ${brow.sumKg.toFixed(2)} kg ≤ ${+brow.limitKg.toFixed(3)} kg${missing ? `，${missing} 個零件還沒有質量` : `（餘裕 ${brow.marginKg.toFixed(2)}）`}`,
      ok: brow.status === "FAIL" ? false : missing ? undefined : true });
  } else if (o) {
    out.push(...massRow(o, o.kids.map((k) => M.U.get(k)!).filter(Boolean)));
  }
  for (const t of els.filter((e) => e.kind === "trade")) {
    const tot = (v: U["variants"][number]) => tradeTotal(t, v, true);
    const pick = t.variants.find((v) => v.picked) ?? t.variants[0];
    if (!pick) continue;
    const scored = t.crit.length > 0 && t.variants.every((v) => t.crit.every((c) => (v.adj[c.id] ?? v.scores[c.id]) != null)); // 有候選在任何一項準則還沒評分，就比不出來
    const others = t.variants.filter((v) => v !== pick).map(tot), lead = others.length ? tot(pick) - Math.max(...others) : null;
    out.push({ t: `${label(t)}加權總分 Σ wᵢ·sᵢ（${pick.name}）`, s: `${t.crit.map((c) => `${c.w}×${pick.adj[c.id] ?? pick.scores[c.id] ?? 0}`).join(" + ")} = ${fmt(tot(pick))}${lead != null ? `，領先第二名 ${fmt(lead)}` : ""}`, ok: lead == null || !scored ? undefined : lead > 0 });
  }
  // 需求判定：計算引擎對 require constraint 求值（ANA-09），每項寫 條件 → 帶入值 → 餘裕
  const boxed = new Set<string>(), judged = [...new Set([...els, ...(ctx.reqs ?? [])])];
  for (const v of ctx.live?.verdicts ?? []) {
    const u = judged.find((e) => e.kind === "req" && e.el.qualifiedName === v.qualifiedName);
    if (!u) continue;
    boxed.add(u.id);
    // 有多個滿足者時 u.st 是合併的結果：有一個不成立就是不符合，有一個未判定就不算通過
    const ok = v.status === "fails" || u.st === "bad" ? false : v.status === "holds" && u.st !== "pend" ? true : undefined;
    // 沒有單位的數值，判定總覽目前不會帶回來；已經判定的不寫「= ?」，免得看起來像沒有值卻通過
    const terms = v.terms.map((t) => t.value == null && ok !== undefined ? `${t.attribute} ${t.op} ${t.threshold}（求解器已判定，沒有帶回數值）`
      : `${t.attribute} = ${t.value ?? "?"}${t.unit ? " " + t.unit : ""}（${t.op} ${t.threshold}${t.margin != null ? `，餘裕 ${+t.margin.toFixed(3)}` : ""}）`).join("；");
    out.push({ t: `${v.requirement} ${v.condition}`, s: terms || v.note || "條件寫法較複雜，只顯示判定結果", ok });
  }
  out.push(...openReqRows(judged, boxed));
  // 殘餘風險門檻讀專案設定（PRJ-05）
  const thr = ctx.live?.fmeaThreshold ?? 4, thrZh = ctx.live?.fmeaThreshold != null ? "專案設定" : "預設";
  for (const r of els.filter((e) => e.kind === "risk")) {
    const s0 = score(r.L, r.C), s1 = score(r.L2, r.C2);
    out.push({ t: `${label(r)}風險分數 L×C（殘餘門檻 ≤ ${thr}，${thrZh}）`, s: `${r.L ?? "?"}×${r.C ?? "?"} = ${s0 ?? "?"} → ${s1 == null ? "緩解後待重評" : `${r.L2}×${r.C2} = ${s1}`}`, ok: s1 == null ? undefined : s1 <= thr });
  }
  for (const t of els.filter((e) => e.kind === "tpm")) {
    const cur = t.vals[t.vals.length - 1]?.v;
    if (cur == null || t.thr == null) { out.push({ t: `${label(t)}${t.name} 餘裕`, s: cur == null ? "還沒有目前值" : "還沒有門檻" }); continue; }
    const m = t.dir === "le" ? t.thr - cur : cur - t.thr;
    out.push({ t: `${label(t)}${t.name} 餘裕 = ${t.dir === "le" ? "門檻 − 目前" : "目前 − 門檻"}`, s: `${t.dir === "le" ? `${t.thr} − ${cur}` : `${cur} − ${t.thr}`} = ${fmt(m)} ${t.unit}`, ok: m >= 0 });
  }
  return out;
}

/**
 * 走通道的連線在框邊上的端點。以框的中線為中心排開：往左的在左半、往右的在右半；同一邊短的靠外，
 * 長的靠內，兩端的順序互為鏡像，所以線不重疊，同一對框之間的線也不交叉。
 */
export function portXs(links: { a: DNode; b: DNode }[], pitch = 18): { xa: number; xb: number }[] {
  const out = links.map(() => ({ xa: 0, xb: 0 }));
  const at = new Map<DNode, { i: number; end: "xa" | "xb"; d: number }[]>();
  const mid = (n: DNode) => n.x + n.w / 2;
  links.forEach(({ a, b }, i) => {
    for (const [n, o, end] of [[a, b, "xa"], [b, a, "xb"]] as const) at.set(n, [...(at.get(n) ?? []), { i, end, d: mid(o) - mid(n) || (end === "xa" ? 0.01 : -0.01) }]);
  });
  for (const [n, list] of at) {
    const L = list.filter((p) => p.d < 0).sort((p, q) => q.d - p.d || p.i - q.i), R = list.filter((p) => p.d > 0).sort((p, q) => q.d - p.d || q.i - p.i);
    const all = [...L, ...R], step = Math.min(pitch, (n.w - 24) / Math.max(1, all.length));
    all.forEach((p, k) => { out[p.i][p.end] = mid(n) + (k - (all.length - 1) / 2) * step; });
  }
  return out;
}

/** 架構帶：本層的定義、下方組成零件、零件之間有方向的介面（走下方通道，兩端不一致加狀態標籤） */
function archBand(M: Model, y0: number, ownerId: string, decNode: DNode | null, ifs: U[], adoptNode: DNode | null) {
  const ow = M.U.get(ownerId)!, ch = ow.kids.map((k) => M.U.get(k)!).filter(Boolean), nodes: DNode[] = [], edges: DEdge[] = [];
  const ext = M.list.filter((e) => e.kind === "iface" && (e.a === ownerId || e.b === ownerId));
  const nm = (id: string | null) => (id ? M.U.get(id)?.name ?? "" : "");
  const ol = [`mass = ${fmt(ow.mass)} [kg]（配額 ${fmt(ow.alloc)}）`, ...ext.map((f) => clip(`port ${f.sn} ${f.a === ownerId ? "→ " + nm(f.b) : "← " + nm(f.a)}（${f.name}）`, 360))];
  const on = box(M, ow, 420, y0, 360, { lines: ol }); on.def = true; on.kw = "«part def» " + ow.sn; on.go = { el: ow.el.id };
  nodes.push(on);
  const py = y0 + nodeH(on) + 56, n = ch.length || 1, gap = 18, w = Math.max(60, Math.min(230, (1150 - (n - 1) * gap) / n)), x0 = 600 - (n * w + (n - 1) * gap) / 2;
  const row = ch.map((p, i) => ({ ...box(M, p, x0 + i * (w + gap), py, w), use: ow.uses[ow.kids.indexOf(p.id)] }));
  // 同一個定義有好幾個零件：每個框的代號不能重複，各自記住自己的零件使用
  row.forEach((r, i) => {
    const before = ch.slice(0, i).filter((p) => p.id === ch[i].id).length;
    if (before || ch[i].id === ownerId) { r.id += `#${before + 1}`; r.use = ow.uses.filter((_, j) => ow.kids[j] === ch[i].id)[before]; }
  });
  const rh = Math.max(40, ...row.map(nodeH)); row.forEach((r) => (r.hfix = rh)); nodes.push(...row);
  row.forEach((r) => edges.push({ f: on.id, fs: "b", t: r.id, ts: "t", k: "comp", my: py - 24 }));
  if (decNode) edges.push({ f: (adoptNode ?? decNode).id, fs: "b", fo: 0.5, t: on.id, ts: "t", to: 0.15, k: "rel", label: "採用 " + (M.U.get(decNode.id)?.sn ?? ""), my: y0 - 18 });
  const R = new Map([...row].reverse().map((r) => [r.el!, r])); // 介面只知道定義：接到第一個零件
  const inner = ifs.filter((f) => f.a && f.b && R.has(f.a) && R.has(f.b)), ends = inner.map((f) => ({ a: R.get(f.a!)!, b: R.get(f.b!)! })), xs = portXs(ends);
  const lanes = inner.map((f, i) => ({ f, ...ends[i], ...xs[i], bad: f.params.some((p) => !p.ok) }))
    .sort((p, q) => Math.abs(p.xa - p.xb) - Math.abs(q.xa - q.xb)); // 短的走上面，少跨過別條
  let lane = py + rh + 34;
  lanes.forEach(({ f, a, b, bad, xa, xb }, i) => {
    const text = `${f.sn} ${f.name}${bad ? " ⚠" : ""}`, room = (w: number) => w + 12, tw = textW(text, 10), need = room(tw + (bad ? 70 : 0));
    // 標籤只放在看得出是哪一條線的地方：自己的線段上（兩條穿過的線之間最寬的一段），不夠寬才放到緊貼自己直線的外側
    const lo = Math.min(xa, xb), hi = Math.max(xa, xb), cross = lanes.slice(i + 1).flatMap((l) => [l.xa, l.xb]);
    const stops = [...new Set([0, ...cross, lo, hi, WIDTH])].sort((p, q) => p - q);
    const gaps = stops.slice(1).map((x, n) => ({ x: stops[n], r: x, w: x - stops[n] }));
    const inside = gaps.filter((g) => g.x >= lo && g.r <= hi).sort((p, q) => q.w - p.w)[0];
    const right = gaps.find((g) => g.x === hi && g.w >= need), left = gaps.find((g) => g.r === lo && g.w >= need);
    let start = 0, over = false, shown = text;
    if (inside && inside.w >= need) start = inside.x + (inside.w - need) / 2 + 6;
    else if (right) start = right.x + 6;
    else if (left) start = left.r - need + 6;
    else { // 都放不下：「不一致」疊到標籤上面，標籤還是太長就截短
      const g = inside ?? { x: lo, w: hi - lo };
      over = bad;
      while (shown.length > 2 && room(textW(shown, 10)) > g.w) shown = shown.replace(/…$/, "").slice(0, -1) + "…";
      start = g.x + (g.w - textW(shown, 10)) / 2;
      if (over) lane += 22;
    }
    edges.push({ k: "iface", el: f.el.id, f: a.id, t: b.id, loop: ["b", i], bad, over, pts: [[xa, a.y + rh], [xa, lane], [xb, lane], [xb, b.y + rh]], label: shown, lx: start, ly: lane - 6, la: "start" });
    lane += 28;
  });
  return { nodes, edges, bottom: lane };
}

const REQ_CAT: Record<number, string> = { 3: "SystemRequirement", 4: "SubsystemRequirement", 5: "ComponentRequirement" };
const LOOP_ADD: Add[] = [{ label: "方案", category: "DesignAlternative" }, { label: "風險", category: "Risk" }, { label: "決策", category: "DesignDecision" }];
const loopLabel = "設計迴圈（提案 → 方案分析 → FMEA → 是否解決 → CAD／示意 → 計算 → 是否符合需求）";

/** 第 1 層：追溯欄位圖 */
export function specL1(M: Model): Spec {
  const els = M.inView("L1");
  const cols: [string, U[], number][] = [
    ["需求書", els.filter((e) => e.kind === "source"), 150],
    ["利害關係人・關注", els.filter((e) => e.kind === "stakeholder" || e.kind === "concern"), 185],
    ["使用情境", els.filter((e) => e.kind === "usecase"), 185],
    ["需要・目標", els.filter((e) => e.kind === "need" || e.kind === "goal"), 185],
    ["MOE", els.filter((e) => e.kind === "moe"), 180],
    ["任務需求・衝突", els.filter((e) => e.kind === "req" || e.kind === "conflict"), 190],
  ];
  const nodes: DNode[] = [], heads: Spec["heads"] = [], col = new Map<string, number>(); let x = 20;
  cols.forEach(([t, items, w], ci) => {
    heads!.push({ x, y: 52, t });
    column(items, x, 70, w, ci === 5 ? 24 : 10, (e, xx, yy, ww) => { col.set(e.id, ci); return box(M, e, xx, yy, ww, { tone: ci === 5 && e.kind === "req" ? "out" : undefined }); }).nodes.forEach((n) => nodes.push(n));
    x += w + 13;
  });
  const edges: DEdge[] = [];
  for (const e of els) for (const r of [...e.from, ...e.concerns, ...(e.stakeholder ? [e.stakeholder] : []), ...(e.req ? [e.req] : [])]) {
    const a = col.get(r), b = col.get(e.id);
    if (a == null || b == null || a === b) continue;
    const [L, R] = a < b ? [r, e.id] : [e.id, r];
    edges.push({ f: L, fs: "r", t: R, ts: "l", k: "trace" });
  }
  const bottom = Math.max(60, ...nodes.map((n) => n.y + nodeH(n)));
  return { label: "第 1 層　任務定義", nodes, edges, heads, zones: [{ y: 0, h: bottom + 4, label: "從需求書追溯到任務需求", add: [{ label: "利害關係人", category: "Stakeholder" }, { label: "期望", category: "Expectation" }, { label: "使用案例", category: "UseCase" }, { label: "需要", category: "Need" }, { label: "目標", category: "Goal" }, { label: "MOE", category: "MOE" }, { label: "任務需求", category: "MissionRequirement" }] }] };
}

/** 第 2 層：設計迴圈＋剖面節點＋模式 */
export function specL2(M: Model, live: Live | null = null): Spec {
  const els = M.inView("L2"), nodes: DNode[] = [], edges: DEdge[] = [];
  const mrs = M.list.filter((e) => e.kind === "req" && e.layer === 1);
  const acts = els.filter((e) => e.kind === "action").sort((a, b) => a.seq - b.seq);
  const L = loopBand(M, 56, els, { live, reqs: mrs, blocks: () => acts.map((a) => ({ id: a.id, sn: a.sn, name: `${label(a)}${a.name}`, sub: "" })) });
  nodes.push(...L.nodes); edges.push(...L.edges);
  const inp: DNode = { id: "in", x: 835, y: (() => { const t = L.nodes.find((n) => n.id === "tpm"); return t ? t.y + nodeH(t) + 24 : 56; })(), w: 190, kw: "上一層", name: "任務需求", lines: mrs.map((m) => clip(`${label(m)}${m.text || m.name}`, 190)), tone: "in", go: { view: "L1" } };
  nodes.push(inp);
  const loopBottom = Math.max(L.bottom, inp.y + nodeH(inp)) + 24;
  const ay = loopBottom + 60, aw = Math.max(60, Math.min(172, (1150 - (acts.length - 1) * 40) / Math.max(1, acts.length))), ag = acts.length > 1 ? (1150 - acts.length * aw) / (acts.length - 1) : 0;
  const an = acts.map((e, i) => box(M, e, 24 + i * (aw + Math.max(8, ag)), ay, aw));
  const ah = Math.max(40, ...an.map(nodeH)); an.forEach((n) => (n.hfix = ah)); nodes.push(...an);
  for (let i = 0; i < an.length - 1; i++) edges.push({ f: an[i].id, fs: "r", t: an[i + 1].id, ts: "l", k: "flow", label: i === 0 ? "then" : "" });
  if (L.adopt && an.length) edges.push({ f: L.adopt.id, fs: "b", t: an[Math.min(3, an.length - 1)].id, ts: "t", to: 0.5, k: "rel", label: "放行後展開", my: ay - 14 });
  const sts = els.filter((e) => e.kind === "state");
  // 轉移：往右的走上方、往左的走下方，每條一個通道
  const moves = sts.flatMap((s, i) => s.transitions.map((t) => ({ i, j: sts.findIndex((x) => x.id === t.to) }))).filter((t) => t.j >= 0);
  const fwd = moves.filter((t) => t.j > t.i), back = moves.filter((t) => t.j <= t.i), LANE = 12;
  const head = 28 + fwd.length * LANE, foot = 16 + back.length * LANE;
  const sy = ay + ah + 40 + head, sw = 330, sg = sts.length > 1 ? (1100 - sts.length * sw) / (sts.length - 1) : 0;
  const sn = sts.map((e, i) => box(M, e, 50 + i * (sw + Math.max(8, sg)), sy, sw));
  const sh = Math.max(40, ...sn.map(nodeH)); sn.forEach((n) => (n.hfix = sh));
  if (sts.length) nodes.push({ id: "mdf", x: 30, y: sy - head, w: 1140, hfix: head + sh + foot, frame: true, kw: "«state def»", name: "模式", lines: [], tone: "frame" });
  nodes.push(...sn);
  for (const [list, y, dir] of [[fwd, sy, -1], [back, sy + sh, 1]] as const) {
    const xs = portXs(list.map((t) => ({ a: sn[t.i], b: sn[t.j] })), 40);
    xs.map((x, i) => ({ ...x, f: sn[list[i].i].id, t: sn[list[i].j].id })).sort((p, q) => Math.abs(p.xa - p.xb) - Math.abs(q.xa - q.xb)).forEach(({ xa, xb, f, t }, n) => {
      const ly = y + dir * (14 + n * LANE);
      edges.push({ k: "flow", f, t, loop: [dir < 0 ? "t" : "b", n], pts: [[xa, y], [xa, ly], [xb, ly], [xb, y]] });
    });
  }
  return { label: "第 2 層　任務剖面", nodes, edges, zones: [
    { y: 10, h: loopBottom - 10, label: loopLabel, add: LOOP_ADD },
    { y: loopBottom + 10, h: sy + sh + foot + 14 - loopBottom, label: "任務剖面（決策後展開）：每個節點要做到什麼・模式", add: [{ label: "剖面節點", category: "MissionPhase" }, { label: "模式", category: "Mode" }] },
  ] };
}

/** 第 3–5 層：需求帶＋設計迴圈帶＋架構帶 */
export function specArch(M: Model, k: string, live: Live | null = null): Spec {
  const v = M.V.get(k)!, els = M.inView(k), nodes: DNode[] = [], edges: DEdge[] = [];
  const reqs = els.filter((e) => e.kind === "req");
  const up = [...new Set(reqs.flatMap((r) => r.from))].filter((id) => M.viewOf.get(id) !== k);
  const ow = M.U.get(v.owner!)!;
  const pv = v.parent ? M.V.get(v.parent) : undefined;
  const inl = [`配額 ≤ ${fmt(ow.alloc)} kg`, ...up.map((id) => { const u = M.U.get(id)!; return clip(`${label(u)}${u.text || u.name}`, 190); })];
  const inp: DNode = { id: "in", x: 24, y: 56, w: 190, kw: "上一層", name: `${pv?.short ?? ""} 給的`, lines: inl, tone: "in", go: { view: v.parent ?? "L2" } };
  nodes.push(inp);
  const G = grid(reqs, 286, 56, 4, 216, 12, 22, (e, x, y, w) => box(M, e, x, y, w));
  nodes.push(...G.nodes);
  if (G.nodes[0]) edges.push({ k: "derive", f: G.nodes[0].id, t: "in", pts: [[286, 56 + TOP], [214, 56 + TOP]], label: "«derive»" });
  const rb = Math.max(G.bottom, inp.y + nodeH(inp)) + 20;
  const L = loopBand(M, rb + 56, els, { owner: v.owner!, live, blocks: () => ow.kids.map((c) => M.U.get(c)!).filter(Boolean).map((c) => ({ id: c.id, sn: c.sn, name: c.name, sub: c.mass != null ? c.mass.toFixed(2) + " kg" : "" })) });
  nodes.push(...L.nodes); edges.push(...L.edges);
  const lb = L.bottom + 24;
  const A = archBand(M, lb + 50, v.owner!, L.dec, els.filter((e) => e.kind === "iface"), L.adopt);
  nodes.push(...A.nodes); edges.push(...A.edges);
  const zh = v.layer === 3 ? "系統需求（依剖面節點寫）" : v.layer === 4 ? "次系統需求（«derive» 上層需求＋#basis）" : "元件需求";
  return { label: v.title, nodes, edges, zones: [
    { y: 10, h: rb - 10, label: zh, add: [{ label: "需求", category: REQ_CAT[v.layer] ?? "ComponentRequirement" }] },
    { y: rb + 10, h: lb - rb - 10, label: loopLabel, add: LOOP_ADD },
    { y: lb + 10, h: A.bottom - lb + 6, label: "架構・介面・配額（決策後展開）", add: [{ label: v.layer >= 4 ? "元件" : "次系統", category: v.layer >= 4 ? "Component" : "Subsystem" }] },
  ] };
}

/** 一張圖的統計：需求數、待驗證數、決策狀態 */
export function viewStats(M: Model, k: string) {
  const els = M.inView(k), reqs = els.filter((e) => e.kind === "req"), pend = reqs.filter((r) => r.st !== "ok" && r.st !== "bad").length;
  const decs = els.filter((e) => e.kind === "decision"), hold = decs.filter((d) => d.gate !== "ok");
  const lines = [`需求 ${reqs.length} 條（待驗證 ${pend}）`];
  const mops = els.filter((e) => e.kind === "mop" || (e.kind === "tpm" && e.mop)), loose = mops.filter((m) => !m.mop?.moes.length).length;
  if (mops.length) lines.push(`MOP ${mops.length} 個${loose ? `（${loose} 個還沒追到 MOE）` : ""}`);
  if (decs.length) lines.push(clip("決策 " + decs.map((d) => d.chosen || d.name).join("、"), 230));
  return { lines, badge: (!decs.length ? null : hold.length ? ["喊卡中", "hold"] : ["已放行", "ok"]) as [string, string] | null, reqs: reqs.length, pend, hold };
}

/** 模型地圖：一層一列，系統 → 次系統 → 元件，點框打開那一層。列距依框高算。 */
export function specMap(M: Model): Spec {
  const nodes: DNode[] = [], edges: DEdge[] = [], zones: Zone[] = [], W = 230, X0 = 600 - W / 2 + 30;
  const mk = (id: string, k: string, x: number, kw: string, name: string, tone: Tone, extra: string[] = [], el?: string, use?: string): DNode => {
    const s = viewStats(M, k); return { ...(el ? { el } : {}), ...(use ? { use } : {}), id, x, y: 0, w: W, kw, name, lines: [...s.lines, ...extra], tone, badge: s.badge, go: { view: k } };
  };
  const mass = (u: U) => `質量 ${fmt(u.mass)}／配額 ${fmt(u.alloc)} kg`;
  // 同一個定義放進好幾個上層時，每一處都有一個框；代號不能重複，所以後面的加上序號，並記住自己的零件使用
  const nth = new Map<string, number>(), uid = (id: string) => { const n = (nth.get(id) ?? 0) + 1; nth.set(id, n); return n > 1 ? `${id}#${n}` : id; };
  const drill = (p: U) => p.kids.flatMap((c, i) => (M.V.has(viewKeyOfPart(c)) ? [{ u: M.U.get(c)!, use: p.uses[i] }] : []));
  const subs = M.systems.flatMap((sys) => drill(sys).map(({ u, use }) => ({ sys, p: u, use, id: uid("b:" + u.id) })));
  const n = Math.max(1, subs.length), gap = 34, x0 = 600 - (n * W + (n - 1) * gap) / 2 + 30;
  const subX = new Map<string, number>(); subs.forEach((b, i) => subX.set(b.id, x0 + i * (W + gap)));
  // 一列：上緣髮絲線與標題，下面放這一層的框；stack 是同一欄往下疊的框（同一次系統的元件）
  let y = 0;
  const row = (label: string, items: DNode[], stack?: DNode[][]) => {
    const top = y + 44; let bottom = top;
    for (const it of items) { it.y = top; bottom = Math.max(bottom, top + nodeH(it)); }
    for (const col of stack ?? []) { let cy = top; for (const it of col) { it.y = cy; cy += nodeH(it) + 28; bottom = Math.max(bottom, it.y + nodeH(it)); } }
    nodes.push(...items, ...(stack ?? []).flat());
    zones.push({ y, h: bottom + 24 - y, label });
    y = bottom + 24;
  };
  row("第 1 層　任務定義", [mk("m1", "L1", X0, "任務定義", "需求書 → 任務需求", "build")]);
  row("第 2 層　任務剖面", [mk("m2", "L2", X0, "任務剖面", "剖面候選 → 節點與模式", "build")]);
  edges.push({ f: "m1", fs: "b", t: "m2", ts: "t", k: "flow", label: "任務需求" });
  row("第 3 層　系統", M.systems.map((s, si) => {
    const xs = subs.filter((b) => b.sys === s).map((b) => subX.get(b.id)!);
    const cx = xs.length ? (Math.min(...xs) + Math.max(...xs) + W) / 2 - W / 2 : X0 + si * (W + gap);
    edges.push({ f: "m2", fs: "b", t: "s:" + s.id, ts: "t", k: "flow", label: "剖面產出" });
    return mk("s:" + s.id, viewKeyOfPart(s.id), cx, "«part def» " + s.sn, s.name, "out", [mass(s)], s.id);
  }));
  row("第 4 層　次系統", subs.map(({ sys, p, use, id }) => {
    const others = p.kids.filter((c) => !M.V.has(viewKeyOfPart(c))).length;
    edges.push({ f: "s:" + sys.id, fs: "b", t: id, ts: "t", k: "comp" });
    return mk(id, viewKeyOfPart(p.id), subX.get(id)!, "«part» " + p.sn, p.name, "out", [mass(p), `其他零件 ${others} 個`], p.id, use);
  }));
  row("第 5 層　元件", [], subs.map(({ p, id }) => drill(p).map(({ u: c, use }) => {
    const cid = uid("c:" + c.id);
    edges.push({ f: id, fs: "b", t: cid, ts: "t", k: "comp" });
    return mk(cid, viewKeyOfPart(c.id), subX.get(id)!, "«part» " + c.sn, c.name, "out", [mass(c)], c.id, use);
  })));
  return { label: "模型地圖", nodes, edges, zones };
}

export function specFor(M: Model, k: string, live: Live | null = null): Spec | null {
  if (k === "map") return specMap(M);
  if (k === "L1") return specL1(M);
  if (k === "L2") return specL2(M, live);
  return M.V.has(k) ? specArch(M, k, live) : null;
}
