// 性能量度（MOP）舊格式轉換（Mars 2026-12-10）：先預覽、逐條新舊對照，人確認後一次套用（一次提交，可以復原）。不會自動或靜默轉換。
// 舊格式有兩種：
// 1. MOP 寫成需求（requirement <'MOP-001'> '觸水下降率應小於 12 m/s' : MOP），通常還「衍生自」某條需求。
//    → 掛到所屬結構的 #mop 屬性，名稱去掉「應」與門檻；原本衍生自的需求改成「細化」這個 MOP，MOP 再往上「追溯」到那條需求所屬的 MOE。
// 2. #tpm 標在不是 MOP 的屬性上 → 補上 #mop，往上連到哪個 MOE 由人指定。
// 判斷不出來的（所屬結構、往上連到哪裡、說明裡的目前值是哪個節點）列為「待指定」，不猜。
import type { Analysis } from "./engine.ts";
import type { Element, Relation } from "./extract.ts";
import { canInsertInside, deleteElementText, insertInside, insertInto, quote, readCondition, relationSnippet, removeLocs, setVerifiesText } from "./edits.ts";
import { ROOT_PACKAGE } from "./engine.ts";
import { TPM_FIELDS, attrRef, isLegacyMop, isLegacyTpm, isMoe, isMop, isReq, termFor } from "../web/src/mop.ts";

const STRUCT = new Set(["System", "Subsystem", "Component"]);
const LOOSE = ["derive", "refine", "trace"];
const GATE_WORD: Record<string, string> = { "提案": "proposal", "計畫提案": "proposal", proposal: "proposal", mdr: "mdr", pdr: "pdr", cdr: "cdr", trr: "trr", frr: "frr" };
const GATE_FIELD = new Map(TPM_FIELDS.map(([g, f]) => [g, f]));

export interface Ref { id: string; label: string; qn: string }
export interface ConvValue { gate: string | null; value: string; text: string }
export interface ConvItem {
  /** 舊元素的完整名稱（重新解析後還找得到） */
  key: string;
  kind: "legacyMop" | "legacyTpm";
  id: string;
  old: { label: string; doc: string; cond: string; relations: string[]; file: string };
  newName: string;
  /** 所屬結構；null＝待指定 */
  owner: Ref | null;
  ownerWhy: string;
  ownerCandidates: Ref[];
  /** 所屬結構上已經有這個名稱的屬性時，直接把它標成 MOP，不另外新增 */
  reuse: boolean;
  type: string;
  /** 往上連到的 MOE 或 MOP；空的＝待指定 */
  up: Ref[];
  upWhy: string;
  /** 會細化這個 MOP 的需求（量它的需求） */
  reqs: Ref[];
  /** 驗證事件原本驗證這個 MOP，改成驗證量它的需求 */
  verifyMoves: { event: Ref; to: Ref[] }[];
  /** 其他關係（追溯、設計依據、修正）照樣改指到新的 MOP */
  keep: { kind: string; other: Ref; out: boolean }[];
  /** 會拿掉的關係（MOP 不是需求了，例如滿足） */
  drops: string[];
  /** 說明裡的目前值；gate＝null 是判斷不出節點，要人指定 */
  values: ConvValue[];
  tpm: boolean;
  /** 方案比較的分數屬性要跟著改名（score_MOP_001 → score_新名稱） */
  scores: { variant: Ref; from: string; to: string }[];
  notes: string[];
  /** 舊 MOP 自己的門檻沒有任何需求量它時，轉換順便建一條需求（Mars 2026-12-10）：名稱與說明沿用舊的需求句，條件改成引用新的 MOP，原本的滿足者照樣滿足它 */
  newReq: { shortName: string; name: string; category: string; doc: string; param: string; expr: string; satisfiers: Ref[] } | null;
  /** ready＝可以直接套用；pending＝有待指定的項目（所屬結構沒定就不會轉這一條） */
  status: "ready" | "pending";
  pending: string[];
}

export interface Override { skip?: boolean; owner?: string; up?: string[]; name?: string; gates?: Record<string, string> }

const REQ_OF: Record<string, [string, string]> = { System: ["SystemRequirement", "REQ-SYS"], Subsystem: ["SubsystemRequirement", "REQ-SUB"], Component: ["ComponentRequirement", "REQ-CMP"] };
const labelOf = (e: Element | undefined) => (e ? (e.shortName ? `${e.shortName} ${e.name}` : e.name) : "");
const ref = (e: Element): Ref => ({ id: e.id, label: labelOf(e), qn: e.qualifiedName });

