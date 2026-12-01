// 關係能不能建立：伺服器（planRelation）和網頁（拉線、從清單選、右欄加入關係）共用這一份，兩邊才不會不一樣。
// 這裡只看模型資料；寫成什麼文字、插在檔案哪裡，仍由伺服器決定，寫入後也一定重新解析。
// 另外處理「框代表定義，但關係要連到使用」：connect 一定要用零件的使用，allocate 的對象也是。有多個使用時列出來讓人選，不自動猜。

export interface RelEl { id: string; kind: string; category: string | null; name: string; owner: string | null; typeIds: string[]; file: string; shared: boolean; qualifiedName: string }
export interface RelModel { elements: readonly RelEl[]; relations: readonly { kind: string; from: string; to: string }[] }

export interface RelKind { kind: string; zh: string; en: string; hint: string; /** 這條關係怎麼念 */ say: (a: string, b: string) => string }
/** 可以在圖上建立的 12 種關係（順序就是工具列與選單的順序） */
export const REL_KINDS: RelKind[] = [
  { kind: "compose", zh: "組成", en: "part", hint: "從整體拉到部分（兩端都是系統、次系統或元件的定義）；會在整體裡建立一個零件", say: (a, b) => `${a} 裡面有 ${b}` },
  { kind: "connect", zh: "連接", en: "connect", hint: "在同一個上層裡的兩個零件之間拉線", say: (a, b) => `${a} 和 ${b} 相連` },
  { kind: "satisfy", zh: "滿足", en: "satisfy", hint: "從負責的系統或元件拉到需求", say: (a, b) => `${a} 滿足 ${b}` },
  { kind: "allocate", zh: "分配", en: "allocate", hint: "從功能拉到負責執行的次系統或元件", say: (a, b) => `${a} 分配給 ${b}` },
  { kind: "derive", zh: "衍生", en: "#derivation connection", hint: "從衍生出的需求拉到來源需求或目的", say: (a, b) => `${a} 衍生自 ${b}` },
  { kind: "basis", zh: "設計依據", en: "#basis", hint: "從需求拉到它依據的上一層設計產出（介面、設計決策、選定方案）", say: (a, b) => `${a} 的依據是 ${b}` },
  { kind: "succession", zh: "先後", en: "first … then", hint: "從前一步拉到下一步（同一個任務或活動內）", say: (a, b) => `${a} 之後是 ${b}` },
  { kind: "transition", zh: "轉換", en: "transition", hint: "從原狀態拉到新狀態（同一個模式內）", say: (a, b) => `${a} 轉換到 ${b}` },
  { kind: "include", zh: "包含", en: "include", hint: "從使用案例拉到它會用到的另一個使用案例", say: (a, b) => `${a} 包含 ${b}` },
  { kind: "fix", zh: "修正了", en: "#fix", hint: "從風險拉到為了它回頭修正的元素", say: (a, b) => `${a} 修正了 ${b}` },
  { kind: "refine", zh: "細化", en: "#refinement dependency", hint: "從細化者（例如量度）拉到被細化的項目", say: (a, b) => `${a} 細化了 ${b}` },
  { kind: "trace", zh: "追溯", en: "#trace／stakeholder／actor", hint: "從項目拉到它的來源。拉到利害關係人時，期望寫成 stakeholder、使用案例寫成 actor", say: (a, b) => `${a} 追溯到 ${b}` },
];
export const REL_KIND = new Map(REL_KINDS.map((k) => [k.kind, k]));

const isDef = (e: RelEl) => /Definition$/.test(e.kind);
const isUsage = (e: RelEl) => /Usage$/.test(e.kind);
/** 可以當 satisfy 對象的需求使用（解析器只接受這一類） */
const isReqUsage = (e: RelEl) => /(Requirement|Concern|Viewpoint)Usage$/.test(e.kind);
const SHARED = "這是共用元件庫的內容，不能在專案內修改。請管理員到「管理」頁修改。";

