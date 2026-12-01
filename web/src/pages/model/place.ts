// 每個元素都找得到（MOD-07、MOD-40）：層級圖的分區放不下的，放在那一層的「這一層的其他元素」；
// 看不出屬於哪一層的，放在「還沒歸到任何一層」。只決定畫在哪裡，不改模型，也不改 views.ts 的歸屬。
import type { Element, View } from "../../api.ts";
import { stereotype } from "../../model.ts";
import { box, clip, LINE_H, nodeH, wrap } from "./layout.ts";
import type { DNode, Spec } from "./layout.ts";
import { specHeight } from "./svgString.ts";
import type { Model } from "./views.ts";
import { viewKeyOfPart } from "./views.ts";

/** 「還沒歸到任何一層」這張圖的代號 */
export const REST = "rest";
const STRUCTURAL = new Set(["System", "Subsystem", "Component", "ExternalEntity", "DesignAlternative"]);

export interface Placing {
  /** 元素（與註解）所在的圖：圖的代號，或 REST */
  home: (id: string) => string;
  /** 還沒歸到任何一層的元素數（含註解） */
  rest: number;
  items: Element[]; comments: Element[];
  /** 註解說明的對象：換成畫得出來的元素 */
  aboutOf: (c: Element) => string[];
}

/** 要找得到的元素：有類別的模型元素（結構類只看定義，其餘只看使用），加上層級圖本來就會畫的。categories 是 metamodel 的類別代號。 */
export function placing(view: View, M: Model, categories: string[]): Placing {
  const a = view.analysis, known = new Set(categories), byId = new Map(a.elements.map((e) => [e.id, e]));
  const items = a.elements.filter((e) => {
    if (e.shared) return false;
    const u = M.U.get(e.id);
    if (u) return u.kind !== "tpm"; // TPM 列在 TPM 框裡，在所屬元素的右欄編輯
    return !!e.category && known.has(e.category) && e.kind !== "ReferenceUsage" && (STRUCTURAL.has(e.category) ? e.kind === "PartDefinition" : /Usage$/.test(e.kind));
  });
  const item = new Set(items.map((e) => e.id));
  /** 畫得出來的代表：零件的使用換成它的定義，候選換成它的設計方案 */
  const shown = (id: string): string | null => {
    if (item.has(id)) return id;
    const e = byId.get(id);
    if (e?.kind !== "PartUsage") return null;
    return e.typeIds.find((t) => item.has(t)) ?? (e.owner && byId.get(e.owner)?.category === "DesignAlternative" ? e.owner : null);
  };
  const near = new Map<string, string[]>();
  for (const r of a.relations) { near.set(r.from, [...(near.get(r.from) ?? []), r.to]); near.set(r.to, [...(near.get(r.to) ?? []), r.from]); }
  // 一個元素在 views.ts 已經歸好的圖：零件用上層的圖
  const known1 = (id: string): string | null => M.where(id) ?? M.viewOf.get(id) ?? null;
  const memo = new Map<string, string>();
  const home = (id: string): string => {
    const hit = memo.get(id);
    if (hit) return hit;
    memo.set(id, REST); // 避免註解互相指來指去
    const e = byId.get(id);
    let out: string | null = null;
    if (e?.kind === "Comment") out = aboutOf(e).map(home).find((k) => k !== REST) ?? null;
    else if (e) {
      out = known1(id);
      // 寫在別的元素裡面：跟著外面那個元素（例如階段裡的功能）；寫在零件定義裡就是那個定義的圖
      for (let o = byId.get(e.owner ?? ""), n = 0; !out && o && o.kind !== "Package" && n < 20; o = byId.get(o.owner ?? ""), n++) out = M.V.has(viewKeyOfPart(o.id)) ? viewKeyOfPart(o.id) : known1(o.id);
      // 順著關係：相連的元素都在同一張圖才算，在不同的圖就不猜
      if (!out) {
        const ks = new Set((near.get(id) ?? []).map(shown).filter((x): x is string => !!x).map((x) => (M.V.has(viewKeyOfPart(x)) ? viewKeyOfPart(x) : known1(x))).filter((x): x is string => !!x));
        if (ks.size === 1) out = [...ks][0];
      }
    }
    const k = out ?? REST;
    memo.set(id, k);
    return k;
  };
  const aboutOf = (c: Element) => [...new Set((c.about ?? []).map(shown).filter((x): x is string => !!x))];
  const comments = a.elements.filter((e) => e.kind === "Comment" && !e.shared);
  const looseParts = new Set(looseOnMap(M, items).map((e) => e.id));
  const rest = items.filter((e) => home(e.id) === REST && !looseParts.has(e.id)).length + comments.filter((c) => home(c.id) === REST).length;
  return { home, rest, items, comments, aboutOf };
}

