// 刪除的規則（MOD-21）：右欄、圖、表格和整批刪除都走這裡，預覽也用同一份，所以看到的就是會發生的。
// 一次可以刪多個，全部成功才儲存，只有一個提交，復原一次就全部回來。
import type { Element } from "./extract.ts";
import { deleteElementsText, deletePackageText } from "./edits.ts";
import * as store from "./projects.ts";
import { editable, isUserPackage } from "./routes/common.ts";
import type { An } from "./routes/common.ts";
import { buildModel, viewKeyOfPart } from "../web/src/pages/model/views.ts";

const STRUCTURAL = new Set(["System", "Subsystem", "Component", "ExternalEntity"]);
const nameOf = (e: Element) => `${e.shortName ?? ""} ${e.name}`.trim();

/**
 * 下一層的元素：定義裡由零件組成的系統、次系統、元件（零件的型別就是下一層的定義）。
 * 只看這種能確定的組成關係。需求、風險等歸在哪一層是模型頁順著關係推出來的，不能拿來擋刪除，只在預覽提醒（Mars 2026-12-01）。
 */
export function lowerParts(a: An, def: Element): { usage: Element; def: Element }[] {
  if (def.kind !== "PartDefinition" || !STRUCTURAL.has(def.category ?? "")) return [];
  return a.elements.filter((u) => u.owner === def.id && u.kind === "PartUsage").flatMap((usage) => {
    const d = a.elements.find((x) => usage.typeIds.includes(x.id) && x.kind === "PartDefinition" && STRUCTURAL.has(x.category ?? ""));
    return d ? [{ usage, def: d }] : [];
  });
}

export interface DeletePlan { file: string; content: string; after: An; targets: Element[]; names: string[] }

/** 套用刪除並重新解析（不儲存）。不能刪就丟出說明原因的 UserError。 */
export async function planDelete(id: string, before: An, ids: string[]): Promise<DeletePlan> {
  if (!ids.length) throw new store.UserError("請先選取要刪除的項目。");
  if (ids.length > 200) throw new store.UserError("一次最多刪除 200 個項目。");
  const picked = [...new Set(ids)].map((x) => { const e = before.elements.find((y) => y.id === x); if (!e) throw new store.UserError("找不到這個元素。"); return editable(e); });
  const set = new Set(picked.map((e) => e.id));
  for (const el of picked) {
    if (el.kind !== "Package") continue;
    if (!isUserPackage(el)) throw new store.UserError("這是工具依類別建立的套件，不能刪除。");
    if (before.elements.some((e) => e.owner === el.id && !set.has(e.id))) throw new store.UserError(`「${el.name}」裡面還有項目，請先把它們移出來。`);
  }
  for (const el of picked) {
    // 一起選取要刪的零件或它的定義不算
    const rest = lowerParts(before, el).filter((x) => !set.has(x.usage.id) && !set.has(x.def.id));
    if (rest.length) throw new store.UserError(`「${nameOf(el)}」的下一層還有 ${rest.length} 個元素（${rest.slice(0, 6).map((x) => x.def.name).join("、")}${rest.length > 6 ? "…" : ""}），請先搬走或刪除它們。`);
  }
  // 介面連同兩端的連接埠一起刪
  const ports = picked.filter((e) => e.kind === "InterfaceUsage" && e.shortName).flatMap((e) => before.elements.filter((p) => p.kind === "PortUsage" && p.file === e.file && (p.shortName === `${e.shortName}-A` || p.shortName === `${e.shortName}-B`)));
  const targets = [...new Map([...picked.filter((e) => e.kind !== "Package"), ...ports].map((e) => [e.id, e])).values()];
  const packages = picked.filter((e) => e.kind === "Package");
  const file = picked[0].file;
  if ([...targets, ...packages].some((e) => e.file !== file)) throw new store.UserError("要刪除的項目在不同檔案，請分次處理。");

  let content = await store.readFile(id, file), after = before;
  if (targets.length) {
    const outside = outsideRelations(before, targets, file);
    if (outside.length) throw new store.UserError(`還有 ${outside.length} 條寫在其他檔案（${[...new Set(outside.map((r) => r.file))].join("、")}）的關係指向它，請先移除。`);
    content = deleteElementsText(content, targets, before.elements, before.relations.filter((r) => r.file === file));
    after = await store.analyzeProject(id, { file, content });
  }
  for (const p of packages) {
    if (!after.ok) break;
    const cur = after.elements.find((e) => e.kind === "Package" && e.qualifiedName === p.qualifiedName);
    if (!cur) continue; // 已經跟著別的項目一起刪掉
    content = deletePackageText(content, cur, after.elements.find((e) => e.id === cur.owner));
    after = await store.analyzeProject(id, { file, content });
  }
  return { file, content, after, targets: [...targets, ...packages], names: picked.map(nameOf) };
}