/** 查表：同一份模型重複判斷很多次時只建一次索引 */
export interface RelIndex { byId: Map<string, RelEl>; has: Set<string>; usages: Map<string, RelEl[]>; rootFile: string }
const indexed = new WeakMap<object, RelIndex>();
export function relIndex(a: RelModel): RelIndex {
  const hit = indexed.get(a);
  if (hit) return hit;
  const byId = new Map(a.elements.map((e) => [e.id, e])), usages = new Map<string, RelEl[]>();
  for (const e of a.elements) if (e.kind === "PartUsage") for (const t of e.typeIds) if (byId.get(t)?.kind === "PartDefinition") usages.set(t, [...(usages.get(t) ?? []), e]);
  const ix: RelIndex = { byId, usages, has: new Set(a.relations.map((r) => `${r.kind}|${r.from}|${r.to}`)), rootFile: a.elements.find((e) => e.kind === "Package" && e.qualifiedName === "Project")?.file || "model.sysml" };
  indexed.set(a, ix);
  return ix;
}

/** 把 part 放進 whole 會不會繞回自己（whole 已經在 part 的下層） */
export function composeLoops(a: RelModel, whole: string, part: string): boolean {
  const ix = relIndex(a), seen = new Set<string>(), queue = [part];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === whole) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const u of a.elements) if (u.owner === cur && u.kind === "PartUsage") queue.push(...u.typeIds.filter((t) => ix.byId.get(t)?.kind === "PartDefinition"));
  }
  return false;
}

/** 分配的實際對象：選到定義時，換成以它為型別的零件 */
export function allocateTargets(a: RelModel, to: RelEl): RelEl[] { return isDef(to) ? relIndex(a).usages.get(to.id) ?? [] : [to]; }

/** 這條關係不能建立的原因；可以建立就是 null。兩端就是要寫進模型的那兩個元素。 */
export function relationError(a: RelModel, kind: string, from: RelEl | undefined, to: RelEl | undefined): string | null {
  if (!from || !to) return "找不到要連結的元素。";
  if (from.id === to.id) return "不能把元素連到自己。";
  const ix = relIndex(a), owner = from.owner ? ix.byId.get(from.owner) : undefined;
  if (!REL_KIND.has(kind)) return "不支援的關係類型。";
  if (ix.has.has(`${kind}|${from.id}|${to.id}`)) return "這條關係已經存在。";
  switch (kind) {
    case "derive":
      // 標準庫的需求衍生連結兩端都必須是需求（F-36）
      return /RequirementUsage$/.test(from.kind) && /RequirementUsage$/.test(to.kind) ? null : "衍生只能連接需求類的項目（需要、目標、目的、量度、各層需求）。其他項目之間請用「追溯」。";
    case "basis": return /RequirementUsage$/.test(from.kind) ? null : "設計依據的起點必須是需求。";
    case "fix": return from.category === "Risk" ? null : "「修正了」的起點必須是風險。";
    case "satisfy":
      if (!isReqUsage(to)) return "「滿足」的對象必須是需求。";
      return isDef(from) && from.shared ? SHARED : null; // 選到定義時寫進它的主體
    case "include":
      if (from.kind !== "UseCaseUsage" || to.kind !== "UseCaseUsage") return "「包含」只能連接兩個使用案例。";
      return from.shared ? SHARED : null;
    case "trace":
      // 追溯到利害關係人：寫在需求或使用案例的主體裡（F-37）
      return to.category === "Stakeholder" && to.kind === "PartUsage" && (from.kind === "RequirementUsage" || from.kind === "UseCaseUsage") && from.shared ? SHARED : null;
    case "compose":
      if (from.kind !== "PartDefinition" || to.kind !== "PartDefinition") return "結構分解只能連接兩個定義（part def）。";
      if (composeLoops(a, from.id, to.id)) return `「${from.name}」已經在「${to.name}」的下層，不能再反過來放進去。`;
      return from.shared ? SHARED : null;
    case "allocate": {
      if (!isUsage(from)) return "分配的起點必須是功能這類的使用，不能是定義。";
      const targets = allocateTargets(a, to);
      if (!targets.length) return `「${to.name}」還沒有放進系統的結構，無法分配。請先把它加為某個系統的零件（組成）。`;
      if (targets.length > 1) return `「${to.name}」有 ${targets.length} 個使用，請選要分配給哪一個。`;
      // 零件若定義在某個系統定義裡，分配寫進那個定義的主體，要在同一個檔案
      const host = targets[0].owner ? ix.byId.get(targets[0].owner) : undefined;
      if (host && isDef(host)) { if (host.shared) return SHARED; if (host.file !== ix.rootFile) return "功能與分配對象在不同檔案，請到模型頁的「原始碼」建立分配。"; }
      return null;
    }
    case "connect": case "succession": case "transition":
      if (kind === "connect" && (isDef(from) || isDef(to))) return "連接的兩端必須是零件的使用，不能是定義。";
      if (!owner || owner.id !== to.owner) return "兩端必須在同一個上層元素內。";
      if (kind === "succession" && !/^Action/.test(owner.kind)) return "先後順序只能建立在同一個任務或活動之內。";
      if (kind === "transition" && !/^State/.test(owner.kind)) return "狀態轉換只能建立在同一個模式之內。";
      return owner.shared ? SHARED : null;
    default: return null;
  }
}

