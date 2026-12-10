// 模型頁（C＋D）：從解析結果推出「層級圖」要用的資料。
// 一層一張圖：第 1 層任務定義、第 2 層任務剖面、每個系統、每個次系統、每個有組成零件的元件。
// 每個元素歸到一張圖：需求看滿足者、TPM 與介面看所在的定義，方案、風險、決策、衝突順著關係找到已歸屬的鄰居（同層優先）。
import type { Element, Relation, View } from "../../api.ts";
import { verdictLookup, verdictOf, worstRow } from "../../verdict.ts";
import type { SatRow, Verdict } from "../../verdict.ts";
import { criterionKey, isMop, mopGraph, tpmInfo } from "../../mop.ts";

export type UKind = "source" | "stakeholder" | "concern" | "usecase" | "need" | "goal" | "moe" | "req" | "alt" | "trade" | "risk" | "decision" | "tpm" | "mop" | "part" | "iface" | "conflict" | "action" | "state";
export type St = "ok" | "pend" | "bad";
export interface Variant { id: string; name: string; picked: boolean; rejectWhy: string; scores: Record<string, number>; adj: Record<string, number> }
export interface Crit { id: string; name: string; w: number; scale: string; key: string }
export interface Param { p: string; a: string; b: string; ok: boolean }
/** 圖上的一個元素（id 是解析器的元素 id；trade 是合成的：每個有準則的設計方案一張比較表） */
export interface U {
  id: string; sn: string; kind: UKind; layer: number; name: string; text: string; why: string; judge: string; el: Element;
  from: string[]; basis: string[]; sat: string | null; expr: string; st: St | null;
  variants: Variant[]; vkind: string; crit: Crit[]; alt: string | null; merged: string[]; dec: string | null; sens: string;
  L: number | null; C: number | null; L2: number | null; C2: number | null; mitig: string; fix: string; state: string; targets: string[];
  chosen: string; by: string; on: string; gate: "ok" | "hold"; holdWhy: string;
  vals: { gate: string; v: number }[]; thr: number | null; dir: "le" | "ge"; unit: string; req: string | null;
  alloc: number | null; mass: number | null; owner: string; parent: string | null; kids: string[]; /** 和 kids 對應的零件使用（同一個定義可以用好幾次） */ uses: string[];
  a: string | null; b: string | null; params: Param[]; type: string; agreeA: string; agreeB: string;
  seq: number; next: string | null; transitions: { to: string; on: string }[];
  stakeholder: string | null; actors: string[]; concerns: string[]; abnormal: boolean;
  moe: { min: string; full: string; ext: string; current: string; unit: string } | null;
  /** MOE、MOP、需求的連結（Mars 2026-12-10）：MOP／TPM 往上連到的（up）、追到的 MOE（moes）、量它的需求（reqs）；
   *  MOE 是追到它的 MOP（below）；需求是它所量的 MOP（measures）。元素 id */
  mop: { up: string[]; moes: string[]; reqs: string[]; below: string[]; measures: string[] } | null;
}
export interface LView { k: string; layer: number; title: string; short: string; parent: string | null; owner: string | null }
export interface Model {
  U: Map<string, U>; list: U[]; views: LView[]; V: Map<string, LView>; viewOf: Map<string, string>;
  inView: (k: string) => U[]; back: Map<string, string[]>; systems: U[]; drillKids: (pid: string) => U[];
  /** 元素所在的圖（零件：上層定義的圖） */
  where: (id: string) => string | null;
}