/** 有自己的層級圖、但沒有放進任何系統的零件：模型地圖的架構畫不到它，樹上也沒有 */
function looseOnMap(M: Model, items: Element[]): Element[] {
  const drawn = new Set(M.systems.flatMap((s) => [s.id, ...M.drillKids(s.id).flatMap((p) => [p.id, ...M.drillKids(p.id).map((c) => c.id)])]));
  return items.filter((e) => M.V.has(viewKeyOfPart(e.id)) && !drawn.has(e.id) && !M.U.get(e.id)?.parent);
}

/** 這張圖上代表模型元素的框（不含工具產生的表） */
export const drawn = (spec: Spec): Set<string> => new Set([...spec.nodes.filter((n) => n.el && !n.tool).map((n) => n.el!), ...spec.edges.filter((e) => e.el).map((e) => e.el!)]);

const COLS = 4, W = 270, GAP = 20;
/** 沒有專屬畫法的元素：關鍵字、編號、名稱與說明 */
function plain(M: Model, e: Element, x: number, y: number): DNode {
  const u = M.U.get(e.id);
  const n: DNode = u ? box(M, u, x, y, W) : { id: e.id, x, y, w: W, kw: `${stereotype(e)} ${e.shortName ?? ""}`.trim(), name: e.name, lines: wrap(e.doc, W, 2), tone: "build", def: /Definition$/.test(e.kind), go: { el: e.id }, el: e.id };
  if (u?.kind === "part" && M.V.has(viewKeyOfPart(u.id))) n.go = { view: viewKeyOfPart(u.id) };
  return n;
}
function commentNode(e: Element, x: number, y: number): DNode {
  const lines = wrap(e.doc || "（空白）", W - 8, 5);
  return { id: e.id, x, y, w: W, hfix: 34 + lines.length * LINE_H, kw: "«comment»", name: clip(e.doc, 200), lines, tone: "build", note: true, go: { el: e.id }, el: e.id };
}

/** 在圖的下方加上「這一層的其他元素」與註解；都沒有就原樣回傳，所以原本的圖不會變。 */
export function withExtras(spec: Spec, M: Model, P: Placing, k: string): Spec {
  const on = drawn(spec), out: Spec = { ...spec, nodes: [...spec.nodes], edges: [...spec.edges], zones: [...(spec.zones ?? [])] };
  let y = spec.nodes.length || spec.zones?.length ? specHeight(spec) + 8 : 0;
  const zone = (label: string, list: Element[], mk: (e: Element, x: number, y: number) => DNode) => {
    if (!list.length) return;
    const top = y; y += 44;
    for (let i = 0; i < list.length; i += COLS) {
      const row = list.slice(i, i + COLS).map((e, j) => mk(e, j * (W + GAP) + 24, y));
      out.nodes.push(...row);
      y += Math.max(...row.map(nodeH)) + 26;
    }
    out.zones!.push({ y: top, h: y - top, label });
    y += 16;
  };
  const loose = new Set(looseOnMap(M, P.items).map((e) => e.id));
  const others = k === "map" ? P.items.filter((e) => loose.has(e.id)) : P.items.filter((e) => P.home(e.id) === k && !on.has(e.id) && !(k === REST && loose.has(e.id)));
  zone(k === REST ? "還沒歸到任何一層的元素" : k === "map" ? "這一層的其他元素（還沒放進任何系統）" : "這一層的其他元素", others, (e, x, yy) => plain(M, e, x, yy));
  // 註解：說明的對象在這張圖上就畫；看不出在哪的放在「還沒歸到任何一層」
  const all = drawn(out), nodeOf = new Map(out.nodes.filter((n) => n.el && !n.tool).map((n) => [n.el!, n.id]));
  zone("註解", P.comments.filter((c) => P.aboutOf(c).some((x) => all.has(x)) || (k === REST && P.home(c.id) === REST)), commentNode);
  for (const c of P.comments) if (out.nodes.some((n) => n.id === c.id)) for (const x of P.aboutOf(c)) {
    const t = nodeOf.get(x);
    if (t) out.edges.push({ k: "link", f: c.id, fs: "t", t, ts: "b", my: out.nodes.find((n) => n.id === c.id)!.y - 14, dash: true, mark: "none", under: true });
  }
  return out;
}

