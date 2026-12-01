// 圖上的關係線（MOD-07）：把模型裡真的關係對到圖上的線，讓它可以選取、修改、刪除。
// 圖上本來就有的線對得上關係就掛上去；沒有的另外畫：組成、連接、先後、轉換、包含一直顯示，其他的選取相關的框才顯示。
// 工具為了說明流程畫的線（評分、採用、帶入…）對不上任何關係，不能選取或刪除。
import type { Analysis, Element } from "../../api.ts";
import type { GEdge } from "../../model.ts";
import { REL_KIND } from "../../relations.ts";
import { nodeH, textW } from "./layout.ts";
import type { DEdge, DNode, Spec } from "./layout.ts";

const ALWAYS = new Set(["compose", "connect", "succession", "transition", "include"]);
/** 圖上的線可能代表哪些關係 */
const MATCH: Partial<Record<DEdge["k"], string[]>> = { comp: ["compose"], flow: ["succession", "transition"], fb: ["fix"], trace: ["derive", "trace", "refine", "basis", "include"] };
const DASHED = new Set(["refine", "trace", "basis", "fix", "include"]);

export const relId = (kind: string, from: string, to: string) => `${kind}:${from}:${to}`;
const make = (kind: string, from: string, to: string): GEdge => ({
  id: relId(kind, from, to), source: from, target: to, kind, label: "", dashed: DASHED.has(kind), head: kind === "connect" ? "none" : "open", tail: "none",
  remove: kind === "verify" ? null : { type: "relation", kind, from, to }, // 驗證線寫在驗證事件裡，由右欄的關係面板處理
});
/** 組成線 = 上層定義裡的一個零件（usage） */
const makeCompose = (usage: Element, def: string): GEdge => ({ id: `compose:${usage.id}`, source: usage.owner!, target: def, kind: "compose", label: usage.name, dashed: false, head: "none", tail: "diamond", remove: { type: "element", id: usage.id } });

/** 模型裡所有可以選取的關係（組成也算） */
export function modelRelations(a: Analysis): GEdge[] {
  const byId = new Map(a.elements.map((e) => [e.id, e]));
  const out = a.relations.filter((r) => (REL_KIND.has(r.kind) || r.kind === "verify") && byId.get(r.from)?.kind !== "PortUsage").map((r) => make(r.kind, r.from, r.to));
  for (const u of a.elements) {
    if (u.kind !== "PartUsage" || byId.get(u.owner ?? "")?.kind !== "PartDefinition") continue;
    const def = u.typeIds.find((t) => byId.get(t)?.kind === "PartDefinition");
    if (def) out.push(makeCompose(u, def));
  }
  return [...new Map(out.map((r) => [r.id, r])).values()];
}
/** 剛建立的那條關係；組成取最後加進去的零件。allocate 選到定義時，實際連到它的零件 */
export function findRelation(a: Analysis, kind: string, from: string, to: string, before?: Set<string>): GEdge | null {
  const list = modelRelations(a);
  if (before) return list.find((r) => !before.has(r.id) && r.kind === kind) ?? null;
  return list.filter((r) => r.kind === kind && r.source === from && r.target === to).pop() ?? null;
}

/** 關係兩端在圖上是哪個框：框代表的元素，或零件使用的定義、候選所屬的方案 */
function ends(spec: Spec, a: Analysis) {
  const byId = new Map(a.elements.map((e) => [e.id, e])), node = new Map<string, DNode>();
  for (const n of spec.nodes) if (n.el && !n.tool && !n.note && !node.has(n.el)) node.set(n.el, n);
  return (id: string): DNode | null => {
    const hit = node.get(id);
    if (hit) return hit;
    const e = byId.get(id);
    if (e?.kind !== "PartUsage") return null;
    const t = e.typeIds.find((x) => node.has(x));
    return t ? node.get(t)! : e.owner && byId.get(e.owner)?.category === "DesignAlternative" ? node.get(e.owner) ?? null : null;
  };
}

