// 表格頁的新增（TAB-20、TAB-21）：關係格裡的「＋」（連到現有的元素、新增一個帶著這條關係的元素、✕ 解除）與表格最下面的新增列。
// 能不能連用 web/src/relations.ts（和伺服器、圖上拉線同一份規則），選單只列連得上的對象。
// 寫入一律走既有 API；新增元素加關係用 POST /elements 的 relations，元素與關係同一個提交，連不上就整筆不存。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api.ts";
import type { Category, Element, Meta, View } from "../../api.ts";
import { label, listOf, modelItems } from "../../model.ts";
import { REL_KIND, relationChoices, relationError } from "../../relations.ts";
import "./edit.css";

/** 新增元素時伺服器多回傳的：新元素的 id（有一併連關係時）、上一層沒走完時的卡點警告 */
type Saved = View & { selected?: string; holdWarning?: string };

/** 表格寫入需要的東西：唯讀或模型有錯時不顯示任何新增與解除 */
export interface Writer { view: View; meta: Meta; readOnly?: boolean; onChanged: (v: View) => void; onSelect: (id: string) => void }
export const canWrite = (w: Writer) => !w.readOnly && w.view.analysis.ok;

const METHODS: [string, string][] = [["test", "測試"], ["analyze", "分析"], ["inspect", "檢查"], ["demo", "展示"]];
const isReq = (e: Element) => /RequirementUsage$/.test(e.kind);
const catZh = (meta: Meta, c: string | null) => meta.categories.find((x) => x.id === c)?.zh ?? c ?? "";
const say = (kind: string, a: string, b: string) => (kind === "verify" ? `${a} 驗證 ${b}` : REL_KIND.get(kind)?.say(a, b) ?? `${a} ${kind} ${b}`);
/** 驗證寫在驗證事件的 objective 裡，改的是事件「要驗證的需求」清單 */
const verifiesOf = (v: View, vid: string) => v.analysis.relations.filter((r) => r.kind === "verify" && r.from === vid).map((r) => r.to);
const verifyError = (v: View, ev: Element, req: Element) =>
  ev.category !== "VerificationEvent" && ev.category !== "ValidationEvent" ? "驗證的起點必須是驗證或確認事件。"
    : !/Requirement/.test(req.kind) ? "要驗證的項目必須是需求。"
    : ev.shared ? "這是共用元件庫的內容，不能在專案內修改。"
    : verifiesOf(v, ev.id).includes(req.id) ? "這條關係已經存在。" : null;
const kindError = (v: View, kind: string, from: Element, to: Element) => (kind === "verify" ? verifyError(v, from, to) : relationError(v.analysis, kind, from, to));

/** 寫一筆：成功回傳新的 view，失敗回傳錯誤訊息 */
async function write(path: string, body: Record<string, unknown>): Promise<Saved | string> {
  try { return await api<Saved>(path, "POST", body); } catch (e) { return (e as Error).message; }
}
const linkCall = (v: View, kind: string, from: Element, to: Element) => kind === "verify"
  ? write(`/projects/${v.project.id}/verification`, { id: from.id, verifies: [...verifiesOf(v, from.id), to.id] })
  : write(`/projects/${v.project.id}/relations`, { kind, from: from.id, to: to.id });
const unlinkCall = (v: View, kind: string, from: string, to: string) => kind === "verify"
  ? write(`/projects/${v.project.id}/verification`, { id: from, verifies: verifiesOf(v, from).filter((x) => x !== to) })
  : write(`/projects/${v.project.id}/relations/delete`, { kind, from, to });
/** 新增後找出新元素：有連關係時伺服器回傳 selected；沒有時比對新增前後 */
const bornOf = (v: Saved, before: Set<string>, name: string, cat: string) => v.selected ?? v.analysis.elements.find((e) => !before.has(e.id) && e.name === name.trim() && e.category === cat)?.id;

