// 把層級圖（layout.ts 的 Spec）轉成舊畫布（Diagram.tsx）用的資料。畫布的操作完全照舊，這裡只決定：
// 有哪些框和線、一開始放哪裡、區帶包住哪些框、沒選關係時拉線建立什麼、框代表定義時實際連到哪個零件。
// 框的代號就是元素 id，所以選取、拉線、刪除、協作標示都和自訂圖一樣；沒有元素的工具框用 tool: 開頭的代號。
import type { Analysis, View } from "../../api.ts";
import { composeEdge, PKG_TAB, relEdge } from "../../model.ts";
import type { Band, DiagramDef, GEdge, GNode, Graph, LayerBase, Spot } from "../../model.ts";
import { relationChoices, relIndex, whyNot } from "../../relations.ts";
import { nodeH } from "./layout.ts";
import type { DEdge, DNode, Go, Spec } from "./layout.ts";
import { defaultParent, REST } from "./place.ts";
import type { Placing } from "./place.ts";
import { nodeSvg } from "./svgString.ts";
import type { Model } from "./views.ts";

const SNAP = 12;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
/** 初始位置把層級圖的間距拉開：原本的間距是給固定版面用的（最小 10px），靠齊 12px 後會碰在一起，從框邊中間拉出來的線也沒有地方走。相對位置不變。 */
const SX = 1.2, SY = 1.15;

/** 存位置與標註的鍵：有對象的圖用完整名稱（和舊圖的 ibd:<完整名稱> 同一種做法），元素 id 太長會超過上限 */
export function layerKey(M: Model, k: string): string {
  const owner = M.V.get(k)?.owner, u = owner ? M.U.get(owner) : undefined;
  return u ? `p:${u.el.qualifiedName}` : k;
}

const TABLE: Record<string, string> = { fmea: "FMEA 表", trade: "比較表", conflicts: "衝突表", params: "參數表", formula: "公式表" };
function goOf(n: DNode): GNode["go"] {
  const g: Go | undefined = n.go;
  if (!g) return undefined;
  if ("table" in g) return { text: `${TABLE[g.table] ?? "表格"} ▸`, to: g };
  if ("view" in g) return { text: n.el && !n.tool ? "打開下一層 ▸" : n.kw === "上一層" ? "打開上一層 ▸" : "打開 ▸", to: g };
  return n.el && !n.tool ? undefined : { text: "看元素 ▸", to: g };
}

/** 圖上的線可能代表哪些關係 */
const MATCH: Partial<Record<DEdge["k"], string[]>> = { flow: ["succession", "transition"], fb: ["fix"], trace: ["derive", "trace", "refine", "basis", "include"] };
/** 一直用完整的墨色畫的關係；其他的畫淡一點，圖才看得清楚 */
const STRUCTURE = new Set(["compose", "connect", "succession", "transition", "include"]);
const REQ = /^Requirement(Usage|Definition)$/;