/** 需求句的名稱去掉「應」與門檻，留下量測對象：「觸水下降率應小於 12 m/s」→「觸水下降率」 */
export function measureName(name: string): string {
  let s = name.trim();
  const cut = s.search(/\s*(應|須|必須|不得|不應|不可|需要|要求)/);
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(/\s*(小於等於|大於等於|小於|大於|不超過|不低於|不少於|不大於|不小於|至少|至多|最多|最少|低於|高於|<=|>=|≤|≥|<|>|=)\s*.*$/, "");
  s = s.replace(/\s*[±+]?-?\d+(\.\d+)?\s*([A-Za-z/%·²³°^*]+)?\s*(以下|以上|以內)?\s*$/, "");
  s = s.replace(/[，,。；;：:、\s]+$/, "").trim();
  return s || name.trim();
}

const UNIT_TYPE: [RegExp, string][] = [
  [/^(m\/s\^?2|m\/s²|'m\/s²'|m\*s\^-2)$/i, "AccelerationValue"], [/^(m\/s|km\/h)$/i, "SpeedValue"], [/^(N\*s|N·s|N⋅s|Ns)$/i, "ImpulseValue"],
  [/^(k?m|mm|cm)$/, "LengthValue"], [/^(k?g)$/, "MassValue"], [/^(s|ms|min|h)$/, "DurationValue"], [/^(k?N)$/, "ForceValue"],
  [/^(k?Pa|MPa|bar)$/, "PressureValue"], [/^(k?W)$/, "PowerValue"], [/^(k?J)$/, "EnergyValue"], [/^(K)$/, "ThermodynamicTemperatureValue"],
];
export function typeForUnit(unit: string): string {
  const u = unit.replace(/^'|'$/g, "").trim();
  return UNIT_TYPE.find(([re]) => re.test(u))?.[1] ?? "Real";
}

/** 說明裡的目前值：「MDR：13」「PDR 目前值 11.5」→ 有節點；「目前值：12.3」→ 判斷不出節點 */
export function docValues(doc: string): ConvValue[] {
  const out: ConvValue[] = [];
  const seen = new Set<number>();
  const withGate = /(計畫提案|提案|MDR|PDR|CDR|TRR|FRR)\s*(?:時|階段|節點)?\s*(?:的)?\s*(?:目前值|現值|估計值|實測值|值)?\s*[:：=為是]?\s*(-?\d+(?:\.\d+)?)/gi;
  for (const m of doc.matchAll(withGate)) { out.push({ gate: GATE_WORD[m[1].toLowerCase()] ?? GATE_WORD[m[1]] ?? null, value: m[2], text: m[0].trim() }); seen.add(m.index ?? -1); }
  const bare = /(目前值|現值|目前估計|估計值|目前)\s*[:：=為是約]?\s*(-?\d+(?:\.\d+)?)/g;
  for (const m of doc.matchAll(bare)) {
    if (out.some((v) => v.text.includes(m[0].trim()))) continue;
    out.push({ gate: null, value: m[2], text: m[0].trim() });
  }
  return out;
}

/** 同一個節點只能有一個值：重複的那個改回待指定，不覆蓋 */
function sameGate(vals: ConvValue[]): ConvValue[] {
  const used = new Set<string>();
  return vals.map((v) => { if (!v.gate) return v; if (used.has(v.gate)) return { ...v, gate: null }; used.add(v.gate); return v; });
}

/** 由需求往上（衍生、細化、追溯）找到的 MOE */
function moesAbove(a: Analysis, start: Element, byId: Map<string, Element>): Element[] {
  const out: Element[] = [], seen = new Set([start.id]), queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const r of a.relations) {
      if (r.from !== cur.id || !LOOSE.includes(r.kind)) continue;
      const t = byId.get(r.to);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      if (isMoe(t)) out.push(t);
      else if (t.category === "Objective") {
        // 往上碰到目的：細化這個目的的 MOE 就是它的成功判準（MOE 細化目的）
        for (const x of a.relations) { const m = byId.get(x.from); if (x.to === t.id && LOOSE.includes(x.kind) && isMoe(m) && !seen.has(m!.id)) { seen.add(m!.id); out.push(m!); } }
      } else if (t.kind === "RequirementUsage") queue.push(t);
    }
  }
  return out;
}