/** 浮在格子旁邊的小視窗：放在 body 下（表格會左右捲動，放在格子裡會被裁掉），點外面或按 Esc 關閉 */
function Pop({ anchor, title, onClose, children }: { anchor: HTMLElement | null; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current;
      if (!anchor || !box) return;
      const a = anchor.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      const left = Math.max(8, Math.min(a.left, vw - w - 8));
      const top = a.bottom + 4 + h <= vh - 8 ? a.bottom + 4 : a.top - h - 4 >= 8 ? a.top - h - 4 : Math.max(8, vh - h - 8);
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); };
  }, [anchor, onClose]);
  // 事件會沿著 React 的樹冒泡到表格列（點列＝選取），在這裡擋下
  return createPortal(
    <div ref={ref} className="relpop" role="dialog" aria-label={title} style={pos ?? { left: 0, top: 0, visibility: "hidden" }}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onClose(); }}>
      {children}
    </div>, document.body);
}

/** 一條關係的顯示：點名稱在右欄打開；✕ 要按第二次才解除 */
function Item({ w, o, tag, rm, busy, onRemove, children }: { w: Writer; o: Element; tag?: string; rm: boolean; busy: boolean; onRemove: () => void; children?: ReactNode }) {
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
  return (
    <div className="relcell-item" data-rel={o.id}>
      {tag && <span className="faint">{tag}　</span>}
      <button type="button" className="tbtn ref" onClick={(e) => { e.stopPropagation(); w.onSelect(o.id); }}>{label(o)}</button>
      {children}
      {rm && canWrite(w) && (sure
        ? <button type="button" className="relcell-x sure no-print" disabled={busy} onClick={(e) => { e.stopPropagation(); onRemove(); }} title="這條關係會從模型移除，可以在模型頁復原">確定解除</button>
        : <button type="button" className="relcell-x no-print" disabled={busy} onClick={(e) => { e.stopPropagation(); setSure(true); }} aria-label={`解除和 ${label(o)} 的關係`} title="解除這條關係">✕</button>)}
    </div>
  );
}

/** 寫入後留在格子下面的一行字：錯誤或卡點警告 */
function Note({ note }: { note: { ok: boolean; text: string } | null }) {
  if (!note) return null;
  return <p className="caption relcell-note no-print" role="status">{note.ok ? <span className="tag warn">卡點</span> : <span className="tag danger">ERR</span>} {note.text}</p>;
}

/** 新增一個元素的小表單：名稱、內容或說明；驗證事件多一個方法。sentence 說明會連上什麼。 */
function NewForm({ w, cats, sentence, busy, onSubmit, onBack }: {
  w: Writer; cats: Category[]; sentence: (cat: Category, name: string) => string; busy: boolean;
  onSubmit: (cat: Category, f: { name: string; doc: string; method: string }) => void; onBack?: () => void;
}) {
  const [cat, setCat] = useState(cats[0]);
  const [f, setF] = useState({ name: "", doc: "", method: "test" });
  const submit = (e: FormEvent) => { e.preventDefault(); if (f.name.trim()) onSubmit(cat, f); };
  return (
    <form className="relpop-form" onSubmit={submit}>
      {cats.length > 1 && <label className="field"><span className="label">類別</span>
        <select className="input" value={cat.id} onChange={(e) => setCat(cats.find((c) => c.id === e.target.value) ?? cats[0])}>{cats.map((c) => <option key={c.id} value={c.id}>{c.zh}</option>)}</select></label>}
      <label className="field"><span className="label">名稱</span><input className="input" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span className="label">{cat.keyword === "requirement" ? "內容（用「應」字，一條一件事）" : "說明"}</span>
        <textarea className="input" rows={2} value={f.doc} onChange={(e) => setF({ ...f, doc: e.target.value })} /></label>
      {cat.keyword === "verification" && <label className="field"><span className="label">方法</span>
        <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map(([k, z]) => <option key={k} value={k}>{z}</option>)}</select></label>}
      <p className="caption relpop-say">{sentence(cat, f.name.trim() || `新的${cat.zh}`)}。編號自動產生（{cat.prefix}-001 起）。</p>
      <div className="tbtn-row"><button className="tbtn primary" disabled={busy || !f.name.trim()}>{busy ? "寫入中" : "新增"}</button>{onBack && <button type="button" className="tbtn" onClick={onBack}>返回</button>}</div>
    </form>
  );
}

/**
 * 一欄關係的規格（從列的元素看出去）。
 * side：列的元素在關係裡是起點（from）還是終點（to）；show：這欄顯示哪幾種；link：連的時候依序試哪幾種（第一個連得上的）；
 * pick：「連到現有」列出的類別；make：「新增」可以建立的類別。
 */
