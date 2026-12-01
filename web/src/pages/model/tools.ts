// 左側工具列每一層放哪些元素與關係（MOD-07、MOD-40）：框架檔這一層會產生的類別與需要的關係，加上這張圖本來就能新增、能畫的。
// 圖示沿用原本 SysML 圖的工具箱（shapes.ts 的 iconSvg）。
import type { Category } from "../../api.ts";
import { REL_KIND } from "../../relations.ts";
import { frameworkLayer, layerTools } from "./framework.ts";
import type { Model } from "./views.ts";

/** 框架檔沒列、但這張圖本來就能新增的類別與用得到的關係。key 是層（3～5）或圖的代號 */
const MORE: Record<string, { cats: string[]; links: string[] }> = {
  map: { cats: ["System", "Subsystem"], links: ["compose", "connect"] },
  1: { cats: [], links: ["include"] },
  2: { cats: [], links: ["succession", "transition", "fix"] },
  3: { cats: ["Subsystem"], links: ["compose", "connect", "fix"] },
  4: { cats: [], links: ["compose", "connect", "fix"] },
  5: { cats: ["Component", "ComponentRequirement"], links: ["compose", "connect", "fix", "derive"] },
};
const uniq = (xs: string[]) => [...new Set(xs)];

export interface Tools { title: string; cats: string[]; links: string[] }
/** 一張圖的工具；pins 是使用者釘選的，每一層都顯示。只放 metamodel 有的類別與能建立的關係。 */
export function toolsFor(M: Pick<Model, "V">, k: string, categories: Pick<Category, "id">[], pins: { els: string[]; links: string[] } = { els: [], links: [] }): Tools {
  const layer = M.V.get(k)?.layer ?? null, fw = layer ? frameworkLayer(layer) : null;
  const base = fw ? layerTools(fw.id) : { cats: [], links: [] }, more = MORE[layer ?? k] ?? { cats: [], links: [] };
  const known = new Set(categories.map((c) => c.id));
  return {
    title: fw?.zh ?? (k === "map" ? "模型地圖" : "還沒歸到任何一層"),
    cats: uniq([...base.cats, ...more.cats, ...pins.els]).filter((c) => known.has(c)),
    links: uniq([...base.links, ...more.links, ...pins.links]).filter((l) => REL_KIND.has(l)),
  };
}

export type IconName = "select" | "def" | "usage" | "package" | "comment" | "line" | "dashed" | "diamond";
export const iconOf = (category: string): IconName => (["System", "Subsystem", "Component", "ExternalEntity"].includes(category) ? "def" : "usage");
export const linkIcon = (kind: string): IconName => (kind === "compose" ? "diamond" : ["refine", "trace", "basis", "fix"].includes(kind) ? "dashed" : "line"); // 衍生是連結，畫實線
/** 工具列用的小圖示（24×24） */
export function iconSvg(name: IconName): string {
  const s = `fill="none" stroke="var(--ink)" stroke-width="1.3"`;
  switch (name) {
    case "comment": return `<path d="M3.5 4.5 H16 L20.5 9 V19.5 H3.5 Z" ${s} stroke-linejoin="round"/><path d="M16 4.5 V9 H20.5" ${s}/>`;
    case "package": return `<rect x="2.5" y="8.5" width="19" height="11" ${s}/><rect x="2.5" y="4.5" width="9" height="4" ${s}/>`;
    case "select": return `<path d="M6 4 L6 19 L10 15 L13 21 L15 20 L12 14 L18 14 Z" ${s} stroke-linejoin="round"/>`;
    case "usage": return `<rect x="2.5" y="6.5" width="19" height="11" rx="4" ${s}/>`;
    case "line": return `<line x1="3" y1="18" x2="20" y2="6" ${s}/><path d="M14 6 L20 6 L20 12" ${s}/>`;
    case "dashed": return `<line x1="3" y1="18" x2="20" y2="6" ${s} stroke-dasharray="3 2.5"/><path d="M14 6 L20 6 L20 12" ${s}/>`;
    case "diamond": return `<line x1="9" y1="15" x2="21" y2="4" ${s}/><path d="M3 20 L5 14 L10 15 L8 20 Z" fill="var(--ink)" stroke="var(--ink)"/>`;
    default: return `<rect x="2.5" y="5.5" width="19" height="13" ${s}/>`;
  }
}