/** 加上關係線。selected：選取的元素；edgeId：選取的關係（選到時一定畫出來）。匯出時兩個都不給，就只有一直顯示的。 */
export function withRelations(spec: Spec, a: Analysis, selected: ReadonlySet<string> = new Set(), edgeId: string | null = null): Spec {
  const at = ends(spec, a), all = modelRelations(a), N = new Map(spec.nodes.map((n) => [n.id, n]));
  const rels = all.flatMap((r) => { const f = at(r.source), t = at(r.target); return f && t && f !== t ? [{ r, f, t }] : []; });
  const used = new Set<string>();
  const edges = spec.edges.map((e): DEdge => {
    const kinds = MATCH[e.k], f = N.get(e.f ?? "")?.el, t = N.get(e.t ?? "")?.el;
    if (!kinds || !f || !t) return e;
    // 追溯線由左往右畫，方向不代表關係的方向；其他線方向要一致
    const hit = rels.find((x) => !used.has(x.r.id) && kinds.includes(x.r.kind) && ((x.f.el === f && x.t.el === t) || (e.k === "trace" && x.f.el === t && x.t.el === f)));
    if (!hit) return e;
    used.add(hit.r.id);
    return { ...e, rel: hit.r };
  });
  // 另外畫的線：同一張圖上依序錯開
  let lane = 0;
  for (const { r, f, t } of rels) {
    if (used.has(r.id)) continue;
    const near = [r.source, r.target, f.el!, t.el!].some((x) => selected.has(x));
    if (!ALWAYS.has(r.kind) && !near && r.id !== edgeId) continue;
    edges.push(route(r, f, t, lane++));
  }
  return { ...spec, edges };
}

/** 直角走線：同一列從下面繞，同一欄從旁邊繞，其餘走兩框之間的空隙。畫在框的下面。 */
function route(r: GEdge, a: DNode, b: DNode, i: number): DEdge {
  const ah = nodeH(a), bh = nodeH(b), off = (i % 5) * 6, acx = a.x + a.w / 2, bcx = b.x + b.w / 2;
  let pts: [number, number][], lx: number, ly: number;
  const label = REL_KIND.get(r.kind)?.zh ?? (r.kind === "verify" ? "驗證" : r.kind);
  const overY = a.y < b.y + bh && b.y < a.y + ah, overX = a.x < b.x + b.w && b.x < a.x + a.w;
  if (overX && !overY) {
    if (Math.abs(a.y - b.y) > Math.max(ah, bh) + 60 || a.x === b.x) {
      const x = Math.max(a.x + a.w, b.x + b.w) + 5 + (i % 3) * 3; // 同一欄：走右邊的空隙
      pts = [[a.x + a.w, a.y + ah / 2], [x, a.y + ah / 2], [x, b.y + bh / 2], [b.x + b.w, b.y + bh / 2]];
      lx = x; ly = (a.y + ah / 2 + b.y + bh / 2) / 2;
    } else {
      const down = b.y > a.y, y1 = down ? a.y + ah : a.y, y2 = down ? b.y : b.y + bh, my = (y1 + y2) / 2;
      pts = [[acx + off, y1], [acx + off, my], [bcx + off, my], [bcx + off, y2]]; lx = (acx + bcx) / 2 + off; ly = my - 4;
    }
  } else if (overY) {
    const y = Math.max(a.y + ah, b.y + bh) + 10 + off, d = Math.sign(bcx - acx) || 1; // 同一列：從下面繞
    const xa = acx + d * (a.w / 4 - off), xb = bcx - d * (b.w / 4 - off);
    pts = [[xa, a.y + ah], [xa, y], [xb, y], [xb, b.y + bh]]; lx = (xa + xb) / 2; ly = y - 3;
  } else {
    const down = b.y > a.y, y1 = down ? a.y + ah : a.y, y2 = down ? b.y : b.y + bh, my = down ? y2 - 12 - off : y2 + 12 + off;
    pts = [[acx + off, y1], [acx + off, my], [bcx - off, my], [bcx - off, y2]]; lx = (acx + bcx) / 2; ly = my - 3;
  }
  const half = textW(label, 10) / 2 + 2;
  return { k: "link", rel: r, pts, label, lx: Math.max(half, Math.min(1200 - half, lx)), ly, dash: r.dashed, mark: r.tail === "diamond" ? "diamond" : r.head === "none" ? "none" : "open", under: true };
}
