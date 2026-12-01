// 由模型資料推導出樹、表與圖。圖不另存，永遠從模型產生。
// 圖的記法依 OMG SysML v2（8.2.3 Graphical Notation）：
//   定義（part def 等）為方角矩形、使用（part、requirement、action、state、use case…）為圓角矩形，
//   名稱隔間第一行是 «關鍵字»，第二行是「<編號> 名稱 : 型別」；套件為帶標籤頁的資料夾；註解為折角便箋。
//   相依（dependency，含 #trace、#refinement）為虛線開放箭頭；satisfy、verify、allocate 為實線開放箭頭加 «關鍵字»；
//   需求衍生是連結（#derivation connection，8.2.3.13），畫成實線開放箭頭，從子需求指向母需求，標 «#derivation»；
//   組成（composite feature membership）在擁有者一端畫實心菱形、另一端是零件（使用）；
//   「零件由哪個定義所定義」為實線、定義端空心三角形加兩點；起始為實心圓、完成為牛眼。
import type { Analysis, Diagrams, Element } from "./api.ts";

const STRUCTURAL = new Set(["System", "Subsystem", "Component", "ExternalEntity", "DesignAlternative"]);

export const label = (e: Element) => (e.shortName ? `${e.shortName} ${e.name}` : e.name);

/** 與伺服器相同的規則：結構類別只列定義，其餘只列使用。 */
export function listOf(elements: Element[], ...cats: string[]): Element[] {
  return elements.filter((e) => e.category !== null && cats.includes(e.category) && e.kind !== "ReferenceUsage" &&
    (STRUCTURAL.has(e.category) ? e.kind === "PartDefinition" : e.kind.endsWith("Usage")));
}

/** 可以放進圖裡的模型項目：有類別的元素；結構類別只取定義，其餘只取使用。 */
export function modelItems(elements: Element[]): Element[] {
  return elements.filter((e) => e.category !== null && e.kind !== "ReferenceUsage" && (STRUCTURAL.has(e.category) ? e.kind === "PartDefinition" : e.kind.endsWith("Usage")));
}

export type DiagramKind = "bdd" | "req" | "act" | "ibd" | "uc" | "stm" | "custom" | "layer";
/**
 * code／viewDef：SysML v2 標準檢視定義的短名稱與名稱（StandardViewDefinitions）。
 * members 只有自訂圖使用：這張圖放了哪些模型項目。
 * layer 只有層級圖使用：內容、初始位置與拉線的規則（見 pages/model/canvas.ts）。id 就是存位置與標註用的鍵。
 */
export interface DiagramDef { id: string; kind: DiagramKind; code: string; viewDef: string; title: string; context: string | null; members?: string[]; layer?: LayerBase }
export type Spot = { x: number; y: number; w?: number; h?: number };
/** 區帶：用目前屬於它的框算出範圍，框拖到哪就跟到哪。head、foot：上下多留的空間 */
export interface Band { label: string; ids: string[]; pad: number; head: number; foot: number }
/** 層級圖交給畫布的資料；畫布只認得這些，不知道區帶怎麼排 */
export interface LayerBase {
  graph: Graph;
  /** 代表這個元素的框（零件的使用換成定義的框），沒有就是 null */
  boxOf: (id: string) => string | null;
  /** 這張圖一定要畫的註解 */
  comments: Set<string>;
  /** 初始位置：第一次打開、按「自動排列」時用；新增的框也先試這個位置 */
  arrange: (g: Graph) => Record<string, Spot>;
  bands: (g: Graph) => Band[];
  parentFor: (category: string) => string | null;
  /** 沒選關係就拉線時要建立哪一種 */
  defaultLink: (from: string, to: string) => string;
  /** 兩個框之間這種關係實際要連的兩端；超過一組就請使用者選，error 是連不起來的原因 */
  ends: (kind: string, from: string, to: string) => { list: { from: string; to: string; label: string }[]; error?: string };
}
const VIEW: Record<DiagramKind, [code: string, viewDef: string]> = {
  bdd: ["GV", "GeneralView"], req: ["GV", "GeneralView"], uc: ["GV", "GeneralView"], custom: ["GV", "GeneralView"], layer: ["GV", "GeneralView"],
  ibd: ["IV", "InterconnectionView"], act: ["AFV", "ActionFlowView"], stm: ["STV", "StateTransitionView"],
};
/** 圖框標籤：«view» 名稱 : 檢視定義。 */
export const frameLabel = (d: DiagramDef) => `«view» ${d.title} : ${d.viewDef}`;