export interface RelSpec { zh: string; side: "from" | "to"; show: string[]; link: string[]; pick: string[]; make: string[] }

/** 新元素和列的元素之間用哪種關係：衍生要兩端都是需求，不是的話往下試 */
function kindForNew(spec: RelSpec, cat: Category, row: Element): string | null {
  for (const k of spec.link) {
    if (k === "derive" && !(cat.keyword === "requirement" && isReq(row))) continue;
    if (k === "basis" && !(spec.side === "to" ? cat.keyword === "requirement" : isReq(row))) continue;
    return k;
  }
  return null;
}

export function RelCell({ w, row, spec, empty, extra }: { w: Writer; row: Element; spec: RelSpec; empty?: ReactNode; extra?: (o: Element) => ReactNode }) {
  const v = w.view, a = v.analysis;
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [making, setMaking] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [err, setErr] = useState("");
  const byId = useMemo(() => new Map(a.elements.map((e) => [e.id, e])), [a]);
  const items = a.relations.filter((r) => spec.show.includes(r.kind) && (spec.side === "from" ? r.from === row.id : r.to === row.id))
    .map((r) => ({ r, o: byId.get(spec.side === "from" ? r.to : r.from) })).filter((x): x is { r: typeof a.relations[number]; o: Element } => !!x.o);
  const ends = (o: Element) => (spec.side === "from" ? [row, o] : [o, row]) as [Element, Element];
  const kindFor = (o: Element) => spec.link.find((k) => !kindError(v, k, ...ends(o))) ?? null;
  const makeCats = spec.make.map((c) => w.meta.categories.find((x) => x.id === c)).filter((c): c is Category => !!c && !c.special);
  const close = () => { setOpen(false); setMaking(false); setQ(""); setErr(""); };
  const done = (r: Saved | string, pickNew?: { before: Set<string>; name: string; cat: string }) => {
    // 視窗開著時錯誤寫在視窗裡；解除（視窗沒開）失敗時寫在格子下面
    if (typeof r === "string") { if (open) setErr(r); else setNote({ ok: false, text: r }); return false; }
    w.onChanged(r);
    setNote(r.holdWarning ? { ok: true, text: r.holdWarning } : null);
    if (pickNew) { const id = bornOf(r, pickNew.before, pickNew.name, pickNew.cat); if (id) w.onSelect(id); }
    return true;
  };
  const run = async (fn: () => Promise<Saved | string>, pickNew?: { before: Set<string>; name: string; cat: string }) => {
    setBusy(true); setErr("");
    const ok = done(await fn(), pickNew);
    setBusy(false);
    if (ok) close();
  };

  // 可以連的現有元素：類別對、還沒連過、規則允許
  const needle = q.trim().toLowerCase();
  const cands = open && !making ? listOf(a.elements, ...spec.pick)
    .filter((e) => e.id !== row.id && !items.some((x) => x.o.id === e.id) && kindFor(e) && (!needle || `${e.shortName ?? ""} ${e.name}`.toLowerCase().includes(needle)))
    .sort((x, y) => spec.pick.indexOf(x.category ?? "") - spec.pick.indexOf(y.category ?? "") || (x.shortName ?? x.name).localeCompare(y.shortName ?? y.name, "zh-Hant", { numeric: true })) : [];
  const create = (cat: Category, f: { name: string; doc: string; method: string }) => {
    const kind = cat.keyword === "verification" ? "verify" : kindForNew(spec, cat, row);
    if (!kind) { setErr(`「${cat.zh}」不能用這一欄的關係連到這一列。`); return; }
    const body: Record<string, unknown> = { category: cat.id, name: f.name, doc: f.doc,
      ...(kind === "verify" ? { verifies: row.qualifiedName, method: f.method } : { relations: [{ kind, other: row.id, dir: spec.side === "from" ? "in" : "out" }] }) };
    run(() => write(`/projects/${v.project.id}/elements`, body), { before: new Set(a.elements.map((e) => e.id)), name: f.name, cat: cat.id });
  };
  const sentence = (cat: Category, name: string) => {
    const kind = cat.keyword === "verification" ? "verify" : kindForNew(spec, cat, row) ?? spec.link[0];
    return spec.side === "from" ? say(kind, label(row), name) : say(kind, name, label(row));
  };

  return (
    <div className="relcell" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {items.map(({ r, o }) => (
        <Item key={`${r.kind}|${o.id}`} w={w} o={o} busy={busy} rm={!(r.kind === "verify" && byId.get(r.from)?.shared)} tag={spec.show.length > 1 && r.kind !== spec.link[0] ? REL_KIND.get(r.kind)?.zh ?? r.kind : undefined}
          onRemove={() => run(() => unlinkCall(v, r.kind, r.from, r.to))}>{extra?.(o)}</Item>
      ))}
      {items.length === 0 && empty}
      {canWrite(w) && <button ref={btn} type="button" className="relcell-add no-print" aria-haspopup="dialog" aria-expanded={open} disabled={busy}
        onClick={() => (open ? close() : setOpen(true))} aria-label={`${spec.zh}：連到現有的或新增`} title={`連到現有的，或新增一個（${spec.zh}）`}>＋</button>}
      <Note note={note} />
      {open && (
        <Pop anchor={btn.current} title={`${spec.zh}：${label(row)}`} onClose={close}>
          <div className="relpop-head"><span className="label">{spec.zh}</span><span className="caption">{label(row)}</span></div>
          {making
            ? <NewForm w={w} cats={makeCats} sentence={sentence} busy={busy} onSubmit={create} onBack={() => { setMaking(false); setErr(""); }} />
            : <>
                {makeCats.length > 0 && <div className="tbtn-row relpop-new">{makeCats.length === 1
                  ? <button type="button" className="tbtn primary" onClick={() => setMaking(true)}>＋ 新增{makeCats[0].zh}</button>
                  : <button type="button" className="tbtn primary" onClick={() => setMaking(true)}>＋ 新增（{makeCats.map((c) => c.zh).join("／")}）</button>}</div>}
                <input className="input" type="search" autoFocus placeholder="或搜尋現有的，點一下連上" aria-label="搜尋現有的元素" value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && cands.length === 1 && !busy) { e.preventDefault(); const k = kindFor(cands[0])!; run(() => linkCall(v, k, ...ends(cands[0]))); } }} />
                <ul className="relpop-list" aria-label="可以連的元素" data-ids={cands.some((e) => e.shortName) || undefined}>
                  {cands.slice(0, 60).map((e) => {
                    const k = kindFor(e)!;
                    return (
                      <li key={e.id}><button type="button" disabled={busy} onClick={() => run(() => linkCall(v, k, ...ends(e)))} title={spec.side === "from" ? say(k, label(row), label(e)) : say(k, label(e), label(row))}>
                        <span className="tid">{e.shortName ?? ""}</span><span className="tn">{e.name}</span><span className="caption">{catZh(w.meta, e.category)}</span>
                      </button></li>
                    );
                  })}
                </ul>
                {cands.length === 0 && <p className="caption">{needle ? "沒有符合的項目。" : `沒有可以連的${spec.pick.map((c) => catZh(w.meta, c)).join("、")}。`}</p>}
                {cands.length > 60 && <p className="caption">只列出前 60 個，請用搜尋縮小範圍。</p>}
              </>}
          {err && <p className="msg" role="alert"><span className="tag danger">ERR</span><span>{err}</span></p>}
        </Pop>
      )}
    </div>
  );
}