const num = (s: string | undefined): number | null => { if (s == null) return null; const m = String(s).match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const REQ_LAYER: Record<string, number> = { MissionRequirement: 1, SystemRequirement: 3, SubsystemRequirement: 4, ComponentRequirement: 5 };
const LAYER_TAG: Record<string, number> = { mission: 2, system: 3, subsystem: 4, component: 5 };
/** 專案啟用的 TPM 節點欄位（server/metamodel.ts 的 TPM_GATES） */
const TPM_FIELDS: [string, string][] = [["proposal", "atProposal"], ["mdr", "atMDR"], ["pdr", "atPDR"], ["cdr", "atCDR"], ["trr", "atTRR"], ["frr", "atFRR"]];
export const GATE_ZH: Record<string, string> = { proposal: "提案", mdr: "MDR", pdr: "PDR", cdr: "CDR", trr: "TRR", frr: "FRR" };

/** 需求狀態：有 constraint 就只看解析器的判定（有一個不成立就是不通過，有一個未判定就是待驗證）；
 *  沒有 constraint 就是 null（未判定）：解析器的 holds 和手動標的 verifyStatus 都不算結果，標示只留在模型裡當紀錄（Mars 2026-11-30）。 */
export function reqStatus(e: Element, satisfaction: View["analysis"]["satisfaction"]): St | null {
  const judged = satisfaction.filter((x) => !x.noConstraint && (x.requirement === e.qualifiedName || x.requirement === e.qualifiedName.replace(/^Project::/, "")));
  if (!judged.length) return null;
  return ({ fails: "bad", holds: "ok", undecided: "pend" } as const)[verdictOf(worstRow(judged, () => true)!)];
}

function blank(e: Element, kind: UKind, layer: number): U {
  return {
    id: e.id, sn: e.shortName ?? "", kind, layer, name: e.name, text: e.doc ?? "", why: e.attrs.why ?? "", judge: e.attrs.judge ?? "", el: e,
    from: [], basis: [], sat: null, expr: "", st: null, variants: [], vkind: "", crit: [], alt: null, merged: [], dec: null, sens: "",
    L: null, C: null, L2: null, C2: null, mitig: "", fix: "", state: "", targets: [], chosen: "", by: "", on: "", gate: "ok", holdWhy: "",
    vals: [], thr: null, dir: "le", unit: "", req: null, alloc: null, mass: null, owner: "", parent: null, kids: [], uses: [],
    a: null, b: null, params: [], type: "", agreeA: "", agreeB: "", seq: 0, next: null, transitions: [],
    stakeholder: null, actors: [], concerns: [], abnormal: false, moe: null, mop: null,
  };
}

export function buildModel(view: View): Model {
  const a = view.analysis;
  const els = a.elements.filter((e) => !e.shared && e.file !== "JRI.sysml");
  const byId = new Map(els.map((e) => [e.id, e]));
  const rel = a.relations;
  const out = (id: string, kinds?: string[]) => rel.filter((r) => r.from === id && (!kinds || kinds.includes(r.kind)));
  const inn = (id: string, kinds?: string[]) => rel.filter((r) => r.to === id && (!kinds || kinds.includes(r.kind)));
  const U = new Map<string, U>();
  const put = (u: U) => { U.set(u.id, u); return u; };

  // 零件定義與組成
  const defs = els.filter((e) => e.kind === "PartDefinition" && ["System", "Subsystem", "Component"].includes(e.category ?? ""));
  const defIds = new Set(defs.map((d) => d.id));
  const childUses = (d: Element) => els.flatMap((x) => { const t = x.owner === d.id && x.kind === "PartUsage" ? x.typeIds.find((y) => defIds.has(y)) : undefined; return t ? [{ use: x.id, def: t }] : []; });
  const kidsOf = new Map(defs.map((d) => [d.id, childUses(d)]));
  // 上層關係不能繞回自己（模型允許組成繞一圈）：會繞回來的那幾條最後才看，類別高的當上層，接上去會成圈的就不算。kids 照樣列出，只有 parent 斷開。
  const reaches = (from: string, to: string) => { const seen = new Set<string>(), todo = [from]; while (todo.length) { const x = todo.pop()!; if (x === to) return true; if (seen.has(x)) continue; seen.add(x); todo.push(...(kidsOf.get(x) ?? []).map((k) => k.def)); } return false; };
  const parentOf = new Map<string, string>();
  const links = defs.flatMap((d) => kidsOf.get(d.id)!.map((k) => ({ d: d.id, c: k.def, rank: ["System", "Subsystem", "Component"].indexOf(d.category ?? ""), loop: false })));
  for (const l of links) l.loop = reaches(l.c, l.d);
  for (const l of [...links.filter((x) => !x.loop), ...links.filter((x) => x.loop).sort((x, y) => x.rank - y.rank)]) {
    if (parentOf.has(l.c)) continue;
    let top: string | undefined = l.d;
    while (top && top !== l.c) top = parentOf.get(top);
    if (top !== l.c) parentOf.set(l.c, l.d);
  }
  for (const d of defs) {
    const u = put(blank(d, "part", d.category === "System" ? 3 : d.category === "Subsystem" ? 4 : 5));
    u.parent = parentOf.get(d.id) ?? null; u.kids = kidsOf.get(d.id)!.map((k) => k.def); u.uses = kidsOf.get(d.id)!.map((k) => k.use); u.mass = num(d.attrs.mass); u.alloc = num(d.attrs.massBudget ?? d.attrs.massLimit); u.owner = d.attrs.owner ?? "";
  }
  // 零件的層＝它自己那張圖的層：最上層依類別（系統 3、次系統 4、元件 5），往下每一層加一，最多到 5
  const CAT_LAYER: Record<string, number> = { System: 3, Subsystem: 4, Component: 5 };
  const layerOf = (id: string, n = 0): number => { const p = parentOf.get(id); return p && n < 20 ? Math.min(5, layerOf(p, n + 1) + 1) : CAT_LAYER[byId.get(id)?.category ?? ""] ?? 5; };
  for (const u of U.values()) if (u.kind === "part") u.layer = layerOf(u.id);

  // 滿足者：定義本身，或 satisfy … by 實例路徑 指到的零件用法（順著型別對到定義）
  const satisfier = (reqId: string) => inn(reqId, ["satisfy"]).map((r) => r.from).map((f) => (defIds.has(f) ? f : byId.get(f)?.typeIds.find((t) => defIds.has(t)))).find((f): f is string => !!f) ?? null;
  const ports = els.filter((e) => e.kind === "PortUsage" && e.shortName);
  const g = mopGraph(a.elements, rel);
  const ids = (l: readonly { id: string }[]) => l.map((x) => x.id);
  for (const e of els) {
    const c = e.category ?? "";
    let u: U | null = null;
    if (e.kind === "RequirementUsage" && !c) u = blank(e, "source", 1);
    else if (c === "Stakeholder" && /Usage$/.test(e.kind)) { u = blank(e, "stakeholder", 1); u.text = e.attrs.role ?? e.doc ?? ""; }
    else if (c === "Expectation") { u = blank(e, "concern", 1); u.stakeholder = out(e.id, ["trace"]).find((r) => r.form === "stakeholder")?.to ?? null; }
    else if (c === "UseCase" && /Usage$/.test(e.kind)) { u = blank(e, "usecase", 1); u.actors = out(e.id, ["trace"]).filter((r) => r.form === "actor").map((r) => r.to); u.abnormal = e.attrs.abnormal === "true"; }
    else if (c === "Need") u = blank(e, "need", 1);
    else if (c === "Goal" || c === "Objective") u = blank(e, "goal", 1);
    else if (c === "MOE") { u = blank(e, "moe", 1); u.moe = { min: e.attrs.threshold ?? "", full: e.attrs.goal ?? "", ext: e.attrs.stretch ?? "", current: e.attrs.current ?? "", unit: e.attrs.unit ?? "" }; u.req = out(e.id, ["refine"])[0]?.to ?? null;
      u.mop = { up: [], moes: [], reqs: [], below: ids(g.mopsOf(e)), measures: [] }; }
    else if (c in REQ_LAYER && e.kind === "RequirementUsage") {
      u = blank(e, "req", REQ_LAYER[c]); u.expr = e.attrs.condition ?? ""; u.sat = satisfier(e.id);
      u.st = reqStatus(e, a.satisfaction); u.mop = { up: [], moes: [], reqs: [], below: [], measures: ids(g.measured(e)) };
    } else if (c === "DesignAlternative" && e.kind === "PartDefinition") { u = blank(e, "alt", LAYER_TAG[e.attrs.layer ?? ""] ?? 3); u.vkind = e.doc.includes("做法") ? "action" : "part"; u.sens = e.attrs.sensitivity ?? ""; }
    else if (c === "Risk") {
      u = blank(e, "risk", LAYER_TAG[e.attrs.layer ?? ""] ?? 3);
      u.L = num(e.attrs.likelihood); u.C = num(e.attrs.severity); u.L2 = num(e.attrs.residualLikelihood); u.C2 = num(e.attrs.residualSeverity);
      u.mitig = e.attrs.mitigation ?? ""; u.fix = e.attrs.fixNote ?? ""; u.state = e.attrs.status ?? ""; u.text = e.attrs.effect ?? e.doc;
      u.targets = out(e.id, ["trace", "fix"]).map((r) => r.to);
    } else if (c === "DesignDecision") {
      u = blank(e, "decision", LAYER_TAG[e.attrs.layer ?? ""] ?? 3);
      u.by = e.attrs.decidedBy ?? ""; u.on = e.attrs.decidedOn ?? ""; u.gate = e.attrs.releaseStatus === "hold" ? "hold" : "ok"; u.holdWhy = e.attrs.holdReason ?? "";
    } else if (e.kind === "ItemUsage" && !c && e.attrs.conflictState != null) { u = blank(e, "conflict", LAYER_TAG[e.attrs.layer ?? ""] ?? 3); u.state = e.attrs.conflictState; u.targets = out(e.id, ["trace"]).map((r) => r.to); }
    else if (e.tags.includes("TPM") || isMop(e)) {
      // MOP 掛在所屬結構上（Mars 2026-12-10）；標成 TPM 的，門檻與餘裕取自細化它的需求（舊格式退回 @TPM target）
      u = blank(e, e.tags.includes("TPM") ? "tpm" : "mop", 3);
      u.vals = TPM_FIELDS.filter(([gate, f]) => view.project.gates.includes(gate) && e.attrs[f] != null).map(([gate, f]) => ({ gate, v: Number(e.attrs[f]) }));
      const info = tpmInfo(e, g, view.project.gates);
      u.dir = info.dir; u.thr = info.thr; u.unit = info.unit;
      u.req = info.req?.id ?? out(e.id, ["trace"])[0]?.to ?? null;
      u.mop = { up: ids(g.up(e)), moes: ids(g.moesOf(e)), reqs: ids(g.reqsOf(e)), below: ids(g.below(e)), measures: [] };
    } else if (e.kind === "InterfaceUsage") {
      u = blank(e, "iface", 3); u.type = e.attrs.kind ?? "";
      const end = (side: string) => ports.find((p) => p.shortName === `${e.shortName}-${side}`)?.owner ?? null;
      u.a = end("A"); u.b = end("B"); u.agreeA = e.attrs.agreedA ?? ""; u.agreeB = e.attrs.agreedB ?? "";
      for (let i = 1; e.attrs[`param${i}`] != null; i++) u.params.push({ p: e.attrs[`param${i}`], a: e.attrs[`param${i}A`] ?? "", b: e.attrs[`param${i}B`] ?? "", ok: e.attrs[`param${i}Ok`] !== "false" });
    } else if (c === "MissionPhase" && e.kind === "ActionUsage") u = blank(e, "action", 2);
    else if (c === "Mode" && e.kind === "StateUsage") u = blank(e, "state", 2);
    if (u) put(u);
  }
  // 關係：derive、basis、需要／目標的來源、關注、決策
  for (const u of U.values()) {
    u.from = out(u.id, ["derive"]).map((r) => r.to).filter((t) => U.has(t));
    u.basis = out(u.id, ["basis"]).map((r) => r.to).filter((t) => U.has(t));
    if (u.kind === "concern") u.from.push(...out(u.id, ["trace"]).filter((r) => !r.form).map((r) => r.to).filter((t) => U.has(t)));
    if (u.kind === "usecase") u.concerns = out(u.id, ["trace"]).filter((r) => !r.form && U.get(r.to)?.kind === "concern").map((r) => r.to);
  }
  // 剖面節點的順序、模式的轉移
  const acts = [...U.values()].filter((u) => u.kind === "action");
  for (const u of acts) u.next = out(u.id, ["succession"]).map((r) => r.to).find((t) => U.has(t)) ?? null;
  const firsts = acts.filter((u) => !acts.some((x) => x.next === u.id));
  let seq = 0; for (const f of firsts) for (let cur: U | undefined = f, n = 0; cur && n < 50; cur = cur.next ? U.get(cur.next) : undefined, n++) if (!cur.seq) cur.seq = ++seq;
  for (const u of [...U.values()].filter((x) => x.kind === "state")) u.transitions = out(u.id, ["transition"]).filter((r) => U.has(r.to)).map((r) => ({ to: r.to, on: "" }));

  // 方案與比較：候選、準則（連到方案的需求）、分數、決策
  const decisions = [...U.values()].filter((u) => u.kind === "decision");
  for (const alt of [...U.values()].filter((u) => u.kind === "alt")) {
    const vs = els.filter((x) => x.owner === alt.id && x.kind === "PartUsage");
    const chosen = new Set(decisions.flatMap((d) => out(d.id, ["trace"]).map((r) => r.to)));
    alt.variants = vs.map((v) => ({ id: v.id, name: v.name, picked: chosen.has(v.id), rejectWhy: v.attrs.rejectWhy ?? "", scores: {}, adj: {} }));
    // 準則：需求，或性能量度（MOP，量測；Mars 2026-12-10）
    const critEls = out(alt.id, ["trace", "derive", "refine"]).map((r) => byId.get(r.to)).filter((x): x is Element => !!x && ((/Requirement|MOP/.test(x.category ?? "") && x.kind === "RequirementUsage") || isMop(x)));
    alt.crit = critEls.map((c) => ({ id: c.id, name: c.name, w: Number(c.attrs.weight ?? 1), key: (criterionKey(c) ?? "score_").slice(6),
      scale: ["1", "3", "5"].filter((k) => c.attrs[`scale${k}`]).map((k) => `${k}＝${c.attrs[`scale${k}`]}`).join("；") }));
    for (const v of alt.variants) { const ve = byId.get(v.id)!; for (const c of alt.crit) { const s = num(ve.attrs[`score_${c.key}`]); if (s != null) v.scores[c.id] = s; const j = num(ve.attrs[`adjusted_${c.key}`]); if (j != null) v.adj[c.id] = j; } }
    const dec = decisions.find((d) => out(d.id, ["trace"]).some((r) => r.to === alt.id || alt.variants.some((v) => v.id === r.to)));
    if (dec) { dec.alt = alt.id; dec.chosen = alt.variants.find((v) => v.picked && out(dec.id, ["trace"]).some((r) => r.to === v.id))?.name ?? ""; }
    if (alt.crit.length) {
      // 比較表：可以有一個套件連到方案；沒有就用方案本身
      const pkg = inn(alt.id, ["trace"]).map((r) => byId.get(r.from)).find((x) => x?.kind === "Package");
      const t = blank(pkg ?? alt.el, "trade", alt.layer);
      t.id = `trade:${alt.id}`; t.alt = alt.id; t.crit = alt.crit; t.variants = alt.variants; t.dec = dec?.id ?? null; t.sens = alt.sens;
      t.name = pkg?.name ?? `${alt.name}比較`; t.sn = pkg?.shortName ?? "";
      t.merged = pkg ? out(pkg.id, ["trace"]).map((r) => r.to).filter((x) => U.get(x)?.kind === "req") : [];
      put(t);
    }
  }

  // ── 視圖 ──
  const views: LView[] = [
    { k: "L1", layer: 1, title: "第 1 層　任務定義", short: "任務定義", parent: null, owner: null },
    { k: "L2", layer: 2, title: "第 2 層　任務剖面", short: "任務剖面", parent: "L1", owner: null },
  ];
  const parts = [...U.values()].filter((u) => u.kind === "part");
  const hasView = (p: U) => p.layer === 3 || p.layer === 4 || (p.layer === 5 && p.kids.length > 0);
  const vk = (id: string) => `p:${id}`;
  const order = (p: U): string => (p.parent ? order(U.get(p.parent)!) + "/" : "") + p.name;
  for (const p of parts.filter(hasView).sort((x, y) => x.layer - y.layer || order(x).localeCompare(order(y)))) {
    const zh = p.layer === 3 ? "系統" : p.layer === 4 ? "次系統" : "元件";
    let parent: string | null = "L2";
    for (let q = p.parent; q; q = U.get(q)?.parent ?? null) if (hasView(U.get(q)!)) { parent = vk(q); break; }
    views.push({ k: vk(p.id), layer: p.layer, title: `第 ${p.layer} 層　${zh}：${p.name}`, short: p.name, parent, owner: p.id });
  }
  const V = new Map(views.map((v) => [v.k, v]));
  const viewOf = new Map<string, string>();
  const defView = (id: string | null): string | null => { for (let q = id; q; q = U.get(q)?.parent ?? null) if (V.has(vk(q))) return vk(q); return null; };
  const atLayer = (id: string | null, layer: number): string | null => {
    for (let q = id; q; q = U.get(q)?.parent ?? null) { const v = V.get(vk(q)); if (v && v.layer <= layer) return v.k; }
    return defView(id);
  };
  for (const u of U.values()) {
    if (["source", "stakeholder", "concern", "usecase", "need", "goal", "moe"].includes(u.kind) || (u.kind === "req" && u.layer === 1)) viewOf.set(u.id, "L1");
    else if (u.kind === "action" || u.kind === "state") viewOf.set(u.id, "L2");
    else if (u.kind === "conflict" && u.layer <= 2) viewOf.set(u.id, "L1");
    else if (u.kind === "req" && u.sat) { const v = atLayer(u.sat, u.layer); if (v) viewOf.set(u.id, v); }
    else if (u.kind === "tpm" || u.kind === "mop" || u.kind === "iface") { const v = defView(u.el.owner); if (v) viewOf.set(u.id, v); }
    else if (u.kind === "part" && V.has(vk(u.id))) viewOf.set(u.id, vk(u.id));
    else if (u.kind === "part") { const v = defView(u.parent); if (v) viewOf.set(u.id, v); }
    else if (["alt", "risk", "decision"].includes(u.kind) && u.layer <= 2) viewOf.set(u.id, "L2");
  }
  // 其餘（方案、比較、風險、決策、衝突、沒有滿足者的需求）：順著關係找已歸屬的鄰居，同層優先
  const nb = (id: string) => [...rel.filter((r) => r.from === id).map((r) => r.to), ...rel.filter((r) => r.to === id).map((r) => r.from)];
  const tradeOf = (u: U) => (u.kind === "trade" ? [u.alt!, ...u.merged] : []);
  // 同層找不到鄰居時：同層、而且套件相同的元素最多的那張圖（例如掛在系統層介面上的次系統風險，回到它所在次系統的圖）
  const pkgOf = (e: Element) => { const q = e.qualifiedName.split("::"); return q[0] === "Project" ? q.slice(0, 2).join("::") : q[0]; };
  const byPackage = (u: U): string | undefined => {
    const count = new Map<string, number>();
    for (const [id, k] of viewOf) { const x = U.get(id); if (x && V.get(k)!.layer === u.layer && pkgOf(x.el) === pkgOf(u.el)) count.set(k, (count.get(k) ?? 0) + 1); }
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  for (let round = 0; round < 6; round++) {
    let changed = false;
    for (const u of U.values()) {
      if (viewOf.has(u.id)) continue;
      const cands = [...nb(u.el.id), ...tradeOf(u), ...(u.kind === "alt" ? [`trade:${u.id}`] : [])].map((x) => viewOf.get(x)).filter((x): x is string => !!x);
      const same = cands.find((k) => V.get(k)!.layer === u.layer) ?? (round >= 3 ? byPackage(u) ?? cands[0] : undefined);
      if (same) { viewOf.set(u.id, same); changed = true; }
    }
    if (!changed && round >= 3) break;
  }
  // 被誰引用：所有指向它的關係（含 satisfy 的滿足者）
  const back = new Map<string, string[]>();
  for (const r of rel) if (U.has(r.from) && U.has(r.to)) back.set(r.to, [...(back.get(r.to) ?? []), r.from]);
  const list = [...U.values()];
  const inView = (k: string) => list.filter((u) => viewOf.get(u.id) === k);
  const systems = parts.filter((p) => !p.parent && p.layer === 3);
  const drillKids = (pid: string) => (U.get(pid)?.kids ?? []).map((k) => U.get(k)!).filter((p) => p && V.has(vk(p.id)));
  const where = (id: string) => { const u = U.get(id); if (!u) return null; if (u.kind === "part") return defView(u.parent) ?? viewOf.get(id) ?? null; return viewOf.get(id) ?? null; };
  return { U, list, views, V, viewOf, inView, back, systems, drillKids, where };
}

export const viewKeyOfPart = (id: string) => `p:${id}`;

/** 一張層級圖裡需求的判定統計（首頁次系統卡）：需求就是模型頁那一層列出的那些，每條算一次；沒有滿足者或沒有 constraint 的是未判定。 */
export function layerVerdicts(M: Model, k: string, satisfaction: readonly SatRow[]): Record<Verdict, number> {
  const of = verdictLookup(satisfaction), n: Record<Verdict, number> = { holds: 0, fails: 0, undecided: 0 };
  for (const u of M.inView(k)) if (u.kind === "req") n[of(u.el) || "undecided"]++;
  return n;
}
export type { Relation };

/** 喊卡範圍（Mars 2026-11-27）：元素所在的層，加上它往上的層鏈上，所有喊卡中的決策 id。
 *  例：推進次系統的需求會看到系統層與推進層的喊卡，看不到航電或推進底下元件的。元素還沒歸到任何一層時是空的。 */
export function holdScope(M: Model, elementId: string): string[] {
  const start = M.U.get(elementId)?.kind === "part" && M.V.has(viewKeyOfPart(elementId)) ? viewKeyOfPart(elementId) : M.where(elementId);
  const chain = new Set<string>();
  for (let v = start ? M.V.get(start) : undefined; v; v = v.parent ? M.V.get(v.parent) : undefined) chain.add(v.k);
  return M.list.filter((u) => u.kind === "decision" && u.gate === "hold" && chain.has(M.viewOf.get(u.id) ?? "")).map((u) => u.id);
}