export type Shape = "def" | "usage" | "package" | "comment" | "start" | "done";
export interface GNode {
  id: string;
  el: Element | null; // 起始與完成節點沒有對應的模型元素
  shape: Shape;
  keyword: string; // «part def»、«requirement»…；沒有就是空字串
  name: string;
  title: string[]; // 名稱依寬度折行後的結果
  compartments: string[][]; // 每個隔間的第一列是標題（斜體置中）
  width: number;
  height: number;
  /** 所在的使用者套件（也在這張圖上時才有） */
  parent?: string;
  /** 層級圖的框：自己的畫法（畫面與匯出共用） */
  draw?: (x: number, y: number, print: boolean, selected: boolean) => string;
  /** 層級圖的框：框上的按鈕（打開下一層、跳到表）；沒有元素的工具框，點一下也會跳轉 */
  go?: { text: string; to: unknown };
  /** 以前可能用過的代號：同一個定義的框從一個變成好幾個（或反過來）時，用來找回原本的位置 */
  was?: string[];
}
export interface GEdge {
  id: string; source: string; target: string; kind: string; label: string;
  dashed: boolean;
  head: "open" | "typing" | "none"; // 終點記號：開放箭頭、空心三角形加兩點（defined by）
  tail: "diamond" | "none"; // 起點記號
  /** 刪除這條線時要做的事：刪關係，或刪掉代表它的元素。 */
  remove: { type: "relation"; kind: string; from: string; to: string } | { type: "element"; id: string } | null;
  // 以下只有層級圖使用
  /** source、target 是框；框代表的元素和關係的兩端不同時，這裡是真正的關係（右欄用） */
  rel?: GEdge;
  /** 這條線優先走水平或垂直；沒有就照整張圖的方向 */
  axis?: "h" | "v";
  /** 兩端從同一邊繞過去：哪一邊、第幾條 */
  loop?: ["l" | "r" | "t" | "b", number];
  dash?: string; faint?: boolean;
  /** 介面：兩端畫連接埠；bad＝兩端不一致 */
  port?: boolean; bad?: boolean;
}
/** reverse：排版時要反向看待的連線種類（例如追溯是由下層指向上層，上層應排在上方）。 */
export interface Graph { nodes: GNode[]; edges: GEdge[]; direction: "TB" | "BT" | "LR" | "RL"; reverse?: string[] }

type Rect = { x: number; y: number; w: number; h: number };
/** 從同一邊繞過去的線：往上、往下繞的只在兩個框並排時使用，其他時候照一般的連接點規則。畫面與匯出共用。 */
export function loopSide(e: GEdge, a: Rect, b: Rect): { side: "l" | "r" | "t" | "b"; gap: number } | null {
  if (!e.loop) return null;
  const [side, n] = e.loop, beside = a.y < b.y + b.h && b.y < a.y + a.h;
  return side === "l" || side === "r" || beside ? { side, gap: 22 + n * 14 } : null;
}
/** 畫面上的標籤與匯出的標籤同一種寫法 */
export const edgeText = (e: GEdge) => (e.bad ? `${e.label}　不一致` : e.label);

/** SysML v2 的關鍵字：由元類別名稱得出，例如 PartDefinition → «part def»、UseCaseUsage → «use case»。 */
const KEYWORD: Record<string, string> = { VerificationCaseUsage: "verification", VerificationCaseDefinition: "verification def", Comment: "comment" };
export const stereotype = (e: Element) => {
  if (e.kind === "Package") return "package";
  const k = KEYWORD[e.kind] ?? e.kind.replace(/(Usage|Definition)$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() + (e.kind.endsWith("Definition") ? " def" : "");
  return `«${k}»`;
};
const EDGE_LABEL: Record<string, string> = { derive: "«#derivation»", refine: "«#refinement»", trace: "«#trace»", basis: "«#basis»", satisfy: "«satisfy»", verify: "«verify»", allocate: "«allocate»", include: "«include»" };

/** 依寬度折行：中日韓字算 2、其餘算 1。 */
export function wrap(text: string, units: number, maxLines: number): string[] {
  const out: string[] = [];
  let line = "", w = 0;
  for (const ch of text.replace(/\s+/g, " ").trim()) {
    const cw = ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
    if (w + cw > units && line) { out.push(line); line = ""; w = 0; }
    line += ch; w += cw;
  }
  if (line) out.push(line);
  if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + "…"; }
  return out;
}