/** 各類別清單的「關係」欄：列出所有關係（✕ 解除），＋ 先選對象，再從連得上的關係裡選一種（兩個方向都列）。 */
const ANY = ["satisfy", "allocate", "derive", "refine", "trace", "basis", "fix", "include"];
const HIDE = new Set(["succession", "connect"]);
export function AnyRelCell({ w, row }: { w: Writer; row: Element }) {
  const v = w.view, a = v.analysis;
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Element | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const byId = useMemo(() => new Map(a.elements.map((e) => [e.id, e])), [a]);
  const zh = (kind: string, out: boolean) => { const z = w.meta.relations[kind]?.zh ?? REL_KIND.get(kind)?.zh ?? kind; return out ? z : `被${z}`; };
  const items = [
    ...a.relations.filter((r) => r.from === row.id && !HIDE.has(r.kind)).map((r) => ({ r, tag: zh(r.kind, true), o: byId.get(r.to) })),
    ...a.relations.filter((r) => r.to === row.id && !HIDE.has(r.kind)).map((r) => ({ r, tag: zh(r.kind, false), o: byId.get(r.from) })),
  ].filter((x): x is { r: typeof a.relations[number]; tag: string; o: Element } => !!x.o);
  /** 這一列和 t 之間可以建立的關係：兩個方向、每一種（分配與連接會換成零件，有幾個就列幾個） */
  const options = (t: Element) => {
    const out: { kind: string; from: Element; to: Element }[] = [];
    for (const k of ANY) for (const [f, to] of [[row.id, t.id], [t.id, row.id]]) for (const c of relationChoices(a, k, f, to)) {
      const fe = byId.get(c.from), te = byId.get(c.to);
      if (fe && te) out.push({ kind: k, from: fe, to: te });
    }
    for (const [f, to] of [[row, t], [t, row]]) if (!verifyError(v, f, to)) out.push({ kind: "verify", from: f, to });
    return out;
  };
  const needle = q.trim().toLowerCase();
  const cands = open && !target ? modelItems(a.elements).filter((e) => e.id !== row.id && (!needle || `${e.shortName ?? ""} ${e.name}`.toLowerCase().includes(needle))) : [];
  const shown: Element[] = [];
  for (const e of cands) { if (shown.length >= 40) break; if (options(e).length) shown.push(e); }
  const close = () => { setOpen(false); setTarget(null); setQ(""); setErr(""); };
  const run = async (fn: () => Promise<Saved | string>) => {
    setBusy(true); setErr("");
    const r = await fn();
    setBusy(false);
    if (typeof r === "string") { if (open) setErr(r); else setNote({ ok: false, text: r }); return; }
    w.onChanged(r); setNote(null); close();
  };
  return (
    <div className="relcell" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {items.map(({ r, tag, o }) => <Item key={`${r.kind}|${r.from}|${r.to}`} w={w} o={o} tag={tag} busy={busy} rm={r.kind === "verify" || ANY.includes(r.kind)} onRemove={() => run(() => unlinkCall(v, r.kind, r.from, r.to))} />)}
      {canWrite(w) && <button ref={btn} type="button" className="relcell-add no-print" aria-haspopup="dialog" aria-expanded={open} disabled={busy} onClick={() => (open ? close() : setOpen(true))} aria-label="連到另一個元素" title="連到另一個元素">＋</button>}
      <Note note={note} />
      {open && (
        <Pop anchor={btn.current} title={`關係：${label(row)}`} onClose={close}>
          <div className="relpop-head"><span className="label">關係</span><span className="caption">{label(row)}</span></div>
          {target
            ? <>
                <p className="caption">選一種關係：</p>
                <ul className="relpop-list">{options(target).map((o, i) => (
                  <li key={i}><button type="button" disabled={busy} onClick={() => run(() => linkCall(v, o.kind, o.from, o.to))}><span className="tn">{say(o.kind, label(o.from), label(o.to))}</span></button></li>
                ))}</ul>
                <div className="tbtn-row"><button type="button" className="tbtn" onClick={() => { setTarget(null); setErr(""); }}>返回</button></div>
              </>
            : <>
                <input className="input" type="search" autoFocus placeholder="搜尋要連的元素" aria-label="搜尋要連的元素" value={q} onChange={(e) => setQ(e.target.value)} />
                <ul className="relpop-list" data-ids={shown.some((e) => e.shortName) || undefined}>{shown.map((e) => (
                  <li key={e.id}><button type="button" onClick={() => setTarget(e)}><span className="tid">{e.shortName ?? ""}</span><span className="tn">{e.name}</span><span className="caption">{catZh(w.meta, e.category)}</span></button></li>
                ))}</ul>
                {shown.length === 0 && <p className="caption">{needle ? "沒有符合、而且連得上的項目。" : "沒有連得上的項目。"}</p>}
                {shown.length >= 40 && <p className="caption">只列出前 40 個，請用搜尋縮小範圍。</p>}
              </>}
          {err && <p className="msg" role="alert"><span className="tag danger">ERR</span><span>{err}</span></p>}
        </Pop>
      )}
    </div>
  );
}