/** 一種可以建立的寫法：實際要送給伺服器的兩端 */
export interface RelChoice { from: string; to: string }
/**
 * 兩個框之間，這種關係可以怎麼建立。框代表定義時，connect 換成它的使用、allocate 的對象換成它的使用；
 * 其他關係（compose、satisfy…）照 planRelation 的要求直接用框代表的元素。
 * 回傳超過一個，代表同一個定義有多個使用，要讓使用者選。
 */
export function relationChoices(a: RelModel, kind: string, fromId: string, toId: string): RelChoice[] {
  const ix = relIndex(a), from = ix.byId.get(fromId), to = ix.byId.get(toId);
  if (!from || !to || fromId === toId) return []; // 同一個框不算，即使它有兩個使用：請從清單選
  const usesOf = (e: RelEl) => (e.kind === "PartDefinition" ? ix.usages.get(e.id) ?? [] : [e]);
  const froms = kind === "connect" ? usesOf(from) : [from];
  const tos = kind === "connect" ? usesOf(to) : kind === "allocate" ? allocateTargets(a, to) : [to];
  return froms.flatMap((f) => tos.filter((t) => !relationError(a, kind, f, t)).map((t) => ({ from: f.id, to: t.id })));
}
/** 兩個框之間可以建立的關係種類 */
export const relationKinds = (a: RelModel, from: string, to: string): string[] => REL_KINDS.map((k) => k.kind).filter((k) => relationChoices(a, k, from, to).length > 0);

/** 為什麼不能連（拉線失敗時顯示）：先看框本身，再看換成使用之後的原因 */
export function whyNot(a: RelModel, kind: string | null, fromId: string, toId: string): string {
  const ix = relIndex(a), from = ix.byId.get(fromId), to = ix.byId.get(toId);
  if (!kind) return from && to && from.id === to.id ? "不能把元素連到自己。" : "這兩個元素之間沒有可以新增的關係，或已經都建立過了。";
  if (kind === "connect" && from && to && from.id !== to.id) {
    const fs = from.kind === "PartDefinition" ? ix.usages.get(from.id) ?? [] : [from], ts = to.kind === "PartDefinition" ? ix.usages.get(to.id) ?? [] : [to];
    const none = !fs.length ? from : !ts.length ? to : null;
    if (none) return `「${none.name}」還沒有放進任何系統，沒有零件可以連接。請先用「組成」把它放進去。`;
    const errs = fs.flatMap((f) => ts.map((t) => relationError(a, kind, f, t)));
    return errs.find((e) => e === "這條關係已經存在。") ?? errs.find(Boolean) ?? "兩端必須在同一個上層元素內。";
  }
  return relationError(a, kind, from, to) ?? "這條關係不能建立。";
}