const NODE_W = 220;
/** 名稱隔間的寫法：<編號> 名稱 : 型別（定義則為 :> 上層定義）。 */
function nameOf(el: Element): string {
  const sn = el.shortName ? `<${el.shortName}> ` : "";
  const t = el.types[0];
  return `${sn}${el.name}${t ? (el.kind.endsWith("Definition") ? ` :> ${t}` : ` : ${t}`) : ""}`;
}

function makeNode(el: Element, compartments: string[][] = []): GNode {
  const comps = compartments.filter((c) => c.length > 1);
  const title = wrap(nameOf(el), Math.floor((NODE_W - 20) / 6.6), 3);
  const height = 26 + title.length * 16 + 8 + comps.reduce((s, c) => s + c.length * 16 + 9, 0);
  return { id: el.id, el, shape: el.kind.endsWith("Definition") ? "def" : "usage", keyword: stereotype(el), name: el.name, title, compartments: comps, width: NODE_W, height };
}
const pseudo = (id: string, shape: "start" | "done"): GNode => ({ id, el: null, shape, keyword: "", name: "", title: [], compartments: [], width: 26, height: 26 });

/** 套件節點：大小由版面決定，這裡給預設值。 */
export const PKG_TAB = 24;
const pkgNode = (el: Element): GNode => ({ id: el.id, el, shape: "package", keyword: "", name: el.name, title: [el.name], compartments: [], width: 360, height: 240 });
function commentNode(el: Element): GNode {
  const lines = wrap(el.doc || "（空白）", 24, 8);
  return { id: el.id, el, shape: "comment", keyword: "«comment»", name: el.name, title: lines, compartments: [], width: 190, height: 34 + lines.length * 16 };
}

const edge = (id: string, source: string, target: string, kind: string, text: string, remove: GEdge["remove"]): GEdge => ({
  id, source, target, kind, label: text, remove,
  dashed: ["refine", "trace", "annotate"].includes(kind),
  head: kind === "define" ? "typing" : ["compose", "connect", "annotate"].includes(kind) ? "none" : "open",
  tail: kind === "compose" ? "diamond" : "none",
});

const REQ_CATS = ["Expectation", "Need", "Goal", "Objective", "MOE", "MOP", "MissionRequirement", "SystemRequirement", "SubsystemRequirement", "ComponentRequirement"];

/** 一般的節點：需求顯示 doc 隔間，定義顯示 attributes 隔間。 */
function node(e: Element, a: Analysis): GNode {
  if (e.kind === "RequirementUsage" || e.kind === "RequirementDefinition") return makeNode(e, e.doc ? [["doc", ...wrap(e.doc, 32, 4)]] : []);
  if (e.kind === "PartDefinition") {
    const attrs = a.elements.filter((x) => x.owner === e.id && x.kind === "AttributeUsage").map((x) => `${x.tags.includes("TPM") ? "#tpm " : ""}${x.name}${x.types[0] ? " : " + x.types[0] : ""}`);
    return makeNode(e, [["attributes", ...attrs.slice(0, 6)]]);
  }
  return makeNode(e);
}