/** 表格最下面的新增列：名稱、內容或說明、該類別的欄位；Enter 送出。新增後右欄打開新元素，表單留著可以接著打下一筆。 */
export function AddRow({ w, cats, zh }: { w: Writer; cats: string[]; zh?: string }) {
  const usable = cats.map((c) => w.meta.categories.find((x) => x.id === c)).filter((c): c is Category => !!c && !c.special);
  const [open, setOpen] = useState(false);
  const [catId, setCatId] = useState(usable[0]?.id ?? "");
  const [f, setF] = useState<{ name: string; doc: string; attrs: Record<string, string> }>({ name: "", doc: "", attrs: {} });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cat = usable.find((c) => c.id === catId) ?? usable[0];
  if (!canWrite(w) || !cat) return null;
  const title = zh ?? (usable.length === 1 ? cat.zh : "");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim() || busy) return;
    setBusy(true); setMsg(null);
    const before = new Set(w.view.analysis.elements.map((x) => x.id));
    const attrs = Object.fromEntries(Object.entries(f.attrs).filter(([, x]) => x.trim()));
    const r = await write(`/projects/${w.view.project.id}/elements`, { category: cat.id, name: f.name, doc: f.doc, attrs });
    setBusy(false);
    if (typeof r === "string") { setMsg({ kind: "err", text: r }); return; }
    w.onChanged(r);
    const id = bornOf(r, before, f.name, cat.id), made = id ? r.analysis.elements.find((x) => x.id === id) : undefined;
    if (id) w.onSelect(id);
    setMsg(r.holdWarning ? { kind: "warn", text: r.holdWarning } : { kind: "ok", text: `已新增${made ? `「${label(made)}」` : `「${f.name.trim()}」`}，右欄可以接著補欄位與關係。` });
    setF({ name: "", doc: "", attrs: {} });
    nameRef.current?.focus();
  };
  if (!open) return <div className="addrow no-print"><button type="button" className="tbtn" onClick={() => { setOpen(true); setMsg(null); }}>＋ 新增{title}</button></div>;
  return (
    <form className="addrow open no-print" onSubmit={submit} aria-label={`新增${title}`}>
      <div className="addrow-fields">
        {usable.length > 1 && <label className="field addrow-cat"><span className="label">類別</span>
          <select className="input" value={cat.id} onChange={(e) => { setCatId(e.target.value); setF({ ...f, attrs: {} }); }}>{usable.map((c) => <option key={c.id} value={c.id}>{c.zh}</option>)}</select></label>}
        <label className="field addrow-name"><span className="label">名稱</span><input ref={nameRef} className="input" required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field addrow-doc"><span className="label">{cat.keyword === "requirement" ? "內容（用「應」字）" : "說明"}</span><input className="input" value={f.doc} onChange={(e) => setF({ ...f, doc: e.target.value })} /></label>
        {(cat.fields ?? []).map((x) => (
          <label key={x.name} className="field addrow-attr"><span className="label">{x.zh}</span>
            {x.options
              ? <select className="input" value={f.attrs[x.name] ?? ""} onChange={(e) => setF({ ...f, attrs: { ...f.attrs, [x.name]: e.target.value } })}><option value="">（未填）</option>{x.options.map((o) => <option key={o.value} value={o.value}>{o.zh}</option>)}</select>
              : <input className="input" value={f.attrs[x.name] ?? ""} inputMode={x.type === "text" ? "text" : "decimal"} onChange={(e) => setF({ ...f, attrs: { ...f.attrs, [x.name]: e.target.value } })} />}
          </label>
        ))}
      </div>
      <div className="tbtn-row">
        <button className="tbtn primary" disabled={busy || !f.name.trim()}>{busy ? "寫入中" : "新增"}</button>
        <button type="button" className="tbtn" onClick={() => { setOpen(false); setMsg(null); }}>收起</button>
        <span className="caption">編號自動產生（{cat.prefix}-001 起），每一筆寫入版本紀錄。關係在表格的關係欄按 ＋ 連。</span>
      </div>
      {msg && <p className="msg" role="status">{msg.kind === "err" ? <span className="tag danger">ERR</span> : msg.kind === "warn" ? <span className="tag warn">卡點</span> : null}<span>{msg.text}</span></p>}
    </form>
  );
}
