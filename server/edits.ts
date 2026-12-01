// 引導模式的編輯：把表單內容轉成 SysML v2 文字，插入模型檔的對應套件。
// 只做局部插入，不重排檔案其他內容。
import type { Element } from "./extract.ts";
import { CATEGORY } from "./metamodel.ts";
import type { MetaSpec } from "./metamodel.ts";
import { UserError } from "./projects.ts";
import { methodKind } from "./upgrade.ts";

/** 名稱若不是基本識別字就加單引號。 */
export function quote(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}
const qname = (qualified: string) => qualified.split("::").map(quote).join("::");
const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
const docText = (s: string) => s.replace(/\*\//g, "* /").trim();

export interface NewElement {
  category: string;
  name: string;
  shortName?: string;
  doc?: string;
  attrs?: Record<string, string>;
  source?: { doc?: string; ref?: string }; // 出處
  verifies?: string; // 驗證事件：被驗證需求的完整名稱
  method?: string; // 標準庫 VerificationMethodKind 的值：test | analyze | inspect | demo（也接受舊代號 byTest 等）
  parent?: string; // 結構元素：上層定義的完整名稱
}

export function nextShortName(elements: Element[], prefix: string): string {
  const re = new RegExp(`^${prefix.replace(/[-]/g, "\\-")}-(\\d+)$`);
  const max = elements.reduce((m, e) => Math.max(m, Number(e.shortName?.match(re)?.[1] ?? 0)), 0);
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

export function snippetFor(n: NewElement, elements: Element[], indent: string): string {
  const cat = CATEGORY.get(n.category);
  if (!cat) throw new UserError("未知的元素類別。");
  const name = n.name.trim();
  if (!name) throw new UserError("請填名稱。");
  if (/[\r\n]/.test(name)) throw new UserError("名稱不能換行。");
  const sn = (n.shortName?.trim() || nextShortName(elements, cat.prefix)).replace(/'/g, "");
  if (elements.some((e) => e.shortName === sn)) throw new UserError(`編號 ${sn} 已被使用。`);

  const body: string[] = [];
  if (n.doc?.trim()) body.push(`doc /* ${docText(n.doc)} */`);
  for (const f of cat.fields ?? []) {
    const v = n.attrs?.[f.name]?.trim();
    if (!v) continue;
    if (f.type === "text") body.push(`:>> ${f.name} = ${str(v)};`);
    else if (!/^-?\d+(\.\d+)?$/.test(v)) throw new UserError(`「${f.zh}」必須是數字。`);
    else body.push(`:>> ${f.name} = ${f.type === "real" && !v.includes(".") ? v + ".0" : v};`);
  }
  if (n.source?.doc?.trim()) body.push(sourceText(n.source.doc, n.source.ref ?? ""));
  if (cat.keyword === "verification") {
    if (n.verifies) body.push(`objective { verify ${qname(n.verifies)}; }`);
    if (n.method) {
      const kind = methodKind(n.method);
      if (!kind) throw new UserError("驗證方法不合法。");
      body.push(`@VerificationMethod { kind = VerificationMethodKind::${kind}; }`);
    }
  }
  const head =
    cat.keyword.endsWith("part def")
      ? `${cat.keyword} <'${sn}'> ${quote(name)} :> ${cat.id}`
      : `${cat.keyword} <'${sn}'> ${quote(name)} : ${cat.id}`;
  if (body.length === 0) return `${indent}${head};\n`;
  return `${indent}${head} {\n${body.map((l) => `${indent}    ${l}\n`).join("")}${indent}}\n`;
}

export interface NewRelation {
  kind: "derive" | "refine" | "trace" | "basis" | "fix" | "satisfy" | "allocate";
  from: string; // 完整名稱
  to: string;
}

export function relationSnippet(r: NewRelation, indent: string): string {
  const a = qname(r.from);
  const b = qname(r.to);
  switch (r.kind) {
    case "derive":
      // 標準庫的需求衍生連結（F-36）。from = 衍生出來的子需求，to = 來源的母需求
      return `${indent}#derivation connection { end #derive ::> ${a}; end #original ::> ${b}; }\n`;
    case "refine":
      return `${indent}#refinement dependency from ${a} to ${b};\n`;
    case "trace":
      return `${indent}#trace dependency from ${a} to ${b};\n`;
    case "basis":
      // from = 下一層需求，to = 上一層設計迴圈的產出
      return `${indent}#basis dependency from ${a} to ${b};\n`;
    case "fix":
      // from = 風險，to = 為了這個風險回頭修正的元素
      return `${indent}#fix dependency from ${a} to ${b};\n`;
    case "satisfy":
      // from = 負責滿足的系統或元件，to = 需求
      return `${indent}satisfy ${b} by ${a};\n`;
    case "allocate":
      return `${indent}allocate ${a} to ${b};\n`;
    default:
      throw new UserError("不支援的關係類型。");
  }
}

/** 在指定套件的結尾大括號前插入文字；套件不存在時在根套件內新增。 */
export function insertInto(content: string, elements: Element[], rootPackage: string, pkg: string | null, make: (indent: string) => string): string {
  const lines = content.split("\n");
  const root = elements.find((e) => e.kind === "Package" && e.qualifiedName === rootPackage);
  if (!root?.endLine) throw new UserError(`模型中找不到根套件 ${rootPackage}。`);
  const target = pkg ? elements.find((e) => e.kind === "Package" && e.qualifiedName === `${rootPackage}::${pkg}`) : root;
  if (target?.endLine) {
    const closing = lines[target.endLine - 1] ?? "";
    const base = closing.match(/^\s*/)?.[0] ?? "";
    lines.splice(target.endLine - 1, 0, make(base + "    ").replace(/\n$/, ""));
    return lines.join("\n");
  }
  const base = (lines[root.endLine - 1] ?? "").match(/^\s*/)?.[0] ?? "";
  const i1 = base + "    ";
  const block = `\n${i1}package ${quote(pkg as string)} {\n${make(i1 + "    ")}${i1}}`;
  lines.splice(root.endLine - 1, 0, block);
  return lines.join("\n");
}

/** 元素是不是這一行最後一個結束的東西（同一行後面還有別的內容就不是）。 */
function endsLine(last: string, target: Element): boolean {
  return !target.loc || target.loc.endLine !== target.endLine || Buffer.from(last, "utf8").subarray(Math.max(0, target.loc.endCol - 1)).toString("utf8").trim() === "";
}
/** 元素結尾那一行是不是 insertInside 處理得了的形狀。 */
export function canInsertInside(content: string, target: Element): boolean {
  if (!target.endLine) return false;
  const last = content.split("\n")[target.endLine - 1] ?? "";
  return /^\s*\}\s*$/.test(last) || (/[;}]\s*$/.test(last) && endsLine(last, target));
}

/** 在某個元素的主體內插入一行；元素若以分號結尾（沒有主體）就先展開成大括號。 */
export function insertInside(content: string, target: Element, make: (indent: string) => string): string {
  if (!target.endLine) throw new UserError("找不到元素在檔案中的位置。");
  const lines = content.split("\n");
  const i = target.endLine - 1;
  const last = lines[i] ?? "";
  const startIndent = (lines[(target.line ?? target.endLine) - 1] ?? "").match(/^\s*/)?.[0] ?? "";
  const body = make(startIndent + "    ").replace(/\n$/, "");
  if (/^\s*\}\s*$/.test(last)) {
    lines.splice(i, 0, body);
  } else if (/;\s*$/.test(last)) {
    lines[i] = last.replace(/;\s*$/, " {");
    lines.splice(i + 1, 0, body, `${startIndent}}`);
  } else if (/\}\s*$/.test(last) && endsLine(last, target)) {
    // 主體和結尾的大括號寫在同一行（例如 requirement x { doc /* … */ }）：把大括號移到新的一行
    lines[i] = last.replace(/\s*\}\s*$/, "");
    lines.splice(i + 1, 0, body, `${startIndent}}`);
  } else {
    throw new UserError("這個元素的寫法無法自動插入，請到模型頁的「原始碼」手動修改。");
  }
  return lines.join("\n");
}