/** 找所屬結構：自己的條件對象 → 滿足者 → 相連需求的條件對象或滿足者 → 名稱裡提到的結構。同一層級有好幾個就列為待指定 */
function ownerOf(a: Analysis, el: Element, texts: Map<string, string>, byId: Map<string, Element>, linked: Element[]): { owner: Element | null; why: string; cands: Element[] } {
  const defs = a.elements.filter((e) => e.kind === "PartDefinition" && STRUCT.has(e.category ?? "") && !e.shared);
  const defOf = (e: Element | undefined): Element | undefined => !e ? undefined : e.kind === "PartDefinition" ? e : e.typeIds.map((t) => byId.get(t)).find((d) => d?.kind === "PartDefinition");
  const bySubject = (r: Element): Element | undefined => {
    const c = readCondition(texts.get(r.file) ?? "", r);
    const t = (c?.subjectType ?? "").split("::").pop()?.replace(/^'(.*)'$/, "$1");
    return t ? defs.find((d) => d.name === t) : undefined;
  };
  const satisfiers = (r: Element) => a.relations.filter((x) => x.kind === "satisfy" && x.to === r.id).map((x) => defOf(byId.get(x.from))).filter((d): d is Element => !!d && STRUCT.has(d.category ?? ""));
  const tiers: [string, Element[]][] = [
    ["自己的數值條件對象", [bySubject(el)].filter((d): d is Element => !!d)],
    ["滿足它的結構", satisfiers(el)],
    ["相連需求的條件對象或滿足者", linked.flatMap((r) => [bySubject(r), ...satisfiers(r)]).filter((d): d is Element => !!d)],
    ["名稱裡提到的結構", (() => { const hit = defs.filter((d) => `${el.name}${el.doc}`.includes(d.name)); const best = Math.max(0, ...hit.map((d) => d.name.length)); return hit.filter((d) => d.name.length === best); })()],
  ];
  for (const [why, list] of tiers) {
    const uniq = [...new Map(list.map((d) => [d.id, d])).values()];
    if (uniq.length === 1) return { owner: uniq[0], why, cands: [] };
    if (uniq.length > 1) return { owner: null, why: `${why}有 ${uniq.length} 個，請指定`, cands: uniq };
  }
  return { owner: null, why: "看不出掛在哪個結構，請指定", cands: defs };
}