export function layerDef(view: View, M: Model, P: Placing, k: string, spec: Spec, title: string): DiagramDef {
  const a: Analysis = view.analysis, byId = new Map(a.elements.map((e) => [e.id, e]));
  const subject = M.V.get(k)?.owner ?? null;

  // ── 框 ──
  const real = (n: DNode) => !!n.el && !n.tool && byId.has(n.el);
  const times = new Map<string, number>();
  for (const n of spec.nodes) if (real(n)) times.set(n.el!, (times.get(n.el!) ?? 0) + 1);
  /** 畫布上的框：id → 層級圖的框 */
  const N = new Map<string, DNode>();
  /** 層級圖的框代號 → 畫布的框代號。同一個零件使用畫了兩次的，合成一個框 */
  const idOf = new Map<string, string>();
  for (const n of spec.nodes) {
    if (n.frame) continue;
    const id = !real(n) ? `tool:${n.key ?? n.id}` : times.get(n.el!)! > 1 && n.use ? n.use : n.el!;
    idOf.set(n.id, id);
    if (!N.has(id)) N.set(id, n);
  }
  const nodes: GNode[] = [...N].map(([id, n]) => {
    const d: DNode = { ...n, w: Math.round(n.w), lines: n.lines.filter((l) => l !== "▸ 打開下一層") }; // 換成框上的按鈕
    d.hfix = Math.ceil(nodeH(n));
    const el = real(n) ? byId.get(id) ?? null : null;
    return {
      id, el, shape: n.def ? "def" : "usage", keyword: n.kw ?? "", name: n.name, title: [n.name], compartments: [], width: d.w, height: d.hfix,
      draw: (x, y, print, selected) => `<g class="ld">${nodeSvg({ ...d, x, y }, selected, !print)}</g>`,
      go: goOf(n), was: el ? [n.el!, ...(n.use ? [n.use] : [])].filter((x) => x !== id) : undefined,
    };
  });
  const elOf = (id: string) => (N.has(id) && real(N.get(id)!) ? N.get(id)!.el! : id);
  const byEl = new Map<string, string>(), byUse = new Map<string, string>();
  for (const [id, n] of N) if (real(n)) { if (!byEl.has(n.el!)) byEl.set(n.el!, id); if (n.use && !byUse.has(n.use)) byUse.set(n.use, id); }
  const boxOf = (id: string): string | null => {
    const hit = byUse.get(id) ?? byEl.get(id);
    if (hit) return hit;
    const e = byId.get(id);
    if (e?.kind !== "PartUsage") return null;
    const t = e.typeIds.find((x) => byEl.has(x));
    return t ? byEl.get(t)! : e.owner && byId.get(e.owner)?.category === "DesignAlternative" ? byEl.get(e.owner) ?? null : null; // 候選畫在設計方案裡
  };

  // ── 線 ──
  // 圖上本來就有的線，對得上模型關係就可以選取與刪除；對不上的是工具為了說明流程畫的，不能選。
  // 其餘兩端都在這張圖上的關係另外畫出來，和自訂圖一樣。
  const rels = a.relations.map((r, i) => ({ g: relEdge(r, i), f: boxOf(r.from), t: boxOf(r.to), used: false }))
    .filter((r): r is typeof r & { f: string; t: string } => !!r.f && !!r.t && (r.f !== r.t || r.g.source === r.g.target));
  const parts = new Map(a.elements.filter((u) => u.kind === "PartUsage" && byId.get(u.owner ?? "")?.kind === "PartDefinition").map((u) => [u.id, u]));
  const drawnUse = new Set<string>();
  const edges: GEdge[] = [];
  const ids = new Set<string>();
  const add = (e: GEdge) => { let id = e.id; for (let n = 2; ids.has(id); n++) id = `${e.id}#${n}`; ids.add(id); edges.push({ ...e, id }); };
  const lr = (s: string | undefined) => s === "l" || s === "r";
  for (const e of spec.edges) {
    const f = idOf.get(e.f ?? ""), t = idOf.get(e.t ?? "");
    if (!f || !t || f === t) continue;
    const pts = e.pts, axis = e.fs ? (lr(e.fs) ? "h" : "v") : pts ? (Math.abs(pts[0][1] - pts[1][1]) < 1 ? "h" : "v") : undefined;
    const look = { label: e.label ?? "", dashed: ["derive", "satisfy", "dep"].includes(e.k), head: e.k === "comp" || e.k === "trace" ? "none" as const : "open" as const, tail: e.k === "comp" ? "diamond" as const : "none" as const,
      axis: axis as GEdge["axis"], loop: e.loop, dash: e.k === "fb" ? "10 4 2 4" : undefined, faint: e.k === "trace", port: e.k === "iface", bad: e.bad };
    const fe = elOf(f), te = elOf(t);
    if (e.k === "comp") {
      // 畫這條線的是哪一個零件：框記住的使用，或上層裡以它為型別的零件
      const use = [...parts.values()].filter((u) => u.owner === fe && u.typeIds.includes(te)), u = use.find((x) => x.id === spec.nodes.find((n) => n.id === e.t)?.use) ?? use[0];
      if (u) { drawnUse.add(u.id); const g = composeEdge(u); add({ ...g, ...look, source: f, target: t, rel: g }); continue; }
    }
    const hit = rels.find((r) => !r.used && MATCH[e.k]?.includes(r.g.kind) && ((r.f === f && r.t === t) || (e.k === "trace" && r.f === t && r.t === f)));
    if (hit) { hit.used = true; add({ ...hit.g, ...look, source: hit.f, target: hit.t, rel: hit.g }); continue; }
    add({ id: `tool:${e.el ?? `${e.k}:${f}:${t}`}`, source: f, target: t, kind: e.k, remove: null, ...look });
  }
  for (const u of parts.values()) {
    if (drawnUse.has(u.id) || !byEl.has(u.owner!)) continue;
    const t = byUse.get(u.id) ?? u.typeIds.map((x) => byEl.get(x)).find(Boolean), g = composeEdge(u);
    if (t && t !== byEl.get(u.owner!)) add({ ...g, source: byEl.get(u.owner!)!, target: t, axis: "v", rel: g });
  }
  for (const r of rels) if (!r.used) add({ ...r.g, source: r.f, target: r.t, faint: !STRUCTURE.has(r.g.kind), rel: r.g });

  const graph: Graph = { nodes, edges, direction: "TB" };

  // ── 區帶：依層級圖排好的位置決定誰屬於哪一帶 ──
  const inside = (test: (n: DNode) => boolean) => [...N].filter(([, n]) => test(n)).map(([id]) => id);
  const cols = (spec.heads ?? []).map((h) => ({ label: h.t, ids: inside((n) => n.x === h.x) }));
  const frames = spec.nodes.filter((n) => n.frame).map((f) => ({ label: `${f.kw ?? ""}　${f.name}`.trim(), ids: inside((n) => n.x >= f.x && n.x + n.w <= f.x + f.w && n.y >= f.y && n.y + nodeH(n) <= f.y + nodeH(f)) }));
  const groups = [...cols, ...frames];
  const lanes = (side: string) => Math.max(0, ...spec.edges.filter((e) => e.loop?.[0] === side).map((e) => 26 + e.loop![1] * 14));
  const zones = (spec.zones ?? []).filter((z) => z.label).map((z) => ({ label: z.label, ids: inside((n) => n.y >= z.y && n.y < z.y + z.h) }));
  const bands = (g: Graph): Band[] => {
    const free = new Set(g.nodes.filter((n) => !n.parent && n.shape !== "package" && n.shape !== "comment").map((n) => n.id)); // 放進套件的框由套件的框圍住
    const pkgs = g.nodes.filter((n) => n.shape === "package").map((n) => n.id);
    const own = (list: string[]) => list.filter((id) => free.has(id));
    return [
      ...zones.map((z) => { const nested = groups.some((x) => x.ids.some((id) => z.ids.includes(id))); return { label: z.label, ids: own(z.ids), pad: nested ? 30 : 18, head: nested ? 62 : 36, foot: (nested ? 24 : 14) + (z.label.startsWith("架構") ? lanes("b") : frames.length && nested ? lanes("b") : 0) }; }),
      ...groups.map((x) => ({ label: x.label, ids: own(x.ids), pad: 12, head: 34 + (frames.includes(x) ? lanes("t") : 0), foot: 12 + (frames.includes(x) ? lanes("b") : 0) })),
      ...(pkgs.length ? [{ label: "套件", ids: pkgs, pad: 18, head: 32, foot: 18 }] : []),
    ];
  };

  // ── 初始位置 ──
  const arrange = (g: Graph): Record<string, Spot> => {
    const out: Record<string, Spot> = {}, placed: { x: number; y: number; w: number; h: number }[] = [];
    const clear = (b: { x: number; y: number; w: number; h: number }, dx: number, dy: number) => {
      for (let i = 0; i < 2000 && placed.some((p) => b.x < p.x + p.w + SNAP && p.x < b.x + b.w + SNAP && b.y < p.y + p.h + SNAP && p.y < b.y + b.h + SNAP); i++) { b.x += dx; b.y += dy; }
      placed.push(b);
      return b;
    };
    const free = g.nodes.filter((n) => n.shape !== "package" && n.shape !== "comment" && !n.parent && N.has(n.id));
    // 靠齊之後還碰到就往下挪
    for (const n of [...free].sort((p, q) => N.get(p.id)!.y - N.get(q.id)!.y || N.get(p.id)!.x - N.get(q.id)!.x)) {
      const at = clear({ x: snap(N.get(n.id)!.x * SX), y: snap(N.get(n.id)!.y * SY), w: n.width, h: n.height }, 0, SNAP);
      out[n.id] = { x: at.x, y: at.y };
    }
    const bottom = () => Math.max(0, ...placed.map((b) => b.y + b.h));
    // 使用者建的套件：成員集中排在區帶下面，套件的框才不會圈到別的框（圈到的框一移動就會被搬進去）
    let x = 24, y = snap(bottom() + 132), rowH = 0;
    for (const p of g.nodes.filter((n) => n.shape === "package")) {
      const kids = g.nodes.filter((n) => n.parent === p.id), per = Math.min(3, Math.max(1, kids.length));
      const cellW = Math.max(0, ...kids.map((n) => n.width)) + 36, rows: GNode[][] = [];
      for (let i = 0; i < kids.length; i += per) rows.push(kids.slice(i, i + per));
      const w = kids.length ? snap(per * cellW - 36 + 60) : p.width;
      if (x > 24 && x + w > 1440) { x = 24; y = snap(y + rowH + 48); rowH = 0; }
      let cy = y + PKG_TAB + 24;
      for (const row of rows) {
        row.forEach((n, i) => { out[n.id] = { x: snap(x + 24 + i * cellW), y: snap(cy) }; placed.push({ ...out[n.id], w: n.width, h: n.height }); });
        cy = snap(cy + Math.max(...row.map((n) => n.height)) + 36) + SNAP;
      }
      const h = kids.length ? snap(cy - y) : p.height;
      out[p.id] = { x, y, w, h };
      placed.push({ x, y, w, h });
      rowH = Math.max(rowH, h); x = snap(x + w + 48);
    }
    // 註解放在說明對象的右邊，有框擋住就再往右；沒有對象的放在最下面
    for (const n of g.nodes.filter((m) => m.shape === "comment")) {
      const to = g.edges.find((e) => e.source === n.id && out[e.target])?.target, t = to ? out[to] : null, tw = to ? g.nodes.find((m) => m.id === to)!.width : 0;
      const at = clear(t ? { x: snap(t.x + tw + 48), y: t.y, w: n.width, h: n.height } : { x: 24, y: snap(bottom() + 72), w: n.width, h: n.height }, SNAP * 2, 0);
      out[n.id] = { x: at.x, y: at.y };
    }
    return out;
  };

  // ── 拉線 ──
  const usesOf = (def: string) => relIndex(a).usages.get(def) ?? [];
  /** 沒選關係時：兩端的框對應到舊圖，就用舊圖的預設（結構分解、內部連接、活動、狀態機、需求、使用案例） */
  const defaultLink = (from: string, to: string): string => {
    const f = byId.get(elOf(from)), t = byId.get(elOf(to));
    if (!f || !t) return "trace";
    if (f.kind === "PartDefinition" && t.kind === "PartDefinition" && f.category !== "DesignAlternative" && t.category !== "DesignAlternative") {
      if (usesOf(t.id).some((u) => u.owner === f.id)) return "compose"; // 上層 → 它的零件
      const owners = new Set(usesOf(f.id).map((u) => u.owner));
      return usesOf(t.id).some((u) => owners.has(u.owner)) ? "connect" : "compose";
    }
    if (f.category === "MissionPhase" && t.category === "MissionPhase") return "succession";
    if (f.category === "Mode" && t.category === "Mode") return "transition";
    if (REQ.test(f.kind) && REQ.test(t.kind)) return "derive";
    return "trace";
  };
  const ends: LayerBase["ends"] = (kind, from, to) => {
    if (kind !== "connect" && kind !== "allocate") return { list: [{ from: elOf(from), to: elOf(to), label: "" }] };
    const all = relationChoices(a, kind, from, to);
    const here = all.filter((c) => [c.from, c.to].some((x) => byId.get(x)?.kind === "PartUsage" && byId.get(x)?.owner === subject)); // 這張圖的對象裡就有的零件優先
    const list = here.length ? here : all;
    const isDef = (id: string) => /Definition$/.test(byId.get(id)?.kind ?? "");
    if (!list.length) return kind === "connect" && (isDef(from) || isDef(to)) ? { list: [], error: whyNot(a, kind, from, to) } : { list: [{ from, to, label: "" }] }; // 其餘交給伺服器說明原因
    const name = (id: string) => { const e = byId.get(id), o = byId.get(e?.owner ?? ""); return `${e?.name ?? id}${o && isDef(o.id) ? `（在 ${o.name} 裡）` : ""}`; };
    return { list: list.map((c) => ({ ...c, label: kind === "connect" ? `${name(c.from)} ─ ${name(c.to)}` : `${name(c.from)} → ${name(c.to)}` })) };
  };

  const comments = new Set(k === REST ? P.comments.filter((c) => P.home(c.id) === REST).map((c) => c.id) : []);
  return {
    id: layerKey(M, k), kind: "layer", code: "GV", viewDef: "GeneralView", title, context: subject,
    layer: { graph, boxOf, comments, arrange, bands, defaultLink, ends, parentFor: (c) => defaultParent(view, k, c) },
  };
}