/** 「還沒歸到任何一層」：只有上面那兩個區帶 */
export const specRest = (M: Model, P: Placing): Spec => withExtras({ label: "還沒歸到任何一層", nodes: [], edges: [], zones: [] }, M, P, REST);

/** 新增表單的預設：放在目前的層（上層、上層的活動或模式、層級標記）。都顯示在表單上，可以改。 */
export interface NewDefaults { parentId: string | null; compose: string | null; layer: string }
const LAYER_TAG: Record<number, string> = { 2: "mission", 4: "subsystem", 5: "component" }; // 系統層是沒標時的預設，不用寫
export function newDefaults(view: View, M: Model, k: string, category: string): NewDefaults {
  const a = view.analysis, byId = new Map(a.elements.map((e) => [e.id, e])), v = M.V.get(k), out: NewDefaults = { parentId: null, compose: null, layer: "" };
  if (category === "Subsystem" || category === "Component") {
    // 在某一層新增：放進那一層的定義。次系統不會放進次系統（層會亂掉），元件不會直接放進系統
    if (v?.owner && (category === "Component" ? v.layer >= 4 : v.layer === 3)) out.compose = v.owner;
    else if (k === "map" && category === "Subsystem" && M.systems.length === 1) out.compose = M.systems[0].id;
  } else if (category === "Risk" || category === "DesignDecision") out.layer = LAYER_TAG[v?.layer ?? 0] ?? "";
  else if (["MissionPhase", "Mode", "Function"].includes(category)) {
    // 階段、模式：同類別都放在同一個上層裡才跟著放（先後與轉換要在同一個上層才能連）
    const kind = category === "Mode" ? "StateUsage" : "ActionUsage";
    const owners = new Set(a.elements.filter((e) => !e.shared && e.category === category && e.kind === kind && byId.get(e.owner ?? "")?.kind === kind).map((e) => e.owner!));
    if (k === "L2" && owners.size === 1) out.parentId = [...owners][0];
  }
  return out;
}
/** 「＋下一個」：同類別，預設放在同一個上層 */
export function nextDefaults(view: View, M: Model, k: string, e: Element): NewDefaults {
  const byId = new Map(view.analysis.elements.map((x) => [x.id, x])), owner = byId.get(e.owner ?? "");
  if (e.kind !== "PartDefinition") return { parentId: owner && /Usage$/.test(owner.kind) ? owner.id : null, compose: null, layer: e.category === "Risk" || e.category === "DesignDecision" ? e.attrs.layer ?? "" : "" };
  const wholes = [...new Set(view.analysis.elements.filter((u) => u.kind === "PartUsage" && u.typeIds.includes(e.id) && byId.get(u.owner ?? "")?.kind === "PartDefinition").map((u) => u.owner!))];
  const here = M.V.get(k)?.owner;
  return { parentId: null, compose: here && wholes.includes(here) ? here : wholes.length === 1 ? wholes[0] : null, layer: "" };
}