// ───────── 修改與刪除 ─────────
import type { Loc, Relation } from "./extract.ts";

/** 位元組欄位（從 1 起算）轉成該行字串的索引。 */
function charIndex(lineText: string, byteCol: number): number {
  return Buffer.from(lineText, "utf8").subarray(0, Math.max(0, byteCol - 1)).toString("utf8").length;
}

/** 以新文字取代一段原始碼；取代後若整行只剩空白就移除該行。 */
export function replaceLoc(content: string, loc: Loc, text: string): string {
  const lines = content.split("\n");
  const first = lines[loc.line - 1] ?? "";
  const last = lines[loc.endLine - 1] ?? "";
  const merged = first.slice(0, charIndex(first, loc.col)) + text + last.slice(charIndex(last, loc.endCol));
  if (merged.trim() === "") lines.splice(loc.line - 1, loc.endLine - loc.line + 1);
  else lines.splice(loc.line - 1, loc.endLine - loc.line + 1, merged);
  return lines.join("\n");
}

const within = (inner: Loc, outer: Loc) =>
  (inner.line > outer.line || (inner.line === outer.line && inner.col >= outer.col)) &&
  (inner.endLine < outer.endLine || (inner.endLine === outer.endLine && inner.endCol <= outer.endCol));

/** 由後往前移除多段原始碼，避免位置位移；被其他段包住的段落略過。 */
export function removeLocs(content: string, locs: Loc[]): string {
  const uniq = locs.filter((l, i) => !locs.some((o, j) => j !== i && within(l, o) && !(within(o, l) && j > i)));
  uniq.sort((a, b) => b.line - a.line || b.col - a.col);
  return uniq.reduce((c, l) => replaceLoc(c, l, ""), content);
}

export function deleteElementText(content: string, el: Element, elements: Element[], relations: Relation[]): string {
  return deleteElementsText(content, [el], elements, relations);
}