export function diagramsOf(a: Analysis, extra?: Diagrams): DiagramDef[] {
  const def = (id: string, kind: DiagramKind, title: string, context: string | null, members?: string[]): DiagramDef => ({ id, kind, code: VIEW[kind][0], viewDef: VIEW[kind][1], title, context, members });
  const out: DiagramDef[] = [def("bdd", "bdd", "結構分解", null), def("req", "req", "需求追溯", null), def("uc", "uc", "使用案例", null)];
  const byKind = (id: string | null) => a.elements.find((e) => e.id === id)?.kind;
  const kids = (id: string, kind: string) => a.elements.some((e) => e.owner === id && e.kind === kind);
  for (const e of a.elements) {
    // 設計方案（variation def，底下是 variant 候選零件）不是內部結構，不產生內部連接圖（Mars 決定）
    if (e.kind === "PartDefinition" && e.category !== "DesignAlternative" && kids(e.id, "PartUsage")) out.push(def(`ibd:${e.qualifiedName}`, "ibd", e.name, e.id));
    if (e.kind === "StateUsage" && (kids(e.id, "StateUsage") || e.category === "Mode") && byKind(e.owner) !== "StateUsage") out.push(def(`stm:${e.qualifiedName}`, "stm", e.name, e.id));
    if (e.kind === "ActionUsage" && kids(e.id, "ActionUsage")) out.push(def(`act:${e.qualifiedName}`, "act", e.name, e.id));
  }
  for (const c of extra?.custom ?? []) out.push(def(c.id, "custom", c.title, null, c.members));
  return out;
}

/** 使用者自己建的套件：專案內、不是根套件、也不是工具依類別自動建立的那幾個。 */
export function isUserPackage(e: Element | undefined, categoryPackages: Set<string>): boolean {
  if (!e || e.kind !== "Package" || e.shared) return false;
  const depth = e.qualifiedName.split("::").length;
  return depth > 1 && !(depth === 2 && categoryPackages.has(e.name));
}

/**
 * packages：工具依類別建立的套件名稱（用來分辨哪些是使用者自己建的套件）。
 * shown：即使沒有成員或對象也要畫出來的套件與註解（剛在這張圖上建立的）。
 * 不給 opts 時不畫套件與註解（審查報告用）。
 */
export function buildGraph(d: DiagramDef, a: Analysis, opts?: { packages: Set<string>; shown: Set<string> }): Graph {
  const g = baseGraph(d, a);
  if (!opts) return g;
  const ids = new Set(g.nodes.map((n) => n.id));
  // 套件：有成員在這張圖上，或剛在這張圖上建立
  for (const p of a.elements) {
    if (!isUserPackage(p, opts.packages)) continue;
    const members = g.nodes.filter((n) => n.el?.owner === p.id);
    if (members.length === 0 && !opts.shown.has(p.id)) continue;
    for (const m of members) m.parent = p.id;
    g.nodes.unshift(pkgNode(p));
  }
  // 註解：說明的對象在這張圖上，或剛在這張圖上建立
  for (const c of a.elements) {
    if (c.kind !== "Comment" || c.shared) continue;
    const about = [...new Set((c.about ?? []).map((x) => (d.layer ? d.layer.boxOf(x) ?? x : x)))].filter((x) => ids.has(x));
    if (about.length === 0 && !opts.shown.has(c.id) && !d.layer?.comments.has(c.id)) continue;
    g.nodes.push(commentNode(c));
    about.forEach((x) => g.edges.push(edge(`annotate:${c.id}:${x}`, c.id, x, "annotate", "", null)));
  }
  return g;
}

export const relEdge = (r: Analysis["relations"][number], i: number): GEdge => {
  const e = edge(`${r.kind}:${r.from}:${r.to}:${i}`, r.from, r.to, r.kind, EDGE_LABEL[r.kind] ?? "", { type: "relation", kind: r.kind, from: r.from, to: r.to });
  // 內建的 stakeholder、actor 是需求或使用案例的參數，規範 8.2.3.21 畫成一條沒有箭頭、沒有標籤的實線
  return r.form ? { ...e, dashed: false, head: "none", label: "" } : e;
};
export const composeEdge = (u: Element): GEdge => edge(`compose:${u.id}`, u.owner!, u.id, "compose", "", { type: "element", id: u.id });