/** 預覽：列出每個要轉換的項目與新舊對照。overrides：人在畫面上指定的所屬結構、往上連到哪裡、目前值的節點 */
export function planConversion(a: Analysis, texts: Map<string, string>, overrides: Record<string, Override> = {}): ConvItem[] {
  const byId = new Map(a.elements.map((e) => [e.id, e]));
  const own = (e: Element) => !e.shared && texts.has(e.file);
  const items: ConvItem[] = [];
  // 新建需求的編號：各前綴接在現有最大號後面，同一次轉換裡不重複
  const taken = new Set(a.elements.map((e) => e.shortName).filter((x): x is string => !!x));
  const nextSn = (prefix: string) => { let n = 1; while (taken.has(`${prefix}-${String(n).padStart(3, "0")}`)) n++; const sn = `${prefix}-${String(n).padStart(3, "0")}`; taken.add(sn); return sn; };
  const relText = (r: Relation, el: Element) => `${r.from === el.id ? "→" : "←"} ${r.kind} ${labelOf(byId.get(r.from === el.id ? r.to : r.from))}`;

  for (const el of a.elements.filter((e) => isLegacyMop(e) && own(e))) {
    const ov = overrides[el.qualifiedName] ?? {};
    const rels = a.relations.filter((r) => r.from === el.id || r.to === el.id);
    const other = (r: Relation) => byId.get(r.from === el.id ? r.to : r.from);
    // 原本「MOP 衍生自需求」或「需求衍生自 MOP」：那條需求改成細化這個 MOP
    const reqs = [...new Map(rels.filter((r) => LOOSE.includes(r.kind) && isReq(other(r))).map((r) => [other(r)!.id, other(r)!])).values()];
    const cond = readCondition(texts.get(el.file) ?? "", el);
    const own0 = ownerOf(a, el, texts, byId, reqs);
    const owner = ov.owner ? byId.get(ov.owner) ?? null : own0.owner;
    // 條件裡量的是所屬結構上已經有的屬性（例如 s.apogee）：直接把那個屬性標成 MOP
    const attrInCond = /^\w+\.([A-Za-z_][A-Za-z0-9_]*|'(?:[^'\\]|\\.)*')/.exec(cond?.expr ?? "")?.[1]?.replace(/^'(.*)'$/, "$1");
    const existing = owner ? a.elements.find((x) => x.owner === owner.id && x.kind === "AttributeUsage" && (x.name === (ov.name ?? "") || (!ov.name && (x.name === attrInCond || x.name === measureName(el.name))))) : undefined;
    const newName = (ov.name ?? "").trim() || existing?.name || measureName(el.name);
    const term = attrInCond ? termFor(el.cond, attrInCond) : null;
    // 往上：原本直接連到的 MOE 或 MOP；沒有的話，找原本相連需求所屬的 MOE 鏈
    const direct = rels.filter((r) => r.from === el.id && LOOSE.includes(r.kind)).map(other).filter((t): t is Element => !!t && (isMoe(t) || isMop(t) || isLegacyMop(t)));
    const viaReq = [...new Map(reqs.flatMap((r) => moesAbove(a, r, byId)).map((m) => [m.id, m])).values()];
    const upEls = ov.up ? ov.up.map((i) => byId.get(i)).filter((x): x is Element => !!x) : direct.length ? direct : viaReq;
    const upWhy = ov.up ? "人指定" : direct.length ? "原本直接連到" : viaReq.length ? "原本相連需求所屬的 MOE 鏈" : "找不到 MOE 鏈，請指定";
    const events = rels.filter((r) => r.kind === "verify" && r.to === el.id).map((r) => byId.get(r.from)).filter((x): x is Element => !!x);
    // 舊 MOP 自己有門檻、但沒有需求量它：建一條需求接住這個門檻，原本的滿足者改成滿足這條需求
    const kind = owner?.kind === "PartDefinition" ? REQ_OF[owner.category ?? ""] : undefined;
    const satisfiers = rels.filter((r) => r.kind === "satisfy" && r.to === el.id).map((r) => byId.get(r.from)).filter((x): x is Element => !!x);
    const newReq = cond?.expr && !reqs.length && kind ? {
      shortName: nextSn(kind[1]), name: el.name, category: kind[0], doc: el.doc, param: cond.param || "s",
      // 條件裡的屬性改成新的 MOP 名稱（沿用既有屬性時名稱不變）
      expr: ((tok) => (tok ? cond.expr.split(`.${tok}`).join(`.${attrRef(newName)}`) : cond.expr))(/^\w+\.([A-Za-z_][A-Za-z0-9_]*|'(?:[^'\\]|\\.)*')/.exec(cond.expr)?.[1]),
      satisfiers: satisfiers.map(ref),
    } : null;
    const keep = rels.filter((r) => ["trace", "basis", "fix"].includes(r.kind) && !reqs.includes(other(r)!) && !(r.from === el.id && upEls.includes(other(r)!)) && other(r))
      .map((r) => ({ kind: r.kind, other: ref(other(r)!), out: r.from === el.id }));
    const used = new Set([...reqs.map((r) => r.id), ...upEls.map((u) => u.id), ...events.map((e) => e.id), ...keep.map((k) => k.other.id), ...(newReq ? satisfiers.map((x) => x.id) : [])]);
    const drops = rels.filter((r) => !used.has(other(r)?.id ?? "")).map((r) => relText(r, el));
    const values = sameGate(docValues(el.doc).map((v, i) => ({ ...v, gate: ov.gates?.[String(i)] ?? v.gate })));
    const sn = el.shortName?.replace(/\W/g, "_");
    const scores = sn ? a.elements.filter((v) => v.kind === "PartUsage" && byId.get(v.owner ?? "")?.category === "DesignAlternative")
      .flatMap((v) => (["score_", "adjusted_"] as const).filter((p) => v.attrLoc[`${p}${sn}`]).map((p) => ({ variant: ref(v), from: `${p}${sn}`, to: `${p}${newName}` }))) : [];
    const pending = [
      ...(owner ? [] : ["所屬結構"]),
      ...(upEls.length ? [] : ["往上連到哪個 MOE"]),
      ...values.filter((v) => !v.gate).map((v) => `說明裡「${v.text}」是哪個節點的值`),
    ];
    const notes = [
      ...(el.shortName ? [`原編號 ${el.shortName} 寫進說明（MOP 屬性不加短名稱，解析器才取得到值）`] : []),
      ...(newReq ? [`原本的門檻「${cond!.expr}」沒有需求量它：會新增需求 ${newReq.shortName}「${newReq.name}」接住這個門檻並細化這個 MOP${newReq.satisfiers.length ? `，原本的滿足者改成滿足它` : ""}`] : []),
      ...(cond?.expr && !reqs.length && !newReq ? [`原本的門檻「${cond.expr}」沒有需求量它；所屬結構指定後會新增一條需求接住它`] : []),
      ...(cond?.expr && reqs.length ? [`原本的門檻「${cond.expr}」留在說明裡；判定改由量它的需求負責`] : []),
      ...(existing ? [`所屬結構上已經有屬性「${existing.name}」，直接把它標成 MOP`] : []),
    ];
    items.push({
      key: el.qualifiedName, kind: "legacyMop", id: el.id,
      old: { label: labelOf(el), doc: el.doc, cond: cond?.expr ?? "", relations: rels.map((r) => relText(r, el)), file: el.file },
      newName, owner: owner ? ref(owner) : null, ownerWhy: ov.owner ? "人指定" : own0.why, ownerCandidates: (own0.cands.length ? own0.cands : a.elements.filter((e) => e.kind === "PartDefinition" && STRUCT.has(e.category ?? "") && !e.shared)).map(ref),
      reuse: !!existing, type: existing ? existing.types[0] ?? "" : typeForUnit(term?.unit ?? /\[([^\]]+)\]\s*$/.exec(cond?.expr ?? "")?.[1] ?? /-?\d+(?:\.\d+)?\s*([A-Za-z][A-Za-z/·*^²]*)/.exec(el.name)?.[1] ?? ""),
      up: upEls.map(ref), upWhy, reqs: reqs.map(ref), verifyMoves: events.map((ev) => ({ event: ref(ev), to: reqs.map(ref) })), keep, drops,
      values, tpm: el.tags.includes("TPM") || values.some((v) => v.gate), scores, notes, newReq,
      status: pending.length ? "pending" : "ready", pending,
    });
  }

  for (const el of a.elements.filter((e) => isLegacyTpm(e) && own(e))) {
    const ov = overrides[el.qualifiedName] ?? {};
    const owner = byId.get(el.owner ?? "");
    const upEls = (ov.up ?? []).map((i) => byId.get(i)).filter((x): x is Element => !!x);
    const values = sameGate(docValues(el.doc).map((v, i) => ({ ...v, gate: ov.gates?.[String(i)] ?? v.gate })));
    const pending = [...(upEls.length ? [] : ["往上連到哪個 MOE"]), ...values.filter((v) => !v.gate).map((v) => `說明裡「${v.text}」是哪個節點的值`)];
    items.push({
      key: el.qualifiedName, kind: "legacyTpm", id: el.id,
      old: { label: `${owner ? `${owner.name}．` : ""}${el.name}`, doc: el.doc, cond: el.attrs.target ? `門檻（舊寫法）${el.attrs.target}` : "", relations: a.relations.filter((r) => r.from === el.id || r.to === el.id).map((r) => relText(r, el)), file: el.file },
      newName: el.name, owner: owner ? ref(owner) : null, ownerWhy: "原本所在的結構", ownerCandidates: [], reuse: true, type: el.types[0] ?? "", up: upEls.map(ref), upWhy: ov.up ? "人指定" : "請指定",
      reqs: [], verifyMoves: [], keep: [], drops: [], values, tpm: true, scores: [], newReq: null,
      notes: ["補上 #mop，各節點的值照舊", ...(el.attrs.target ? ["門檻還是舊寫法 target；之後請寫成需求並細化這個 MOP"] : [])],
      status: pending.length ? "pending" : "ready", pending,
    });
  }
  for (const it of items) if (overrides[it.key]?.skip) { it.status = "pending"; it.pending = ["這一條先不轉"]; }
  return items;
}