/** 一次刪除多個元素（同一個檔案）：連同以它們為型別的實例、指到它們的關係，以及只說明它們的註解。 */
export function deleteElementsText(content: string, targets: Element[], elements: Element[], relations: Relation[]): string {
  const file = targets[0]?.file;
  if (targets.some((t) => !t.loc)) throw new UserError("找不到元素在檔案中的位置。");
  if (targets.some((t) => t.file !== file)) throw new UserError("要刪除的項目在不同檔案，請分次處理。");
  const inside = (x: Element, outer: Element) => !!(x.loc && outer.loc && x.file === outer.file && within(x.loc, outer.loc));
  const gone = (x: Element) => targets.some((t) => t.id === x.id || inside(x, t));
  // 以它為型別的實例（例如 part rocket : 火箭）在樹與圖上看不到，使用者無從先刪，所以一併刪除。
  // 但寫在別的元素裡面的引用（例如需求的 subject）不能默默拿掉，要請使用者先處理那個元素。
  const users = elements.filter((x) => x.file === file && !gone(x) && targets.some((t) => x.typeIds.includes(t.id)));
  const instances = users.filter((x) => x.kind !== "ReferenceUsage" && x.loc);
  const blocking = users.filter((x) => !instances.includes(x) && !instances.some((i) => inside(x, i)));
  if (blocking.length) {
    const where = blocking.slice(0, 3).map((u) => { const o = elements.find((e) => e.id === u.owner); return o ? `${o.shortName ?? ""} ${o.name}`.trim() : u.name; });
    throw new UserError(`還有 ${blocking.length} 處引用它（在 ${where.join("、")} 裡），請先刪除或修改那些項目。`);
  }
  const removed = [...targets, ...instances];
  const ids = new Set(removed.map((x) => x.id));
  for (const x of elements) if (removed.some((r) => r.id !== x.id && inside(x, r))) ids.add(x.id);
  // 被刪的是衍生連結的母需求時，整條連結都要拿掉（連結上可能還掛著其他子需求）
  const rel = relations.filter((r) => (ids.has(r.from) || ids.has(r.to)) && r.loc).map((r) => ((ids.has(r.to) ? r.outer : null) ?? r.loc) as Loc);
  // 註解：說明的對象都被刪了就一起刪；還有別的對象就只拿掉被刪的那幾個，才不會留下指向不存在元素的註解
  const notes = elements.filter((x) => x.kind === "Comment" && x.file === file && !ids.has(x.id) && x.loc && x.about.some((t) => ids.has(t)));
  const orphan = notes.filter((x) => x.about.every((t) => ids.has(t)));
  const partial = notes.filter((x) => !orphan.includes(x)).map((x) => ({ loc: x.loc as Loc, text: dropAbout(content, x, x.about.map((t) => !ids.has(t))) }));
  const drop = [...removed, ...orphan].map((x) => x.loc as Loc).concat(rel);
  // 由後往前套用：整段移除和註解的改寫放在一起排，位置才不會互相影響
  const uniq = drop.filter((l, i) => !drop.some((o, j) => j !== i && within(l, o) && !(within(o, l) && j > i)));
  const edits = [...uniq.map((loc) => ({ loc, text: "" })), ...partial.filter((p) => !uniq.some((o) => within(p.loc, o)))];
  edits.sort((x, y) => y.loc.line - x.loc.line || y.loc.col - x.loc.col);
  return edits.reduce((c, e) => replaceLoc(c, e.loc, e.text), content);
}

/** 註解的 about 只留下 keep 標成 true 的對象（順序和 about 相同）。 */
function dropAbout(content: string, el: Element, keep: boolean[]): string {
  const loc = el.loc as Loc, lines = content.split("\n");
  const first = lines[loc.line - 1] ?? "", last = lines[loc.endLine - 1] ?? "";
  const a = charIndex(first, loc.col), b = charIndex(last, loc.endCol);
  const src = loc.line === loc.endLine ? first.slice(a, b) : [first.slice(a), ...lines.slice(loc.line, loc.endLine - 1), last.slice(0, b)].join("\n");
  const m = /^([\s\S]*?\babout\s+)([\s\S]*?)(\s*\/\*[\s\S]*)$/.exec(src);
  const names = m?.[2].match(/(?:'(?:[^'\\]|\\.)*'|[^',])+/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  if (!m || names.length !== keep.length) throw new UserError(`註解「${el.name}」同時說明其他元素，寫法無法自動修改，請先到模型頁的「原始碼」處理。`);
  return m[1] + names.filter((_, i) => keep[i]).join(", ") + m[3];
}

export function setDocText(content: string, el: Element, doc: string): string {
  const text = doc.trim() ? `doc /* ${docText(doc)} */` : "";
  if (el.docLoc) return replaceLoc(content, el.docLoc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

export function setAttrText(content: string, el: Element, field: { name: string; zh: string; type: string; options?: { value: string; zh: string }[] }, value: string): string {
  const v = value.trim();
  let literal = "";
  if (v && field.options && !field.options.some((o) => o.value === v)) throw new UserError(`「${field.zh}」只能是${field.options.map((o) => `${o.zh}（${o.value}）`).join("或")}。`);
  if (v) {
    if (field.type === "text") literal = str(v);
    else if (!/^-?\d+(\.\d+)?$/.test(v)) throw new UserError(`「${field.zh}」必須是數字。`);
    else literal = field.type === "real" && !v.includes(".") ? v + ".0" : v;
  }
  const text = literal ? `:>> ${field.name} = ${literal};` : "";
  const loc = el.attrLoc[field.name];
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/** 改名：只改宣告所在行，以及引用它的關係與使用所在的行。 */
export function renameText(content: string, el: Element, newName: string, elements: Element[], relations: Relation[]): string {
  const name = newName.trim();
  if (!name) throw new UserError("請填名稱。");
  if (/[\r\n]/.test(name)) throw new UserError("名稱不能換行。");
  const oldTok = quote(el.name);
  const newTok = quote(name);
  const lineSet = new Set<number>();
  if (el.line) lineSet.add(el.line);
  for (const r of relations) { const w = r.outer ?? r.loc; if ((r.from === el.id || r.to === el.id) && w) for (let l = w.line; l <= w.endLine; l++) lineSet.add(l); }
  for (const x of elements) if (x.typeIds.includes(el.id) && x.line) lineSet.add(x.line);
  // 套件改名時，上層為它加的 public import 也要跟著改
  if (el.kind === "Package") content.split("\n").forEach((l, i) => { if (importLine(el.name).test(l) || l.includes(`${quote(el.name)}::`)) lineSet.add(i + 1); });
  // 註解的 about 引用了它
  for (const x of elements) if (x.about?.includes(el.id) && x.line) lineSet.add(x.line);
  const escaped = oldTok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = oldTok.startsWith("'") ? new RegExp(escaped, "g") : new RegExp(`(?<![A-Za-z0-9_'])${escaped}(?![A-Za-z0-9_'])`, "g");
  const lines = content.split("\n");
  for (const l of lineSet) if (lines[l - 1] !== undefined) lines[l - 1] = lines[l - 1].replace(re, () => newTok);
  return lines.join("\n");
}

/** 直接設定某個屬性的值（原樣寫入運算式，例如 3012.4 [m]）。模擬結果回寫用。 */
export function setRawAttrText(content: string, el: Element, name: string, expression: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new UserError("屬性名稱不合法。");
  const text = `:>> ${name} = ${expression};`;
  const loc = el.attrLoc[name];
  return loc ? replaceLoc(content, loc, text) : insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/** 修改編號（短名稱 <'...'>）。只改宣告那一行；原本沒有編號就加在名稱前面。 */
export function setShortNameText(content: string, el: Element, shortName: string, elements: Element[]): string {
  const sn = shortName.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,30}$/.test(sn)) throw new UserError("編號只能用英數、點、底線與連字號，最長 31 個字，且以英數開頭。");
  if (elements.some((e) => e.id !== el.id && e.shortName === sn)) throw new UserError(`編號 ${sn} 已被使用。`);
  if (!el.line) throw new UserError("找不到元素在檔案中的位置。");
  const lines = content.split("\n");
  const line = lines[el.line - 1] ?? "";
  const tok = quote(el.name);
  let next: string;
  if (el.shortName) {
    const old = `<'${el.shortName}'>`, bare = `<${el.shortName}>`;
    if (line.includes(old)) next = line.replace(old, () => `<'${sn}'>`);
    else if (line.includes(bare)) next = line.replace(bare, () => `<'${sn}'>`);
    else throw new UserError("這個元素的編號寫法無法自動修改，請到模型頁的「原始碼」修改。");
  } else {
    const i = line.indexOf(tok);
    if (i < 0) throw new UserError("這個元素的寫法無法自動加上編號，請到模型頁的「原始碼」修改。");
    next = line.slice(0, i) + `<'${sn}'> ` + line.slice(i);
  }
  lines[el.line - 1] = next;
  return lines.join("\n");
}

function sourceText(doc: string, ref: string): string {
  const d = doc.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,30}$/.test(d)) throw new UserError("文件編號不合法。");
  return `@Source { sourceDoc = ${str(d)};${ref.trim() ? ` sourceRef = ${str(ref.trim().slice(0, 80))};` : ""} }`;
}