function baseGraph(d: DiagramDef, a: Analysis): Graph {
  if (d.layer) return { ...d.layer.graph, nodes: d.layer.graph.nodes.map((n) => ({ ...n })), edges: [...d.layer.graph.edges] };
  const byId = new Map(a.elements.map((e) => [e.id, e]));
  /**
   * 被當成參與者或利害關係人連上的節點，關鍵字改成 «actor»、«stakeholder»（規範 8.2.3.21）。
   * 同一位利害關係人在一張圖上同時有兩種身分時，用這張圖的主題決定（prefer）；自訂圖沒有主題，就維持原本的 «part»。
   */
  const roles = (nodes: GNode[], rels: Analysis["relations"], prefer?: "stakeholder" | "actor"): GNode[] => nodes.map((n) => {
    const forms = new Set(rels.filter((r) => r.form && r.to === n.id).map((r) => r.form));
    const role = prefer && forms.has(prefer) ? prefer : forms.size === 1 ? [...forms][0] : null;
    return role ? { ...n, keyword: `«${role}»` } : n;
  });
  /** 結構分解：定義擁有零件（實心菱形在定義端），零件再指向定義它的定義。 */
  const composition = (ids: Set<string>, nodes: GNode[], edges: GEdge[]) => {
    for (const u of a.elements) {
      if (u.kind !== "PartUsage" || !u.owner || !ids.has(u.owner)) continue;
      const t = u.typeIds.find((x) => ids.has(x));
      if (!t) continue;
      nodes.push(makeNode(u));
      edges.push(composeEdge(u));
      edges.push(edge(`define:${u.id}`, u.id, t, "define", "", null));
    }
  };

  if (d.kind === "custom") {
    // 自訂圖：使用者挑選的任何模型項目，以及它們之間已存在的所有關係
    const ids = new Set((d.members ?? []).filter((id) => byId.has(id)));
    const rels = a.relations.filter((r) => ids.has(r.from) && ids.has(r.to));
    const nodes = roles([...ids].map((id) => node(byId.get(id)!, a)), rels);
    const edges = rels.map((r, i) => relEdge(r, i));
    composition(ids, nodes, edges);
    return { nodes, edges, direction: "TB", reverse: ["derive", "refine", "trace", "satisfy", "verify"] };
  }

  if (d.kind === "bdd") {
    const defs = a.elements.filter((e) => e.kind === "PartDefinition");
    const nodes = defs.map((e) => node(e, a));
    const edges: GEdge[] = [];
    composition(new Set(defs.map((e) => e.id)), nodes, edges);
    return { nodes, edges, direction: "TB" };
  }

  if (d.kind === "req") {
    const rels = a.relations.filter((r) => ["derive", "refine", "trace", "satisfy", "verify"].includes(r.kind));
    const ids = new Set(listOf(a.elements, ...REQ_CATS).map((e) => e.id));
    for (const r of rels) if (ids.has(r.to) || ids.has(r.from)) { ids.add(r.from); ids.add(r.to); }
    const shown = rels.filter((r) => ids.has(r.from) && ids.has(r.to));
    const nodes = roles([...ids].map((id) => byId.get(id)).filter((e): e is Element => !!e).map((e) => node(e, a)), shown, "stakeholder");
    return { nodes, edges: shown.map((r, i) => relEdge(r, i)), direction: "BT" };
  }

  if (d.kind === "uc") {
    // 使用案例與利害關係人。參與者是使用案例的 actor 參數（舊模型可能還是 «#trace» 相依）；使用案例之間可以互相包含
    const ids = new Set([...listOf(a.elements, "UseCase"), ...listOf(a.elements, "Stakeholder")].map((e) => e.id));
    const rels = a.relations.filter((r) => (r.kind === "trace" || r.kind === "include") && ids.has(r.from) && ids.has(r.to));
    const nodes = roles([...ids].map((id) => byId.get(id)).filter((e): e is Element => !!e).map((e) => node(e, a)), rels, "actor");
    return { nodes, edges: rels.map((r, i) => relEdge(r, i)), direction: "RL" };
  }

  const childKind = d.kind === "ibd" ? "PartUsage" : d.kind === "stm" ? "StateUsage" : "ActionUsage";
  const relKind = d.kind === "ibd" ? "connect" : d.kind === "stm" ? "transition" : "succession";
  const children = a.elements.filter((e) => e.owner === d.context && e.kind === childKind);
  const ids = new Set(children.map((e) => e.id));
  const edges = a.relations.filter((r) => r.kind === relKind && ids.has(r.from) && ids.has(r.to)).map((r, i) => relEdge(r, i));
  const nodes = children.map((e) => node(e, a));
  if (d.kind === "ibd") return { nodes, edges, direction: "LR" };

  // 動作流與狀態轉換：沒有前一步的節點接起始節點；沒有下一步的接完成節點（只在已有流程時）
  if (children.length > 0 && edges.length > 0) {
    const hasIn = new Set(edges.map((e) => e.target)), hasOut = new Set(edges.map((e) => e.source));
    nodes.unshift(pseudo(`${d.id}#initial`, "start"));
    nodes.push(pseudo(`${d.id}#final`, "done"));
    for (const c of children) {
      if (!hasIn.has(c.id) && hasOut.has(c.id)) edges.push(edge(`initial:${c.id}`, `${d.id}#initial`, c.id, relKind, "", null));
      if (!hasOut.has(c.id) && hasIn.has(c.id)) edges.push(edge(`final:${c.id}`, c.id, `${d.id}#final`, relKind, "", null));
    }
  }
  return { nodes, edges, direction: "LR" };
}

