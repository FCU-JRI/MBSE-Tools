// 刪除元素時要移除哪些原始碼，以及因此會一起消失哪些元素。
// 伺服器的 deleteElementText（真的刪除）和網頁的提醒共用這一份，提醒的數量才不會和實際結果不同。只計算，不改任何東西。
export interface Loc { line: number; col: number; endLine: number; endCol: number }
interface El { id: string; kind: string; name: string; category: string | null; shortName: string | null; owner: string | null; typeIds: string[]; file: string; loc?: Loc | null }
interface Rel { from: string; to: string; file?: string; loc?: Loc | null; outer?: Loc | null }

export const within = (inner: Loc, outer: Loc) =>
  (inner.line > outer.line || (inner.line === outer.line && inner.col >= outer.col)) &&
  (inner.endLine < outer.endLine || (inner.endLine === outer.endLine && inner.endCol <= outer.endCol));

/** blocking：還有這些地方引用它，伺服器會拒絕刪除。locs：要移除的原始碼，都在 el 的檔案裡。relations 只放同一個檔案的。 */
export function removalOf<E extends El, R extends Rel>(el: E, elements: readonly E[], relations: readonly R[]): { locs: Loc[]; blocking: E[] } {
  const inside = (x: E, outer: E) => !!(x.loc && outer.loc && within(x.loc, outer.loc));
  const users = elements.filter((x) => x.id !== el.id && x.file === el.file && x.typeIds.includes(el.id) && !inside(x, el));
  // 以它為型別的實例（例如 part rocket : 火箭）在樹與圖上看不到，使用者無從先刪，所以一併刪除。
  // 但寫在別的元素裡面的引用（例如需求的 subject）不能默默拿掉，要請使用者先處理那個元素。
  const instances = users.filter((x) => x.kind !== "ReferenceUsage" && x.loc);
  const blocking = users.filter((x) => !instances.includes(x) && !instances.some((i) => inside(x, i)));
  const removed = [el, ...instances];
  const ids = new Set(removed.map((x) => x.id));
  for (const x of elements) if (removed.some((r) => r.id !== x.id && inside(x, r))) ids.add(x.id);
  // 被刪的是衍生連結的母需求時，整條連結都要拿掉（連結上可能還掛著其他子需求）
  const rel = relations.filter((r) => (ids.has(r.from) || ids.has(r.to)) && r.loc).map((r) => ((ids.has(r.to) ? r.outer : null) ?? r.loc) as Loc);
  return { locs: [...removed.map((x) => x.loc as Loc), ...rel], blocking };
}

/** 從右欄刪介面時，依序要刪的元素：介面本身和兩端的連接埠（只列還在的） */
export const interfaceTargets = <E extends El>(sn: string | null, file: string, elements: readonly E[]): E[] =>
  [elements.find((e) => e.kind === "InterfaceUsage" && e.shortName === sn), ...elements.filter((e) => e.kind === "PortUsage" && e.file === file && (e.shortName === `${sn}-A` || e.shortName === `${sn}-B`))].filter((x): x is E => !!x);

/** 刪除這些元素之後會消失的所有元素（包含它們自己），同一個只算一次。註解與空套件只有自己。 */
export function removedWith<E extends El>(targets: readonly E[], elements: readonly E[], relations: readonly Rel[]): Set<string> {
  const ids = new Set<string>();
  for (const t of targets) {
    ids.add(t.id);
    if (t.kind === "Package" || !t.loc) continue;
    const { locs } = removalOf(t as El, elements, relations.filter((r) => r.file === t.file));
    for (const e of elements) if (e.file === t.file && e.loc && locs.some((l) => within(e.loc!, l))) ids.add(e.id);
  }
  // 沒有自己位置的元素跟著擁有它的元素一起消失
  for (let grew = true; grew;) { grew = false; for (const e of elements) if (!ids.has(e.id) && !e.loc && e.owner && ids.has(e.owner)) { ids.add(e.id); grew = true; } }
  return ids;
}

const ORDER = ["定義", "零件", "實例", "候選", "連接埠", "套件", "註解", "其他項目"] as const;
/** 提醒裡怎麼稱呼這個元素：寫在套件裡的零件使用是實例，設計方案底下的是候選，其他的是零件 */
function kindOf(e: El, byId: Map<string, El>): (typeof ORDER)[number] {
  const owner = byId.get(e.owner ?? "");
  if (/Definition$/.test(e.kind)) return "定義";
  if (e.kind === "PartUsage") return owner?.kind === "Package" ? "實例" : owner?.category === "DesignAlternative" ? "候選" : "零件";
  return e.kind === "PortUsage" ? "連接埠" : e.kind === "Package" ? "套件" : e.kind === "Comment" ? "註解" : "其他項目";
}

/** 各種各幾個（0 的不列） */
export function countKinds(ids: Iterable<string>, elements: readonly El[]): [string, number][] {
  const byId = new Map(elements.map((e) => [e.id, e])), n = new Map<string, number>();
  for (const id of ids) { const e = byId.get(id); if (e) { const k = kindOf(e, byId); n.set(k, (n.get(k) ?? 0) + 1); } }
  return ORDER.flatMap((k): [string, number][] => (n.get(k) ? [[k, n.get(k)!]] : []));
}

/**
 * 刪除前的提醒：只說明會一起刪掉什麼，不擋。沒有連帶刪除就回傳 null。
 * 寫「預計」，因為伺服器仍可能拒絕（例如還被其他元素引用）。
 * targets：實際會依序刪除的元素，預設就是選取的；從右欄刪介面時還有兩端的連接埠。
 */
export function removalNote(selected: readonly El[], elements: readonly El[], relations: readonly Rel[], targets: readonly El[] = selected): string | null {
  if (!selected.length) return null;
  const byId = new Map(elements.map((e) => [e.id, e])), all = removedWith(targets, elements, relations);
  const list = (ids: Iterable<string>) => countKinds(ids, elements).map(([k, n]) => `${n} 個${k}`).join("、");
  const isDef = (e: El) => /Definition$/.test(e.kind);
  /** 只拿掉使用，定義會留著 */
  const isUse = (e: El) => e.kind === "PartUsage" && e.typeIds.some((t) => byId.has(t) && isDef(byId.get(t)!) && !all.has(t));
  const chosen = new Set(selected.map((e) => e.id)), extra = [...all].filter((id) => !chosen.has(id)), more = list(extra);
  if (selected.length > 1) {
    if (!more && selected.every(isUse)) return `只會拿掉這 ${selected.length} 個零件，定義會留著。`;
    return more || selected.some(isDef) ? `預計共刪除 ${list(all)}（重複的只算一次）。` : null;
  }
  const e = selected[0];
  if (isDef(e)) return `預計會刪除定義${more ? `，以及 ${more}` : ""}。`;
  if (isUse(e)) return `只會拿掉這個${kindOf(e, byId)}，定義會留著。${more ? `預計也會刪除 ${more}。` : ""}`;
  return more ? `預計也會刪除 ${more}。` : null;
}