/** 寫在其他檔案、指到要刪的元素（含寫在它裡面的、以它為型別的實例）的關係 */
function outsideRelations(a: An, targets: Element[], file: string): An["relations"] {
  const gone = new Set(targets.map((t) => t.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const e of a.elements) if (!gone.has(e.id) && e.file === file && ((e.owner && gone.has(e.owner)) || (e.kind !== "ReferenceUsage" && targets.some((t) => e.typeIds.includes(t.id))))) { gone.add(e.id); grew = true; }
  }
  return a.relations.filter((r) => (gone.has(r.from) || gone.has(r.to)) && r.file !== file);
}

export interface DeletePreview {
  /** 選取的項目 */ targets: { id: string; name: string }[];
  /** 會一起刪掉的其他元素；in 是它原本寫在哪裡 */ elements: { id: string; name: string; in: string }[];
  /** 會一起刪掉的關係 */ relations: { kind: string; from: string; to: string }[];
  /** 會一起刪掉的註解 */ comments: string[];
  /** 不會刪、但會拿掉其中一個對象的註解 */ trimmed: string[];
  /** 只提醒、不擋：推算歸在這一層、不會一起刪掉的需求和風險（依要刪的定義分開列） */ stays: { layer: string; items: string[] }[];
}

/** 要刪的系統、次系統、元件，它那張層級圖上的需求和風險。歸屬是推算的，所以只提醒；會一起刪掉的不列。 */
function staying(before: An, ids: Set<string>, gone: Set<string>): DeletePreview["stays"] {
  const defs = before.elements.filter((e) => ids.has(e.id) && e.kind === "PartDefinition" && STRUCTURAL.has(e.category ?? ""));
  if (!defs.length) return [];
  const M = buildModel({ project: { gates: [] }, analysis: before } as never);
  return defs.map((d) => ({ layer: nameOf(d), items: M.inView(viewKeyOfPart(d.id)).filter((u) => (u.kind === "req" || u.kind === "risk") && !gone.has(u.id)).map((u) => nameOf(u.el as unknown as Element)) })).filter((x) => x.items.length);
}

/** 比對刪除前後的模型，列出真的會消失的東西。 */
export function previewOf(before: An, plan: DeletePlan, ids: string[]): DeletePreview {
  const key = (e: Element) => `${e.kind}|${e.qualifiedName}`, left = new Map<string, number>();
  for (const e of plan.after.elements) left.set(key(e), (left.get(key(e)) ?? 0) + 1);
  const gone: Element[] = [];
  for (const e of before.elements) { const n = left.get(key(e)) ?? 0; if (n > 0) left.set(key(e), n - 1); else gone.push(e); }
  const byId = new Map(before.elements.map((e) => [e.id, e])), after = new Map(plan.after.elements.map((e) => [e.id, e]));
  const picked = new Set(ids);
  const relKey = (k: string, f: string, t: string) => `${k}|${f}|${t}`, rels = new Map<string, number>();
  for (const r of plan.after.relations) { const k = relKey(r.kind, after.get(r.from)?.qualifiedName ?? "", after.get(r.to)?.qualifiedName ?? ""); rels.set(k, (rels.get(k) ?? 0) + 1); }
  const relations: DeletePreview["relations"] = [];
  for (const r of before.relations) {
    const f = byId.get(r.from), t = byId.get(r.to), k = relKey(r.kind, f?.qualifiedName ?? "", t?.qualifiedName ?? ""), n = rels.get(k) ?? 0;
    if (n > 0) rels.set(k, n - 1); else relations.push({ kind: r.kind, from: f ? nameOf(f) : "", to: t ? nameOf(t) : "" });
  }
  const nextNotes = new Map(plan.after.elements.filter((e) => e.kind === "Comment").map((e) => [e.qualifiedName, e.about.length]));
  return {
    targets: [...picked].map((x) => byId.get(x)).filter((e): e is Element => !!e).map((e) => ({ id: e.id, name: e.kind === "Comment" ? `註解：${e.doc}` : nameOf(e) })),
    elements: gone.filter((e) => !picked.has(e.id) && e.kind !== "Comment").map((e) => ({ id: e.id, name: nameOf(e), in: byId.get(e.owner ?? "")?.name ?? "" })),
    relations,
    comments: gone.filter((e) => e.kind === "Comment" && !picked.has(e.id)).map((e) => e.doc),
    stays: staying(before, picked, new Set(gone.map((e) => e.id))),
    trimmed: before.elements.filter((e) => e.kind === "Comment" && (nextNotes.get(e.qualifiedName) ?? e.about.length) < e.about.length).map((e) => e.doc),
  };
}