export interface LinkTool { kind: string; zh: string; en: string; hint: string }
/** 所有連線種類。 */
export const ALL_LINKS: LinkTool[] = [
  { kind: "trace", zh: "追溯", en: "#trace／stakeholder／actor", hint: "從項目拉到它的來源。拉到利害關係人時，期望寫成 stakeholder、使用案例寫成 actor" },
  { kind: "include", zh: "包含", en: "include", hint: "從使用案例拉到它會用到的另一個使用案例" },
  { kind: "derive", zh: "衍生", en: "#derivation connection", hint: "從衍生出的需求拉到來源需求或目的" },
  { kind: "refine", zh: "細化", en: "#refinement dependency", hint: "從細化者（例如量度）拉到被細化的項目" },
  { kind: "satisfy", zh: "滿足", en: "satisfy", hint: "從負責的系統或元件拉到需求" },
  { kind: "allocate", zh: "分配", en: "allocate", hint: "從功能拉到負責執行的次系統" },
  { kind: "compose", zh: "組成", en: "part", hint: "從整體拉到部分（兩端都是系統、次系統或元件的定義）；會在整體裡建立一個零件" },
  { kind: "connect", zh: "連接", en: "connect", hint: "在同一個系統內的兩個零件之間拉線" },
  { kind: "succession", zh: "先後", en: "succession", hint: "從前一步拉到下一步（同一個任務內）" },
  { kind: "transition", zh: "轉換", en: "transition", hint: "從原狀態拉到新狀態（同一個模式內）" },
];
const link = (...kinds: string[]) => kinds.map((k) => ALL_LINKS.find((t) => t.kind === k)!);
/** 自訂圖第一層預設顯示的工具；使用者可以自行釘選。 */
export const CUSTOM_DEFAULT = { els: ["Stakeholder", "Expectation", "SystemRequirement", "Subsystem"], links: ["trace", "derive", "satisfy"] };
/** 每種圖可以用的連線工具（選了工具再從起點拉到終點）。 */
export const LINK_TOOLS: Record<DiagramKind, LinkTool[]> = {
  bdd: link("compose"), ibd: link("connect"), req: link("derive", "refine", "satisfy", "trace"),
  uc: [{ kind: "trace", zh: "參與者", en: "actor", hint: "從使用案例拉到參與的利害關係人" }, ...link("include")],
  act: link("succession"), stm: link("transition"), custom: ALL_LINKS, layer: ALL_LINKS,
};
export const PALETTE: Record<DiagramKind, string[]> = {
  bdd: ["System", "Subsystem", "Component", "ExternalEntity"],
  req: ["Need", "Goal", "Objective", "MOE", "MissionRequirement", "SystemRequirement", "SubsystemRequirement", "ComponentRequirement", "VerificationEvent"],
  act: ["MissionPhase", "Function"],
  ibd: [],
  uc: ["Stakeholder", "UseCase"],
  stm: ["Mode"],
  custom: [], layer: [],
};
/** 工具列上每個類別畫成哪種圖形：結構類別是定義（方角），其餘是使用（圓角）。 */
export const CATEGORY_SHAPE: Record<string, Shape> = { System: "def", Subsystem: "def", Component: "def", ExternalEntity: "def" };