/** 設定或清除出處（@Source）。 */
export function setSourceText(content: string, el: Element, doc: string, ref: string): string {
  const text = doc.trim() ? sourceText(doc, ref) : "";
  const loc = el.metaLoc.Source;
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/** CAD 連結（@CadLink）：設計迴圈第 5 步。只放連結與版本，不附檔；網址清空就拿掉。 */
export function setCadText(content: string, el: Element, url: string, version: string, tool: string): string {
  const u = url.trim(), v = version.trim(), t = tool.trim();
  let text = "";
  if (u) {
    if (!/^https?:\/\/\S{3,300}$/.test(u)) throw new UserError("CAD 連結必須是 http(s) 網址。");
    if (!v) throw new UserError("請填 CAD 版本。");
    if (v.length > 40 || t.length > 40) throw new UserError("版本與工具名稱最多 40 字。");
    text = `@CadLink { cadUrl = ${str(u)}; cadVersion = ${str(v)};${t ? ` cadTool = ${str(t)};` : ""} }`;
  }
  const loc = el.metaLoc.CadLink;
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/**
 * 說明性標記（@DesignRationale、@Rejection、@CriterionScale、@TradeSensitivity、@TpmTrend）：values 只帶要改的欄位，
 * 沒帶的欄位保留元素上原本的值；全部欄位都空就整個標記拿掉。文字最多 500 字。
 */
export function setMetaText(content: string, el: Element, spec: MetaSpec, values: Record<string, string>): string {
  const unknown = Object.keys(values).find((k) => !spec.fields.some((f) => f.name === k));
  if (unknown) throw new UserError(`「${spec.zh}」沒有「${unknown}」這個欄位。`);
  const parts: string[] = [];
  for (const f of spec.fields) {
    const v = (f.name in values ? String(values[f.name] ?? "") : el.attrs[f.name] ?? "").trim();
    if (!v) continue;
    if (f.type === "text") {
      if (v.length > 500) throw new UserError(`「${f.zh}」最多 500 字。`);
      parts.push(`${f.name} = ${str(v)};`);
    } else {
      if (!/^-?\d+(\.\d+)?$/.test(v) || Math.abs(Number(v)) > 1e9) throw new UserError(`「${f.zh}」必須是數字。`);
      parts.push(`${f.name} = ${f.type === "real" && !v.includes(".") ? v + ".0" : v};`);
    }
  }
  const text = parts.length ? `@${spec.id} { ${parts.join(" ")} }` : "";
  const loc = el.metaLoc[spec.id];
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

export const LAYERS = ["mission", "system", "subsystem", "component"] as const;
/** 層級（@LayerTag）：推不出層級時才手填；空字串就拿掉。 */
export function setLayerText(content: string, el: Element, layer: string): string {
  const l = layer.trim();
  if (l && !(LAYERS as readonly string[]).includes(l)) throw new UserError("層級只能是任務、系統、次系統或元件。");
  const text = l ? `@LayerTag { layer = ${str(l)}; }` : "";
  const loc = el.metaLoc.LayerTag;
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/** 使用者輸入的單位轉成解析器認得的寫法：N*s → 'N⋅s'、m/s^2 → 'm/s²'。 */
export function unitLiteral(u: string): string {
  const t = u.trim();
  if (!t) return "";
  if (!/^[A-Za-z0-9/*^·⋅²³._-]{1,20}$/.test(t)) throw new UserError("單位寫法不合法，例如 kg、mm、m/s、N*s。");
  const n = t.replace(/[*·]/g, "⋅").replace(/\^2/g, "²").replace(/\^3/g, "³");
  return /[/⋅²³]/.test(n) ? `['${n}']` : `[${n}]`;
}

/** 需求的數值條件：subject＋單行 require constraint，在需求主體的範圍內找。回傳目前的條件（沒有就 null）。 */
export interface Condition { subjectLine: number | null; constraintLine: number | null; subjectType: string; param: string; expr: string }
const SUBJECT_RE = /^\s*subject\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+?);\s*$/;
const REQUIRE_RE = /^\s*require\s+constraint\s*\{\s*(.*?)\s*\}\s*$/;
export function readCondition(content: string, el: Element): Condition | null {
  if (!el.line || !el.endLine) return null;
  const lines = content.split("\n");
  let subjectLine: number | null = null, constraintLine: number | null = null, subjectType = "", param = "", expr = "";
  for (let i = el.line; i < el.endLine - 1; i++) {
    const t = lines[i] ?? "";
    const m = SUBJECT_RE.exec(t);
    if (m && subjectLine === null) { subjectLine = i + 1; param = m[1]; subjectType = m[2].trim(); continue; }
    const c = REQUIRE_RE.exec(t);
    if (c && constraintLine === null) { constraintLine = i + 1; expr = c[1]; }
  }
  return subjectLine || constraintLine ? { subjectLine, constraintLine, subjectType, param, expr } : null;
}

const OPS = new Set([">=", "<=", "==", ">", "<"]);
/** 設定或清除需求的數值條件：subject 對象 : 型別; require constraint { 對象.屬性 運算 值 [單位] }。type 為空就清除。 */
export function setConditionText(content: string, el: Element, c: { type: string; attribute: string; op: string; value: string; unit: string }): string {
  if (!/RequirementUsage$/.test(el.kind)) throw new UserError("只有需求可以設定數值條件。");
  const cur = readCondition(content, el);
  const lines = content.split("\n");
  if (el.line && el.endLine) for (let i = el.line; i < el.endLine - 1; i++) if (/^\s*require\s+constraint\s*\{\s*$/.test(lines[i] ?? "") || (/^\s*require\s+constraint\b/.test(lines[i] ?? "") && !REQUIRE_RE.test(lines[i] ?? ""))) throw new UserError("這條需求的數值條件寫成多行，請到模型頁的「原始碼」修改。");
  const drop = (n: number | null) => { if (n) lines[n - 1] = "\u0000"; };
  if (!c.type.trim()) {
    drop(cur?.subjectLine ?? null); drop(cur?.constraintLine ?? null);
    return lines.filter((l) => l !== "\u0000").join("\n");
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.attribute)) throw new UserError("屬性名稱只能用英數與底線，例如 mass。");
  if (!OPS.has(c.op)) throw new UserError("比較方式只能是 ≥、≤、=、>、<。");
  if (!/^-?\d+(\.\d+)?([eE]-?\d+)?$/.test(c.value.trim())) throw new UserError("值必須是數字。");
  const unit = unitLiteral(c.unit);
  const param = cur?.param || "s";
  const num = c.value.trim().includes(".") || /[eE]/.test(c.value) ? c.value.trim() : `${c.value.trim()}.0`;
  const expr = `${param}.${c.attribute} ${c.op} ${num}${unit ? ` ${unit}` : ""}`;
  const indentOf = (n: number) => (lines[n - 1] ?? "").match(/^\s*/)?.[0] ?? "";
  const subjectText = (ind: string) => `${ind}subject ${param} : ${c.type};`;
  const reqText = (ind: string) => `${ind}require constraint { ${expr} }`;
  if (cur?.subjectLine) lines[cur.subjectLine - 1] = subjectText(indentOf(cur.subjectLine));
  if (cur?.constraintLine) lines[cur.constraintLine - 1] = reqText(indentOf(cur.constraintLine));
  let out = lines.join("\n");
  const missing: string[] = [];
  if (!cur?.subjectLine) missing.push("subject");
  if (!cur?.constraintLine) missing.push("constraint");
  if (missing.length) {
    out = insertInside(out, el, (ind) => missing.map((m) => (m === "subject" ? subjectText(ind) : reqText(ind))).join("\n") + "\n");
  }
  return out;
}

export const MATURITY = ["exists", "tentative", "frozen"] as const;
export interface InterfaceParam { name: string; a: string; b: string; unit: string }
const num = (v: string, what: string) => { const t = v.trim(); if (!/^-?\d+(\.\d+)?([eE]-?\d+)?$/.test(t)) throw new UserError(`${what}必須是數字。`); return t.includes(".") || /[eE]/.test(t) ? t : `${t}.0`; };
const unitText = (u: string) => { const l = unitLiteral(u); return l ? ` ${l}` : ""; };
/** 介面的宣告文字（寫進系統定義的主體）。兩端連到同名的連接埠；每個關鍵數字寫兩端的值並 assert 相等。 */
export function interfaceText(sn: string, name: string, kind: string, aPart: string, bPart: string, params: InterfaceParam[], indent: string): string {
  if (!name.trim() || /[\r\n]/.test(name)) throw new UserError("請填介面名稱。");
  const k = kind.trim();
  if (!["機械", "熱", "電", "流體", "資料", "人"].includes(k)) throw new UserError("介面種類只能是機械、熱、電、流體、資料、人。");
  const body = [`attribute :>> kind = ${JSON.stringify(k)};`];
  for (const p of params) {
    if (!p.name.trim()) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name.trim())) throw new UserError("關鍵數字的名稱只能用英數與底線，例如 diameter。");
    const n = p.name.trim(), u = unitText(p.unit);
    body.push(`attribute ${n}A = ${num(p.a, "A 端的值")}${u};`, `attribute ${n}B = ${num(p.b, "B 端的值")}${u};`, `assert constraint { ${n}A == ${n}B }`);
  }
  body.push(`@InterfaceStatus { maturity = "exists"; }`);
  const port = quote(sn);
  return `${indent}interface <'${sn}'> ${quote(name.trim())} : Interface connect ${quote(aPart)}.${port} to ${quote(bPart)}.${port} {\n${body.map((l) => `${indent}    ${l}\n`).join("")}${indent}}\n`;
}
/** 介面狀態（@InterfaceStatus）：成熟度與兩端是否同意。 */
export function setInterfaceStatusText(content: string, el: Element, maturity: string, agreedA: string, agreedB: string): string {
  if (!(MATURITY as readonly string[]).includes(maturity)) throw new UserError("介面成熟度只能是存在、暫定或凍結。");
  const who = (v: string) => { const t = v.trim().slice(0, 40); if (/["\\\r\n]/.test(t)) throw new UserError("同意者名稱不合法。"); return t; };
  const a = who(agreedA), b = who(agreedB);
  const text = `@InterfaceStatus { maturity = ${JSON.stringify(maturity)};${a ? ` agreedA = ${JSON.stringify(a)};` : ""}${b ? ` agreedB = ${JSON.stringify(b)};` : ""} }`;
  const loc = el.metaLoc.InterfaceStatus;
  if (loc) return replaceLoc(content, loc, text);
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

// ───────── 套件與註解 ─────────

interface LineEdit { at: number; remove: number; insert: string[] } // at 為行的索引（從 0 起算）

/** 由後往前套用，位置不會互相影響；同一行上「取代」先於「插入」。 */
function applyEdits(content: string, edits: LineEdit[]): string {
  const lines = content.split("\n");
  const sorted = [...edits].sort((a, b) => b.at - a.at || b.remove - a.remove);
  for (const e of sorted) lines.splice(e.at, e.remove, ...e.insert);
  return lines.join("\n");
}

/** 元素的宣告必須獨占整行（前後沒有別的內容），才能整段搬移。 */
function wholeLines(lines: string[], el: Element): { first: number; last: number } {
  if (!el.loc) throw new UserError("找不到元素在檔案中的位置。");
  const first = lines[el.loc.line - 1] ?? "", last = lines[el.loc.endLine - 1] ?? "";
  const before = first.slice(0, charIndex(first, el.loc.col)), after = last.slice(charIndex(last, el.loc.endCol));
  if (before.trim() || after.trim()) throw new UserError(`「${el.name}」和其他內容寫在同一行，無法自動搬移，請到模型頁的「原始碼」處理。`);
  return { first: el.loc.line - 1, last: el.loc.endLine - 1 };
}

/** 在套件（或任何有主體的元素）結尾前插入幾行；沒有主體（以分號結尾）就展開成大括號。 */
function insertEdit(lines: string[], target: Element, make: (indent: string) => string[]): LineEdit {
  if (!target.endLine) throw new UserError("找不到套件在檔案中的位置。");
  const i = target.endLine - 1;
  const last = lines[i] ?? "";
  const startIndent = (lines[(target.line ?? target.endLine) - 1] ?? "").match(/^\s*/)?.[0] ?? "";
  const body = make(startIndent + "    ");
  if (/^\s*\}\s*$/.test(last)) return { at: i, remove: 0, insert: body };
  if (/\{\s*\}\s*$/.test(last)) return { at: i, remove: 1, insert: [last.replace(/\{\s*\}\s*$/, "{"), ...body, `${startIndent}}`] };
  if (/;\s*$/.test(last)) return { at: i, remove: 1, insert: [last.replace(/;\s*$/, " {"), ...body, `${startIndent}}`] };
  throw new UserError("這個套件的寫法無法自動插入，請到模型頁的「原始碼」手動修改。");
}

const reindent = (block: string[], indent: string): string[] => {
  const common = Math.min(...block.filter((l) => l.trim()).map((l) => l.match(/^\s*/)?.[0].length ?? 0));
  return block.map((l) => (l.trim() ? indent + l.slice(common) : ""));
};

const importLine = (name: string) => new RegExp(`^\\s*public\\s+import\\s+${quote(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}::\\*;\\s*$`);

/** 在元素或套件的主體結尾插入幾行（空主體 { } 與分號結尾都能處理）。 */
export function insertBody(content: string, target: Element, make: (indent: string) => string): string {
  return applyEdits(content, [insertEdit(content.split("\n"), target, (indent) => make(indent).replace(/\n$/, "").split("\n"))]);
}

/** 新套件的文字。 */
export function packageText(name: string, siblings: Element[], indent: string): string {
  const n = name.trim();
  if (!n) throw new UserError("請填套件名稱。");
  if (/[\r\n]/.test(n) || n.length > 60) throw new UserError("套件名稱不能換行，最長 60 個字。");
  if (siblings.some((e) => e.name === n)) throw new UserError(`這裡已經有叫「${n}」的項目。`);
  return `${indent}package ${quote(n)} { }\n`;
}

/**
 * 把元素搬進套件。套件必須直接位於元素目前所在的命名空間之下（或與元素目前的套件同層），
 * 這樣元素主體內原有的引用都還看得到；並在上層加上 public import，讓外面原本的引用繼續有效。
 */
export function moveIntoPackage(content: string, el: Element, pkg: Element, parent: Element): string {
  const lines = content.split("\n");
  const { first, last } = wholeLines(lines, el);
  const edits: LineEdit[] = [{ at: first, remove: last - first + 1, insert: [] }];
  edits.push(insertEdit(lines, pkg, (indent) => reindent(lines.slice(first, last + 1), indent)));
  if (pkg.line && parent.line && parent.endLine) {
    const has = lines.slice(parent.line - 1, parent.endLine).some((l) => importLine(pkg.name).test(l));
    if (!has) edits.push({ at: pkg.line - 1, remove: 0, insert: [`${(lines[pkg.line - 1] ?? "").match(/^\s*/)?.[0] ?? ""}public import ${quote(pkg.name)}::*;`] });
  }
  return applyEdits(content, edits);
}

/** 把元素從套件移回上一層。 */
export function moveOutOfPackage(content: string, el: Element, parent: Element, pkg?: Element): string {
  const lines = content.split("\n");
  const { first, last } = wholeLines(lines, el);
  const out = applyEdits(content, [
    { at: first, remove: last - first + 1, insert: [] },
    insertEdit(lines, parent, (indent) => reindent(lines.slice(first, last + 1), indent)),
  ]);
  // 之前以「套件::名稱」引用它的地方改回只寫名稱
  return pkg ? out.split(`${quote(pkg.name)}::${quote(el.name)}`).join(quote(el.name)) : out;
}

/** 刪除空套件，連同上層為它加的 public import。 */
export function deletePackageText(content: string, pkg: Element, parent: Element | undefined): string {
  const lines = content.split("\n");
  const { first, last } = wholeLines(lines, pkg);
  const edits: LineEdit[] = [{ at: first, remove: last - first + 1, insert: [] }];
  if (parent?.line && parent.endLine) {
    for (let i = parent.line - 1; i < parent.endLine; i++) if (importLine(pkg.name).test(lines[i] ?? "") && (i < first || i > last)) edits.push({ at: i, remove: 1, insert: [] });
  }
  return applyEdits(content, edits);
}

const commentBody = (s: string) => s.replace(/\*\//g, "* /").replace(/\r?\n/g, " ").trim().slice(0, 500) || "註解";

/** 註解（SysML comment）。about 為被註解元素的名稱（與註解寫在同一個命名空間內，不需完整名稱）。 */
export function commentText(name: string, about: string | null, body: string, indent: string): string {
  return `${indent}comment ${quote(name)}${about ? ` about ${quote(about)}` : ""} /* ${commentBody(body)} */\n`;
}

/** 改註解的內容：只換掉 comment 那一段裡的本文。 */
export function setCommentText(content: string, el: Element, body: string): string {
  if (!el.loc) throw new UserError("找不到註解在檔案中的位置。");
  const lines = content.split("\n");
  const first = lines[el.loc.line - 1] ?? "", last = lines[el.loc.endLine - 1] ?? "";
  const a = charIndex(first, el.loc.col), b = charIndex(last, el.loc.endCol);
  const src = el.loc.line === el.loc.endLine ? first.slice(a, b) : [first.slice(a), ...lines.slice(el.loc.line, el.loc.endLine - 1), last.slice(0, b)].join("\n");
  if (!/\/\*[\s\S]*\*\//.test(src)) throw new UserError("這則註解的寫法無法自動修改，請到模型頁的「原始碼」修改。");
  return replaceLoc(content, el.loc, src.replace(/\/\*[\s\S]*\*\//, () => `/* ${commentBody(body)} */`).replace(/\n$/, ""));
}

// ───────── 閉環：建立後可改（類別、上層、自訂屬性、驗證事件、零件型別） ─────────

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 宣告行上名稱之後的位置（找不到名稱就從行首）。 */
function afterName(line: string, el: Element): number {
  const i = line.indexOf(quote(el.name));
  return i < 0 ? 0 : i + quote(el.name).length;
}

/**
 * 改類別：把宣告行上的型別（: 舊類別 或 :> 舊類別）換成另一個類別。
 * 只換名稱之後第一個符合的型別，其餘內容（編號、名稱、主體、關係）不動。
 */
export function setCategoryText(content: string, el: Element, fromId: string, toId: string): string {
  if (!el.line) throw new UserError("找不到元素在檔案中的位置。");
  const lines = content.split("\n");
  const line = lines[el.line - 1] ?? "";
  const start = afterName(line, el);
  const re = new RegExp(`(:>?\\s*)(?:JRI::)?${escRe(fromId)}(?![A-Za-z0-9_'])`);
  const rest = line.slice(start);
  if (!re.test(rest)) throw new UserError("這個元素的類別寫法無法自動修改，請到模型頁的「原始碼」修改。");
  lines[el.line - 1] = line.slice(0, start) + rest.replace(re, (_m, p: string) => `${p}${toId}`);
  return lines.join("\n");
}

/** 把元素整段搬進另一個元素（或套件）的主體。元素的宣告必須獨占整行。 */
export function moveBlockText(content: string, el: Element, target: Element): string {
  const lines = content.split("\n");
  const { first, last } = wholeLines(lines, el);
  if (target.loc && el.loc && within(target.loc, el.loc)) throw new UserError("不能把元素放進它自己底下。");
  return applyEdits(content, [
    { at: first, remove: last - first + 1, insert: [] },
    insertEdit(lines, target, (indent) => reindent(lines.slice(first, last + 1), indent)),
  ]);
}

/** 零件（part x : 型別）換型別：只改宣告行上冒號後的型別。 */
export function setUsageTypeText(content: string, usage: Element, typeQualified: string): string {
  if (!usage.line) throw new UserError("找不到零件在檔案中的位置。");
  const lines = content.split("\n");
  const line = lines[usage.line - 1] ?? "";
  const start = afterName(line, usage);
  const m = /^(\s*:\s*)([^;{\[=]+?)(\s*(?:[;{\[=]|$))/.exec(line.slice(start));
  if (!m) throw new UserError("這個零件的寫法無法自動換型別，請到模型頁的「原始碼」修改。");
  lines[usage.line - 1] = line.slice(0, start) + m[1] + qname(typeQualified) + line.slice(start + m[1].length + m[2].length);
  return lines.join("\n");
}

export interface CustomAttr { name: string; value: string; unit?: string }

/** 自訂屬性的值：數字（可帶單位）、true/false，其餘當文字。 */
export function attrLiteral(value: string, unit: string | undefined): string {
  const v = value.trim(), u = (unit ?? "").trim();
  if (!v) throw new UserError("請填屬性的值。");
  if (/[\r\n]/.test(v)) throw new UserError("值不能換行。");
  const num = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v);
  if (u) {
    if (!num) throw new UserError("有單位時值必須是數字。");
    if (!/^[A-Za-z°µΩ][A-Za-z0-9_°µΩ*/^ ().-]{0,23}$/.test(u)) throw new UserError("單位只能用英文字母、數字與 * / ^ ( )，例如 kg、m/s、N*s。");
    return `${v} [${u}]`;
  }
  if (num || v === "true" || v === "false") return v;
  return str(v);
}

/** 屬性在原始碼裡的寫法：重定義（:>> x = …）或自己宣告（attribute x = …）。 */
export function attrForm(content: string, loc: Loc): "redefine" | "declare" {
  const line = content.split("\n")[loc.line - 1] ?? "";
  const text = line.slice(charIndex(line, loc.col)).trimStart();
  return /^(:>>|redefines\b)/.test(text) ? "redefine" : "declare";
}

/**
 * 新增、修改或刪除自訂屬性。oldName 有值表示修改既有的屬性；remove 表示刪除。
 * 重定義的屬性（:>> x）名稱來自上層定義，不能改名，只能改值或刪除。
 */
export function setCustomAttrText(content: string, el: Element, input: { oldName?: string; name?: string; value?: string; unit?: string; remove?: boolean }): string {
  const oldName = input.oldName?.trim() ?? "";
  const loc = oldName ? el.attrLoc[oldName] : undefined;
  if (oldName && !loc) throw new UserError(`找不到屬性「${oldName}」。`);
  if (input.remove) {
    if (!loc) throw new UserError("請指定要刪除的屬性。");
    return replaceLoc(content, loc, "");
  }
  const name = (input.name ?? oldName).trim();
  if (!name) throw new UserError("請填屬性名稱。");
  if (/[\r\n]/.test(name) || name.length > 40) throw new UserError("屬性名稱不能換行，最長 40 個字。");
  const literal = attrLiteral(input.value ?? "", input.unit);
  if (loc) {
    const form = attrForm(content, loc);
    if (form === "redefine" && name !== oldName) throw new UserError(`「${oldName}」是沿用上層定義的屬性，不能改名；要換名稱請刪掉後新增。`);
    if (name !== oldName && el.attrs[name] !== undefined) throw new UserError(`已經有叫「${name}」的屬性。`);
    return replaceLoc(content, loc, form === "redefine" ? `:>> ${quote(name)} = ${literal};` : `attribute ${quote(name)} = ${literal};`);
  }
  if (el.attrs[name] !== undefined) throw new UserError(`已經有叫「${name}」的屬性。`);
  return insertInside(content, el, (indent) => `${indent}attribute ${quote(name)} = ${literal};\n`);
}

/** 驗證方法：改、加或移除 @VerificationMethod。 */
export function setMethodText(content: string, el: Element, method: string): string {
  const kind = method ? methodKind(method) : "";
  if (method && !kind) throw new UserError("驗證方法不合法。");
  const text = kind ? `@VerificationMethod { kind = VerificationMethodKind::${kind}; }` : "";
  const loc = el.metaLoc.VerificationMethod;
  if (loc) return replaceLoc(content, loc, text);
  if (!text) return content;
  return insertInside(content, el, (indent) => `${indent}${text}\n`);
}

/**
 * 要驗證的需求：重寫驗證事件主體裡的 objective { verify …; }。
 * objective 裡只能有 verify（沒有其他內容）才自動改，否則請使用者到原始碼修改。
 */
export function setVerifiesText(content: string, el: Element, requirements: string[]): string {
  if (!el.line || !el.endLine) throw new UserError("找不到驗證事件在檔案中的位置。");
  const lines = content.split("\n");
  const a = el.line - 1, b = el.endLine - 1;
  const seg = lines.slice(a, b + 1).join("\n");
  const re = /objective\b([^{};]*)\{([^{}]*)\}/g;
  const found = [...seg.matchAll(re)];
  if (found.length > 1) throw new UserError("這個驗證事件有多個 objective，請到模型頁的「原始碼」修改。");
  const body = requirements.map((q) => `verify ${qname(q)};`).join(" ");
  if (found.length === 0) {
    if (!body) return content;
    return insertInside(content, el, (indent) => `${indent}objective { ${body} }\n`);
  }
  const m = found[0];
  if (!/^(\s*verify\s+[^;{}]+;\s*)*$/.test(m[2])) throw new UserError("這個驗證事件的 objective 裡還有 verify 以外的內容，請到模型頁的「原始碼」修改。");
  let next: string;
  if (body) next = seg.slice(0, m.index) + `objective${m[1]}{ ${body} }` + seg.slice((m.index ?? 0) + m[0].length);
  else {
    // 整行只有 objective 就連同那一行移除
    const lineStart = seg.lastIndexOf("\n", (m.index ?? 0) - 1) + 1;
    const lineEnd = seg.indexOf("\n", (m.index ?? 0) + m[0].length);
    const end = lineEnd < 0 ? seg.length : lineEnd;
    const alone = seg.slice(lineStart, m.index).trim() === "" && seg.slice((m.index ?? 0) + m[0].length, end).trim() === "";
    next = alone ? seg.slice(0, Math.max(0, lineStart - 1)) + seg.slice(end) : seg.slice(0, m.index) + seg.slice((m.index ?? 0) + m[0].length);
  }
  lines.splice(a, b - a + 1, ...next.split("\n"));
  return lines.join("\n");
}