/** 屬性宣告那一行插入前綴標記（例如在 #tpm 前面加 #mop） */
function addPrefix(content: string, el: Element, tag: string): string {
  if (!el.loc) throw new Error(`找不到「${el.name}」的位置。`);
  const lines = content.split("\n");
  const i = el.loc.line - 1, line = lines[i] ?? "";
  const at = line.search(/(#\w+\s+)*attribute\b/);
  const word = line.search(/\battribute\b/);
  if (word < 0) throw new Error(`「${el.name}」的宣告不在同一行，請到原始碼修改。`);
  lines[i] = line.slice(0, at >= 0 ? at : word) + `${tag} ` + line.slice(at >= 0 ? at : word);
  return lines.join("\n");
}

type Analyze = (texts: Map<string, string>) => Promise<Analysis>;

/**
 * 套用：照預覽的計畫逐步改文字，每一步重新解析，任何一步有錯就整個不套用。回傳改過的檔案（還沒寫入）與每一條的結果。
 * 只轉 status＝ready 的項目，以及只缺「往上連到」或「目前值節點」的項目（MOP 會建立，缺的連結由框架檢查提醒）；所屬結構沒定的不轉。
 */
export async function applyConversion(texts0: Map<string, string>, analyze: Analyze, overrides: Record<string, Override> = {}, only?: string[]): Promise<{ texts: Map<string, string>; done: string[]; skipped: { key: string; why: string }[] }> {
  const texts = new Map(texts0);
  const changed = new Set<string>();
  const put = (file: string, content: string) => { if (content !== texts.get(file)) { texts.set(file, content); changed.add(file); } };
  let a = await analyze(texts);
  if (!a.ok) throw new Error("模型目前有錯誤，請先修正。");
  const plan = planConversion(a, texts, overrides).filter((it) => !only || only.includes(it.key));
  const done: string[] = [], skipped: { key: string; why: string }[] = [];
  const reparse = async () => { a = await analyze(texts); if (!a.ok) throw new Error(`轉換後模型會有錯誤：${a.diagnostics.find((d) => d.severity === "error")?.message ?? ""}`); };
  const find = (qn: string, kind?: string) => a.elements.find((e) => e.qualifiedName === qn && (!kind || e.kind === kind));
  const root = () => a.elements.find((e) => e.kind === "Package" && e.qualifiedName === ROOT_PACKAGE)?.file ?? "model.sysml";

  // 往上連到另一個舊 MOP 的，要等它先轉換（新名稱才存在）
  const order = [...plan].sort((x, y) => Number(x.up.some((u) => u.qn === y.key)) - Number(y.up.some((u) => u.qn === x.key)));
  const target = new Map(plan.filter((p) => p.owner && !overrides[p.key]?.skip).map((p) => [p.key, p.kind === "legacyMop" ? `${p.owner!.qn}::${p.newName}` : p.key]));
  for (const it of order) {
    if (overrides[it.key]?.skip) { skipped.push({ key: it.key, why: "這一條先不轉" }); continue; }
    if (!it.owner) { skipped.push({ key: it.key, why: "所屬結構待指定" }); continue; }
    const ownerQn = it.owner.qn;
    const vals = it.values.filter((v) => v.gate && GATE_FIELD.has(v.gate));
    const trend = vals.length ? `@TpmTrend { ${vals.map((v) => `${GATE_FIELD.get(v.gate!)} = ${v.value.includes(".") ? v.value : `${v.value}.0`};`).join(" ")} }` : "";
    const mopQn = target.get(it.key)!;

    if (it.kind === "legacyMop") {
      let el = find(it.key, "RequirementUsage");
      if (!el) { skipped.push({ key: it.key, why: "找不到舊的 MOP" }); continue; }
      // 1. 驗證事件改成驗證量它的需求
      // （會新增需求的，等需求建好再改，見 4b）
      for (const mv of it.newReq ? [] : it.verifyMoves) {
        const ev = find(mv.event.qn);
        if (!ev) continue;
        const cur = a.relations.filter((r) => r.kind === "verify" && r.from === ev.id).map((r) => a.elements.find((e) => e.id === r.to)?.qualifiedName).filter((x): x is string => !!x && x !== it.key);
        put(ev.file, setVerifiesText(texts.get(ev.file)!, ev, [...new Set([...cur, ...mv.to.map((r) => r.qn)])]));
        await reparse();
      }
      // 2. 方案比較的分數屬性改名
      for (const sc of it.scores) {
        const v = find(sc.variant.qn), loc = v?.attrLoc[sc.from];
        if (!v || !loc) continue;
        put(v.file, texts.get(v.file)!.split("\n").map((l, i) => (i === loc.line - 1 ? l.replace(new RegExp(`\\b${sc.from}\\b`), attrRef(sc.to)) : l)).join("\n"));
        await reparse();
      }
      // 3. 拿掉所有連到舊 MOP 的關係（各檔案），再刪掉舊 MOP 本身
      el = find(it.key, "RequirementUsage")!;
      const byFile = new Map<string, Relation[]>();
      for (const r of a.relations.filter((r) => (r.from === el!.id || r.to === el!.id) && r.loc)) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
      for (const [file, rs] of byFile) put(file, removeLocs(texts.get(file)!, rs.map((r) => ((r.to === el!.id ? r.outer : null) ?? r.loc)!)));
      await reparse();
      el = find(it.key, "RequirementUsage")!;
      put(el.file, deleteElementText(texts.get(el.file)!, el, a.elements, a.relations.filter((r) => r.file === el!.file)));
      await reparse();
      // 4. 建立（或標記）所屬結構上的 MOP 屬性
      const owner = find(ownerQn, "PartDefinition");
      if (!owner) throw new Error(`找不到所屬結構「${it.owner.label}」。`);
      const existing = a.elements.find((x) => x.owner === owner.id && x.kind === "AttributeUsage" && x.name === it.newName);
      if (existing) {
        const tags = [...(isMop(existing) ? [] : ["#mop"]), ...(it.tpm && !existing.tags.includes("TPM") ? ["#tpm"] : [])];
        if (tags.length) { put(existing.file, addPrefix(texts.get(existing.file)!, existing, tags.join(" "))); await reparse(); }
        // 原本的需求句、說明與門檻留在註解裡，不會不見
        const x = find(mopQn, "AttributeUsage")!;
        const note = [`原本寫成需求：${it.old.label}。`, it.old.doc, it.old.cond ? `原條件：${it.old.cond}。` : ""].filter(Boolean).join(" ").replace(/\*\//g, "* /");
        if (canInsertInside(texts.get(x.file)!, x)) put(x.file, insertInside(texts.get(x.file)!, x, (ind) => `${ind}comment /* ${note} */\n${trend && !x.metaLoc.TpmTrend ? `${ind}${trend}\n` : ""}`));
        else {
          // 屬性和別的內容寫在同一行、插不進去：註解改放在根套件，內容一樣留著
          if (trend) throw new Error(`「${x.name}」和其他內容寫在同一行，無法寫入各節點的值，請先到原始碼把它換行。`);
          put(root(), insertInto(texts.get(root())!, a.elements.filter((e) => e.file === root()), ROOT_PACKAGE, null, (ind) => `${ind}comment /* ${it.owner!.label}．${x.name}：${note} */\n`));
        }
        await reparse();
      } else {
        const docLine = [`原本寫成需求：${it.old.label}。`, it.old.doc, it.old.cond ? `原條件：${it.old.cond}。` : ""].filter(Boolean).join(" ").replace(/\*\//g, "* /");
        put(owner.file, insertInside(texts.get(owner.file)!, owner, (ind) => `${ind}#mop${it.tpm ? " #tpm" : ""} attribute ${attrRef(it.newName)} : ${it.type} {\n${ind}    doc /* ${docLine} */\n${trend ? `${ind}    ${trend}\n` : ""}${ind}}\n`));
        await reparse();
      }
      // 4b. 舊門檻沒有需求量它：新增一條需求（放在舊 MOP 原本所在的套件），驗證事件改驗證它
      if (it.newReq) {
        const r = it.newReq, pkgQn = it.key.split("::").slice(0, -1).join("::");
        const pkg = a.elements.find((e) => e.kind === "Package" && e.qualifiedName === pkgQn);
        const body = (ind: string) => `${ind}requirement <'${r.shortName}'> ${quote(r.name)} : ${r.category} {\n${r.doc ? `${ind}    doc /* ${r.doc.replace(/\*\//g, "* /")} */\n` : ""}${ind}    subject ${r.param} : ${ownerQn.split("::").map(quote).join("::")};\n${ind}    require constraint { ${r.expr} }\n${ind}}\n`;
        put(pkg ? pkg.file : root(), pkg ? insertInside(texts.get(pkg.file)!, pkg, body) : insertInto(texts.get(root())!, a.elements.filter((e) => e.file === root()), ROOT_PACKAGE, null, body));
        await reparse();
        const reqQn = `${pkgQn}::${r.name}`;
        for (const mv of it.verifyMoves) {
          const ev = find(mv.event.qn);
          if (!ev) continue;
          const cur = a.relations.filter((x) => x.kind === "verify" && x.from === ev.id).map((x) => a.elements.find((e) => e.id === x.to)?.qualifiedName).filter((x): x is string => !!x);
          put(ev.file, setVerifiesText(texts.get(ev.file)!, ev, [...new Set([...cur, reqQn])]));
          await reparse();
        }
      }
    } else {
      const el = find(it.key, "AttributeUsage");
      if (!el) { skipped.push({ key: it.key, why: "找不到這個屬性" }); continue; }
      if (!isMop(el)) { put(el.file, addPrefix(texts.get(el.file)!, el, "#mop")); await reparse(); }
      const x = find(it.key, "AttributeUsage")!;
      if (trend && !x.metaLoc.TpmTrend) { put(x.file, insertInside(texts.get(x.file)!, x, (ind) => `${ind}${trend}\n`)); await reparse(); }
    }
    // 5. 新的關係寫在根套件：需求細化 MOP、MOP 細化 MOE（或上一層 MOP）、其他關係改指到 MOP
    const lines: string[] = [];
    for (const r of it.reqs) lines.push(relationSnippet({ kind: "refine", from: r.qn, to: mopQn }, ""));
    if (it.newReq) {
      const reqQn = `${it.key.split("::").slice(0, -1).join("::")}::${it.newReq.name}`;
      lines.push(relationSnippet({ kind: "refine", from: reqQn, to: mopQn }, ""));
      for (const x of it.newReq.satisfiers) if (find(x.qn)) lines.push(relationSnippet({ kind: "satisfy", from: x.qn, to: reqQn }, ""));
    }
    for (const u of it.up) {
      // 往上連到另一個舊 MOP：連到它轉換後的新 MOP；那一條沒有轉（待指定）時先不連，由框架檢查提醒
      const to = plan.some((p) => p.key === u.qn) ? target.get(u.qn) : u.qn;
      if (to && find(to)) lines.push(relationSnippet({ kind: "trace", from: mopQn, to }, "")); // MOP 往上用追溯（Mars 2026-12-10）
    }
    for (const k of it.keep) if (find(k.other.qn)) lines.push(relationSnippet({ kind: k.kind as "trace", from: k.out ? mopQn : k.other.qn, to: k.out ? k.other.qn : mopQn }, ""));
    if (lines.length) {
      const file = root();
      put(file, insertInto(texts.get(file)!, a.elements.filter((e) => e.file === file), ROOT_PACKAGE, null, (ind) => lines.map((l) => `${ind}${l.trim()}\n`).join("")));
      await reparse();
    }
    done.push(it.key);
  }
  return { texts: new Map([...texts].filter(([f]) => changed.has(f))), done, skipped };
}


/** 預覽用的逐行差異（只列改到的行與前後各一行） */
export function lineDiff(before: string, after: string): { op: " " | "-" | "+"; text: string }[] {
  const a = before.split("\n"), b = after.split("\n");
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let ea = a.length, eb = b.length;
  while (ea > p && eb > p && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(p, ea), B = b.slice(p, eb);
  if (A.length * B.length > 4_000_000) return [...A.map((t) => ({ op: "-" as const, text: t })), ...B.map((t) => ({ op: "+" as const, text: t }))];
  const L = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: { op: " " | "-" | "+"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) { out.push({ op: " ", text: A[i] }); i++; j++; }
    else if (j < B.length && (i >= A.length || L[i][j + 1] >= L[i + 1][j])) out.push({ op: "+", text: B[j++] });
    else out.push({ op: "-", text: A[i++] });
  }
  // 沒改的行只留改動前後各一行
  return out.filter((x, k) => x.op !== " " || out[k - 1]?.op !== " " && out[k - 1] !== undefined || out[k + 1]?.op !== " " && out[k + 1] !== undefined);
}
