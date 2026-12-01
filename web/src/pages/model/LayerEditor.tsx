// 圖上編輯（MOD-07～09、13、14、21、40）：左側工具列、選取與多選、拉線與連線、框旁的操作、縮放、刪除、套件、註解。
// 資料一律透過現有 API 寫入，規則以伺服器為準；能不能連和伺服器共用 relations.ts。唯讀時只剩瀏覽、選取、縮放。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as RPointerEvent, ReactNode } from "react";
import { api } from "../../api.ts";
import type { Element, View } from "../../api.ts";
import { DeletePreview, useDeletePreview } from "../../DeletePreview.tsx";
import { label } from "../../model.ts";
import type { GEdge } from "../../model.ts";
import { REL_KIND, relationChoices, relationKinds, whyNot } from "../../relations.ts";
import type { RelChoice } from "../../relations.ts";
import type { PageProps, TableGroup } from "../../workspace.ts";
import { dotAt, LayerDiagram, linkable, opens, pickable } from "./LayerDiagram.tsx";
import type { DNode, Go, Spec } from "./layout.ts";
import { nodeH } from "./layout.ts";
import { findRelation, modelRelations, withRelations } from "./lines.ts";
import { drawn, newDefaults, nextDefaults, REST } from "./place.ts";
import type { Placing } from "./place.ts";
import { Beside, Popup, safeArea } from "./Popup.tsx";
import { specHeight, specSpan } from "./svgString.ts";
import { Toolbox, ToolPanel, useToolPrefs } from "./Toolbox.tsx";
import type { Panel } from "./Toolbox.tsx";
import { toolsFor } from "./tools.ts";
import type { Model } from "./views.ts";
import { viewKeyOfPart } from "./views.ts";

type Reply = View & { selected?: string; created?: string | null; moved?: Record<string, string>; packageId?: string | null };
type Pop =
  | { type: "kind"; from: string; to: string }
  | { type: "use"; kind: string; from: string; to: string; choices: RelChoice[] }
  | { type: "list"; from: string }
  | { type: "delete"; ids: string[]; edge: GEdge | null }
  | { type: "packages" } | { type: "comment" };
/** 連線模式：kind 是 null 就放開後再選類型；once 建好就結束（從圓點或「連線」開始的） */
interface LinkMode { kind: string | null; from: string | null; once: boolean }
interface Hint { text: string; error?: boolean; k: string }

const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable],.cm-editor");
const isUserPackage = (e: Element | undefined, catPkgs: Set<string>): e is Element =>
  !!e && e.kind === "Package" && !e.shared && e.qualifiedName !== "Project" && !(e.qualifiedName.split("::").length === 2 && catPkgs.has(e.name));

interface Props {
  p: PageProps; M: Model; P: Placing; k: string; spec: Spec; onOpen: (k: string) => void; onStep: (dir: "undo" | "redo") => Promise<void>; stepping: boolean; children: ReactNode;
}

export function LayerEditor({ p, M, P, k, spec, onOpen, onStep, stepping, children }: Props) {
  const { view, meta, sel, setSel, id: pid } = p, a = view.analysis;
  const edit = !p.readOnly && a.ok;
  const byId = useMemo(() => new Map(a.elements.map((e) => [e.id, e])), [a]);
  const catPkgs = useMemo(() => new Set(meta.categories.map((c) => c.pkg)), [meta]);
  const prefs = useToolPrefs();
  const tools = useMemo(() => toolsFor(M, k, meta.categories, prefs.pins), [M, k, meta, prefs.pins]);

  const [multi, setMulti] = useState<string[]>([]);
  const [mode, setMode] = useState<LinkMode | null>(null);
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [pop, setPop] = useState<(Pop & { x: number; y: number }) | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const [hint, setHintRaw] = useState<Hint | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const say = useCallback((text: string, error = false, at = k) => setHintRaw({ text, error, k: at }), [k]);

  // ── 選取：一個元素時右欄也是它；兩個以上只在圖上多選 ──
  const selId = sel?.type === "element" ? sel.id : null, selEdge = sel?.type === "edge" ? sel.edge : null;
  useEffect(() => { if (sel) setMulti([]); }, [sel]);
  // 模型更新後，已經不在的元素從多選拿掉；只剩一個就當成單選
  const picked = useMemo(() => (multi.length ? multi.filter((x) => byId.has(x)) : selId && byId.has(selId) ? [selId] : []), [multi, selId, byId]);
  const selected = useMemo(() => new Set(picked), [picked]);
  const shown = useMemo(() => withRelations(spec, a, selected, selEdge?.id ?? null), [spec, a, selected, selEdge?.id]);
  const nodeOf = useMemo(() => { const m = new Map<string, DNode>(); for (const n of spec.nodes) if (pickable(n) && !m.has(n.el!)) m.set(n.el!, n); return m; }, [spec]);
  const pickOnly = (id: string | null) => { setMulti([]); setSel(id ? { type: "element", id } : null); };

  // ── 畫布：縮放、捲動、顯示某個元素 ──
  const svg = useRef<SVGSVGElement>(null), canvas = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null);
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const setSvg = useCallback((el: SVGSVGElement | null) => { svg.current = el; setSvgEl(el); }, []);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(false);
  const H = specHeight(shown) + 4, W = specSpan(shown).w + 4;
  const narrow = () => window.matchMedia("(max-width: 860px)").matches;
  const fitNow = useCallback(() => {
    const c = canvas.current, s = scroller.current;
    if (!c || !s) return;
    const room = (narrow() ? window.innerHeight - 160 : s.clientHeight - 24);
    setZoom(Math.max(0.15, Math.min(1, (c.clientWidth - 2) / W, room / H)));
  }, [H, W]);
  useEffect(() => {
    if (!fit) return;
    fitNow();
    const ro = new ResizeObserver(fitNow);
    if (scroller.current) ro.observe(scroller.current);
    return () => ro.disconnect();
  }, [fit, fitNow]);
  const zoomBy = (f: "in" | "out" | "one") => {
    const cur = svg.current ? svg.current.getBoundingClientRect().width / W : 1;
    setFit(false); setZoom(f === "one" ? 1 : Math.max(0.3, Math.min(2, f === "in" ? cur * 1.2 : cur / 1.2)));
  };
  // 觸控從圓點拉線時不要變成捲動（其他地方照常捲動）。React 的觸控事件不能取消，所以直接加在 svg 上
  useEffect(() => {
    if (!svgEl) return;
    const f = (e: TouchEvent) => { if ((e.target as globalThis.Element).closest?.("[data-dot]") && e.cancelable) e.preventDefault(); };
    svgEl.addEventListener("touchstart", f, { passive: false });
    return () => svgEl.removeEventListener("touchstart", f);
  }, [svgEl]);
  /** 要捲到看得到的元素；near 為 true 時，已經看得到就不動 */
  const reveal = useRef<string | null>(null), near = useRef(false), revealing = useRef(0);
  useEffect(() => () => clearTimeout(revealing.current), []);
  useLayoutEffect(() => {
    const id = reveal.current, n = id ? nodeOf.get(id) : undefined;
    if (!n) return;
    const only = near.current;
    reveal.current = null; near.current = false;
    // 等右欄打開、圖重新排好再捲
    // 不放在清除函式裡：等待時畫面重繪，也不能取消捲動
    clearTimeout(revealing.current);
    revealing.current = window.setTimeout(() => {
      const g = [...(svg.current?.querySelectorAll<SVGGElement>("[data-node]") ?? [])].find((x) => x.dataset.node === n.id);
      const c = canvas.current, b = g?.getBoundingClientRect();
      if (!b || !c) return;
      const seen = safeArea(c), r = safeArea(c, true);
      if (only && b.left + Math.min(b.width, 80) <= seen.right && b.right - Math.min(b.width, 80) >= seen.left && b.top >= seen.top && b.bottom <= seen.bottom) return;
      c.scrollLeft += b.left + b.width / 2 - (r.left + r.right) / 2;
      const dy = b.top + b.height / 2 - (r.top + r.bottom) / 2;
      if (narrow()) window.scrollBy(0, dy); else if (scroller.current) scroller.current.scrollTop += dy;
    }, 120);
  });

  // ── 換圖：結束進行中的操作；新增後切換過來時保留選取與說明 ──
  const firstK = useRef(k);
  useEffect(() => {
    if (firstK.current === k) return;
    firstK.current = k;
    setMode(null); setDrag(null); setPanel(null); setPop(null); setRename(null); setMulti([]);
    if (!reveal.current && scroller.current) scroller.current.scrollTop = 0;
  }, [k]);

  // ── 新增後一定找得到：不在目前這一層就切過去並說明原因 ──
  const viewName = useCallback((x: string) => (x === "map" ? "模型地圖" : x === REST ? "還沒歸到任何一層" : M.V.get(x)?.title ?? x), [M]);
  const locate = useCallback((id: string) => {
    const e = byId.get(id);
    if (!e) return;
    reveal.current = id; near.current = false;
    const name = e.kind === "Comment" ? "註解" : `「${e.name}」`;
    if (drawn(spec).has(id)) { say(`已新增${name}。`); return; }
    // 有自己的層級圖、但還沒放進系統的，在模型地圖最下面
    const loose = M.V.has(viewKeyOfPart(id)) && !M.U.get(id)?.parent;
    const to = loose ? "map" : P.home(id);
    say(to === REST ? `已新增${name}。現在還看不出它屬於哪一層，所以先放在「還沒歸到任何一層」；連上關係（例如滿足、追溯）之後會自動歸到那一層。`
      : to === "map" ? `已新增${name}。${M.systems.some((s) => s.id === id) ? "系統列在模型地圖。" : "它還沒放進任何系統，列在模型地圖最下面；用「組成」把它放進系統。"}`
      : `已新增${name}。依模型裡的關係與類別，它屬於「${viewName(to)}」，所以切換到那一層。`, false, to);
    if (to !== k) onOpen(to);
  }, [byId, spec, M, P, k, say, onOpen, viewName]);
  // 右欄的新增表單建好後會選取新元素：和打開表單時的元素比對，才知道是剛新增的
  const before = useRef<Set<string> | null>(null), prev = useRef(sel);
  useEffect(() => {
    const was = prev.current;
    prev.current = sel;
    if (sel?.type === "new") { if (was?.type !== "new") before.current = new Set(a.elements.map((e) => e.id)); return; }
    const old = before.current;
    before.current = null;
    if (was?.type === "new" && sel?.type === "element" && old && !old.has(sel.id)) locate(sel.id);
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 寫入：一次只送一個；失敗時說明原因，輸入的內容由各表單自己保留 ──
  const run = async (fn: () => Promise<Reply>, done: string | ((v: Reply) => string)): Promise<{ v: Reply | null; error: string }> => {
    if (!edit || busyRef.current) return { v: null, error: "" };
    busyRef.current = true; setBusy(true);
    try {
      const v = await fn();
      p.setView(v);
      say(typeof done === "string" ? done : done(v));
      return { v, error: "" };
    } catch (e) { const error = (e as Error).message; say(error, true); return { v: null, error }; } finally { busyRef.current = false; setBusy(false); }
  };

  // ── 關係 ──
  const can = useCallback((from: string, to: string) => (mode?.kind ? relationChoices(a, mode.kind, from, to).length > 0 : relationKinds(a, from, to).length > 0), [a, mode?.kind]);
  const start = drag?.from ?? mode?.from ?? null;
  const targets = useMemo(() => (start ? new Set([...nodeOf].filter(([id, n]) => linkable(n) && can(start, id)).map(([id]) => id)) : null), [start, nodeOf, can]);
  const nameOf = (id: string) => { const e = byId.get(id); return e ? label(e) : "（已刪除）"; };
  const endLink = () => { setMode(null); setDrag(null); };
  const create = async (kind: string, c: RelChoice) => {
    const old = new Set(modelRelations(a).map((r) => r.id)), keep = mode && !mode.once ? mode : null;
    setPop(null);
    const { v } = await run(() => api(`/projects/${pid}/relations`, "POST", { kind, from: c.from, to: c.to }), () => `已建立：${REL_KIND.get(kind)?.say(nameOf(c.from), nameOf(c.to)) ?? kind}`);
    if (!v) return;
    if (keep) { setMode({ ...keep, from: null }); return; } // 可以連續拉，按 Esc 結束
    endLink();
    const made = findRelation(v.analysis, kind, c.from, c.to, old);
    setMulti([]); setSel(made ? { type: "edge", edge: made } : null);
    if (made && ![made.source, made.target].every((x) => nodeOf.has(x) || byId.get(x)?.typeIds.some((t) => nodeOf.has(t)))) say(`已建立：${REL_KIND.get(kind)?.say(nameOf(c.from), nameOf(c.to))}。對象不在這張圖上，可以在右欄查看。`);
  };
  /** 兩端決定了：一種寫法就建立，同一個定義有多個使用就讓人選 */
  const choose = (kind: string, from: string, to: string, x: number, y: number) => {
    const cs = relationChoices(a, kind, from, to);
    if (!cs.length) say(whyNot(a, kind, from, to), true);
    else if (cs.length > 1) setPop({ type: "use", kind, from, to, choices: cs, x, y });
    else void create(kind, cs[0]);
  };
  const connect = (from: string, to: string, x: number, y: number) => {
    if (mode?.kind) { choose(mode.kind, from, to, x, y); return; }
    if (!relationKinds(a, from, to).length && !relationKinds(a, to, from).length) { say(whyNot(a, null, from, to), true); return; }
    setPop({ type: "kind", from, to, x, y });
  };
  const beginLink = (kind: string | null, from: string | null, once: boolean) => {
    setPanel(null); setPop(null); setRename(null); setHintRaw(null); setMode({ kind, from, once });
    if (!from) { setMulti([]); setSel(null); }
  };

  // ── 拉線：滑鼠或觸控筆從框、圓點拉，觸控從圓點拉；拉到邊緣自動捲動 ──
  const skip = useRef(false);
  const live = useRef({ connect, can, nodeOf, mode }); live.current = { connect, can, nodeOf, mode };
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const onDrag = (n: DNode, e: RPointerEvent, dot: boolean) => {
    if (!edit || busyRef.current || !n.el) return;
    stopDrag.current?.();
    const from = n.el, x0 = e.clientX, y0 = e.clientY, pointer = e.pointerId, rub = svg.current?.querySelector<SVGPathElement>("[data-rub]"), [dx, dy] = dotAt(n);
    let moved = false, x = x0, y = y0, raf = 0, over: string | null = null;
    const hitAt = () => {
      const t = document.elementFromPoint(x, y), g = t && svg.current?.contains(t) ? t.closest<SVGGElement>("[data-node]") : null;
      return g ? { el: g.dataset.el ?? null } : null;
    };
    const paint = () => {
      const m = svg.current?.getScreenCTM();
      if (!m || !rub) return;
      const q = new DOMPoint(x, y).matrixTransform(m.inverse()); // 縮放、捲動後位置仍然正確
      rub.setAttribute("d", `M${dx} ${dy}L${q.x} ${q.y}`);
      const el = hitAt()?.el ?? null, next = el && el !== from && live.current.can(from, el) ? el : null;
      if (next !== over) { over = next; setDrag({ from, over }); }
    };
    const tick = () => {
      const c = canvas.current;
      if (c && moved) {
        const r = safeArea(c), edge = 40, step = 14;
        const h = x > r.right - edge ? step : x < r.left + edge ? -step : 0, v = y > r.bottom - edge ? step : y < r.top + edge ? -step : 0;
        if (h) c.scrollLeft += h;
        if (v) { if (narrow()) window.scrollBy(0, v); else if (scroller.current) scroller.current.scrollTop += v; }
        if (h || v) paint();
      }
      raf = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      x = ev.clientX; y = ev.clientY;
      if (!moved && Math.hypot(x - x0, y - y0) < 6) return;
      if (!moved) { moved = true; setPop(null); setRename(null); setDrag({ from, over: null }); raf = requestAnimationFrame(tick); }
      ev.preventDefault();
      paint();
    };
    const stop = () => {
      cancelAnimationFrame(raf); rub?.setAttribute("d", ""); setDrag(null); stopDrag.current = null;
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", esc, true);
    };
    const swallow = () => { skip.current = true; setTimeout(() => { skip.current = false; }, 0); }; // 拉完的那一次不當成點選
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const hit = hitAt();
      stop();
      if (!moved) { if (dot) { swallow(); if (!live.current.mode?.kind) beginLink(null, from, true); else setMode((m) => m && { ...m, from }); } return; } // 點一下圓點＝選它當起點
      swallow();
      if (!hit) say("沒有拉到任何框上，沒有建立關係。", true);
      else if (!hit.el || byId.get(hit.el)?.kind === "Comment") say("這個框是工具產生的，或是註解、打開其他層的框，不能連線。", true);
      else live.current.connect(from, hit.el, ev.clientX + 8, ev.clientY);
    };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointer) stop(); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); stop(); swallow(); } };
    window.addEventListener("pointermove", move, { passive: false }); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", esc, true);
    stopDrag.current = stop;
  };

  // ── 點框：選取、多選、連線；點兩下進下一層 ──
  const goTo = (g: Go) => { if ("view" in g) onOpen(g.view); else if ("table" in g) p.go("tables", g.table as TableGroup); else pickOnly(g.el); };
  const openNode = (n: DNode) => { const g = opens(n); if (g) goTo(g); };
  // 第一下會打開右欄、圖也會跟著變寬窄，框可能已經不在游標下。所以用「同一個位置、短時間內的第二下」判斷，不看第二下點到什麼
  const last = useRef<{ go: () => void; t: number; x: number; y: number } | null>(null);
  useEffect(() => {
    const second = (e: MouseEvent) => {
      const l = last.current;
      if (!l) return;
      last.current = null;
      if (performance.now() - l.t > 450 || Math.hypot(e.clientX - l.x, e.clientY - l.y) > 8 || e.shiftKey) return;
      e.preventDefault(); e.stopPropagation();
      l.go();
    };
    document.addEventListener("click", second, true);
    return () => document.removeEventListener("click", second, true);
  }, []);
  const onNode = (n: DNode, e: { shiftKey: boolean; clientX: number; clientY: number; key?: boolean }) => {
    if (skip.current) { skip.current = false; return; }
    setPop(null); setRename(null);
    if (mode) {
      if (!linkable(n)) { say("這個框是工具產生的，或是註解、打開其他層的框，不能連線。", true); return; }
      const el = n.el!;
      if (!mode.from) { setMode({ ...mode, from: el }); setHintRaw(null); return; }
      if (mode.from === el) { setMode({ ...mode, from: null }); setHintRaw(null); return; }
      const g = [...(svg.current?.querySelectorAll<SVGGElement>("[data-node]") ?? [])].find((x) => x.dataset.node === n.id)?.getBoundingClientRect();
      connect(mode.from, el, e.key || !e.clientX ? (g?.right ?? 40) + 8 : e.clientX + 8, e.key || !e.clientY ? g?.top ?? 40 : e.clientY);
      return;
    }
    setHintRaw(null);
    if (!pickable(n)) { if (n.go) goTo(n.go); return; }
    const el = n.el!;
    if (e.shiftKey && edit) {
      const next = picked.includes(el) ? picked.filter((x) => x !== el) : [...picked, el];
      if (next.length > 1) { setSel(null); setMulti(next); } else pickOnly(next[0] ?? null);
      return;
    }
    pickOnly(el);
    // 右欄打開後可能蓋住或擠走剛選的框（手機的右欄在下方）：看不到就捲到看得到
    reveal.current = el; near.current = true;
    const open = opens(n);
    if (open && !e.key) last.current = { go: () => goTo(open), t: performance.now(), x: e.clientX, y: e.clientY };
  };
  const onEmpty = () => { if (skip.current) { skip.current = false; return; } if (!mode && (picked.length || selEdge)) pickOnly(null); };

  // ── 就地操作 ──
  const here = picked.length ? nodeOf.get(picked[picked.length - 1]) : undefined;
  const one = picked.length === 1 ? byId.get(picked[0]) : undefined;
  const add = (category: string) => {
    setPanel(null); setPop(null); endLink(); setRename(null);
    const cat = meta.categories.find((c) => c.id === category), v = M.V.get(k);
    if (cat?.special) {
      // 介面要選兩端，在系統或次系統的右欄新增：目前這一層有對應的就直接打開
      if (!v?.owner) { say(`${cat.zh}要在系統或次系統的右欄新增：請先打開那個系統或次系統的層，或選取它。`, true); return; }
      pickOnly(v.owner);
      const parts = a.elements.filter((e) => e.kind === "PartUsage" && e.owner === v.owner).length;
      say(parts >= 2 ? `已選取「${v.short}」，在右欄的「介面」新增。` : `「${v.short}」至少要有兩個零件，才能新增介面。請先用「組成」加入零件。`, parts < 2);
      setTimeout(() => document.querySelector("[data-section=interfaces]")?.scrollIntoView({ block: "center" }), 150);
      return;
    }
    setMulti([]); setHintRaw(null);
    setSel({ type: "new", category, view: k, ...newDefaults(view, M, k, category) });
  };
  const next = () => { if (one?.category) { setMulti([]); setSel({ type: "new", category: one.category, view: k, ...nextDefaults(view, M, k, one) }); } };
  const anchor = () => { const r = safeArea(canvas.current); return { x: r.left + 40, y: r.top + 40 }; };
  const askDelete = (at = anchor()) => {
    if (!edit) return;
    if (selEdge) {
      if (selEdge.kind === "verify") { say("驗證關係寫在驗證事件裡，請在右欄修改或移除。", true); return; }
      setPop({ type: "delete", ids: selEdge.remove?.type === "element" ? [selEdge.remove.id] : [], edge: selEdge, ...at });
    } else if (picked.length) setPop({ type: "delete", ids: picked, edge: null, ...at });
  };
  const doDelete = async (ids: string[], edge: GEdge | null) => {
    const r = edge?.remove;
    const { v } = await run(() => (r?.type === "relation" ? api(`/projects/${pid}/relations/delete`, "POST", { kind: r.kind, from: r.from, to: r.to }) : api(`/projects/${pid}/elements/delete`, "POST", { ids })), "已刪除。可以按「復原」回到上一步。");
    if (v) { setPop(null); pickOnly(null); }
  };
  const move = async (body: Record<string, unknown>, done: string) => {
    const ids = picked;
    const { v, error } = await run(() => api(`/projects/${pid}/elements/move`, "POST", { ids, ...body }), done);
    if (!v) return error;
    const now = ids.map((x) => v.moved?.[x] ?? x);
    if (now.length > 1) { setSel(null); setMulti(now); } else pickOnly(now[0] ?? null);
    setPop(null);
    return "";
  };
  const movable = picked.filter((x) => { const e = byId.get(x); return !!e && e.kind !== "Comment" && byId.get(e.owner ?? "")?.kind === "Package"; });
  const inPkg = picked.filter((x) => isUserPackage(byId.get(byId.get(x)?.owner ?? ""), catPkgs));

  // ── 鍵盤：Esc 一層一層結束；Delete／Backspace 先列出會刪掉什麼。打字時不攔截 ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (typing(e.target) || e.defaultPrevented) return;
    if (e.key === "Escape") {
      if (pop) setPop(null); else if (panel) setPanel(null); else if (mode) endLink(); else if (multi.length) setMulti([]); else return;
      e.preventDefault(); return;
    }
    const t = e.target as HTMLElement | null;
    const inside = !t || t === document.body || !!t.closest?.(".model-main, .ld-beside");
    if ((e.key === "Delete" || e.key === "Backspace") && inside && edit && !pop && !rename && !mode && (picked.length || selEdge)) { e.preventDefault(); askDelete(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);

  const step = async (dir: "undo" | "redo") => { setMulti([]); setPop(null); setRename(null); setHintRaw(null); endLink(); await onStep(dir); };
  const act = {
    select: () => { endLink(); setHintRaw(null); }, add, link: (kind: string) => (mode?.kind === kind ? endLink() : beginLink(kind, null, false)),
    undo: () => void step("undo"), redo: () => void step("redo"),
    fit: () => { setFit(true); fitNow(); setTimeout(() => canvas.current?.scrollIntoView({ block: "start" }), 60); }, zoom: zoomBy,
    remove: () => askDelete(), packages: () => setPop({ type: "packages", ...anchor() }), comment: () => setPop({ type: "comment", ...anchor() }),
    moveOut: () => void move({ ids: inPkg, packageId: null }, "已移出套件。"), setPanel,
  };
  const shared = { meta, edit, busy: busy || stepping, linking: mode?.kind ?? null, panel, prefs, act,
    can: { undo: !!view.history?.undo, redo: !!view.history?.redo, remove: picked.length > 0 || (!!selEdge && selEdge.kind !== "verify"), moveOut: inPkg.length > 0 } };
  const owner = M.V.get(k)?.owner ?? null;
  const msg = hint?.k === k ? hint : null;
  const kindTool = mode?.kind ? REL_KIND.get(mode.kind)! : null;

  return (
    <>
      <Toolbox {...shared} tools={tools} mode={!!mode} />
      <div className="ld-wrap">
        <div className={`ld-hint${msg?.error ? " err" : ""}`} role="status" aria-live="polite">
          {kindTool && <span className="tag done">{kindTool.zh}</span>}
          <p className="caption">
            {msg?.error ? msg.text
              : mode?.from ? <>起點：<b>{nameOf(mode.from)}</b>。點選終點，或直接拉過去；不能連的框會變淡。</>
              : mode ? <>{msg ? `${msg.text}　` : ""}{kindTool ? `${kindTool.hint}；也可以先點起點，再點終點。` : "點選起點，或從一個框拉到另一個框。"}</>
              : msg ? msg.text
              : edit ? "點一下選取；點兩下，或點「▸ 打開下一層」，進到下一層。要拉線：先在左側選關係，或拉框右上方的圓點。"
              : "點一下看內容；點兩下，或點「▸ 打開下一層」，進到下一層。"}
          </p>
          {mode?.from && <button type="button" className="tbtn primary" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setPop({ type: "list", from: mode.from!, x: b.left, y: b.bottom + 4 }); }}>從清單選（含其他層）</button>}
          {mode && <button type="button" className="tbtn" onClick={endLink}>結束連線（Esc）</button>}
        </div>
        <div className="ld-scroll" ref={scroller}>
          {children}
          <div className="ld-canvas" ref={canvas}>
            <LayerDiagram ref={setSvg} spec={shown} zoom={zoom} marks={{ selected, edgeId: selEdge?.id ?? null, from: start, targets, over: drag?.over ?? null }}
              edit={edit} linking={!!mode} onNode={onNode} onOpen={openNode} onDrag={onDrag} onEmpty={onEmpty}
              onEdge={(r) => { if (skip.current) return; setPop(null); setHintRaw(null); setMulti([]); setSel({ type: "edge", edge: r }); }} onIface={(id) => pickOnly(id)} />
          </div>
        </div>
        <ToolPanel {...shared} />
      </div>

      {here && !mode && !drag && !pop && !rename && (edit || opens(here)) && (
        <Beside svg={svgEl} node={here.id} version={`${shown.nodes.length}:${zoom}:${here.x}:${here.y}:${nodeH(here)}:${picked.length}:${selId}`}>
          <div className="ld-mini" role="toolbar" aria-label="選取項目的操作">
            {picked.length > 1 ? <>
              <span className="caption">已選 {picked.length} 個</span>
              <button type="button" className="tbtn" disabled={busy} onClick={(e) => setPop({ type: "packages", ...under(e.currentTarget) })}>搬到套件</button>
              <button type="button" className="tbtn danger" disabled={busy} onClick={(e) => askDelete(under(e.currentTarget))}>刪除</button>
            </> : <>
              {opens(here) && <button type="button" className="tbtn" onClick={() => openNode(here)}>{"view" in opens(here)! ? "打開下一層" : "看 FMEA 表"}</button>}
              {edit && one && !one.shared && <>
                <button type="button" className="tbtn" disabled={busy} onClick={() => setRename(one.id)}>{one.kind === "Comment" ? "改內容" : "改名"}</button>
                {one.category && !meta.categories.find((c) => c.id === one.category)?.special && meta.categories.some((c) => c.id === one.category) && <button type="button" className="tbtn" disabled={busy} onClick={next}>＋ 下一個</button>}
                {linkable(here) && <button type="button" className="tbtn" disabled={busy} onClick={() => beginLink(null, one.id, true)}>連線</button>}
                <button type="button" className="tbtn danger" disabled={busy} onClick={(e) => askDelete(under(e.currentTarget))}>刪除</button>
              </>}
            </>}
          </div>
        </Beside>
      )}
      {rename && one && here && edit && (
        <Beside svg={svgEl} node={here.id} over version={rename}>
          <Rename key={rename} el={one} onClose={() => setRename(null)} onSave={async (text) => {
            const comment = one.kind === "Comment";
            const { v, error } = await run(() => api(`/projects/${pid}/${comment ? "comments" : "elements"}`, "PATCH", comment ? { id: one.id, text } : { id: one.id, name: text }), comment ? "已修改註解。" : `已改名為「${text}」。`);
            if (v?.selected) pickOnly(v.selected); // 改名後代號會變
            return v ? null : error || "還在寫入上一項修改，請再試一次。";
          }} />
        </Beside>
      )}

      {pop && edit && <Popup key={`${pop.type}:${"from" in pop ? pop.from : ""}`} x={pop.x} y={pop.y} title={TITLE[pop.type]} onClose={() => setPop(null)}>
        {pop.type === "kind" && <KindPick from={nameOf(pop.from)} to={nameOf(pop.to)} kinds={relationKinds(a, pop.from, pop.to)} swap={relationKinds(a, pop.to, pop.from).length > 0}
          onSwap={() => setPop({ ...pop, from: pop.to, to: pop.from })} onPick={(kind) => choose(kind, pop.from, pop.to, pop.x, pop.y)} />}
        {pop.type === "use" && <>
          <p className="caption">{nameOf(pop.from)} → {nameOf(pop.to)}：同一個定義有多個使用，請選要連哪一個。</p>
          {pop.choices.map((c) => <button key={`${c.from}:${c.to}`} type="button" className="ld-pick" disabled={busy} onClick={() => void create(pop.kind, c)}><b>{useName(byId, c.from)} → {useName(byId, c.to)}</b></button>)}
        </>}
        {pop.type === "list" && <ListPick a={view} from={byId.get(pop.from)} ok={(id) => can(pop.from, id)} meta={p.meta} where={(id) => (nodeOf.has(id) ? "在這張圖上" : viewName(P.home(id)))} onPick={(id) => connect(pop.from, id, pop.x, pop.y)} />}
        {pop.type === "delete" && <DeleteAsk p={p} ids={pop.ids} edge={pop.edge} say={pop.edge ? REL_KIND.get(pop.edge.kind)?.say(nameOf(pop.edge.source), nameOf(pop.edge.target)) ?? "" : ""} busy={busy} onOk={() => void doDelete(pop.ids, pop.edge)} />}
        {pop.type === "packages" && <Packages list={a.elements.filter((e) => isUserPackage(e, catPkgs))} count={(id) => a.elements.filter((e) => e.owner === id).length} busy={busy} picked={picked.length} movable={movable.length === picked.length && picked.length > 0} out={inPkg.length > 0}
          onMove={(to) => move({ packageId: to }, "已搬到套件。")} onOut={() => move({ ids: inPkg, packageId: null }, "已移出套件。")}
          onDelete={async (id) => (await run(() => api(`/projects/${pid}/elements/delete`, "POST", { ids: [id] }), "已刪除空的套件。")).error}
          onCreate={async (name) => (picked.length ? move({ newPackage: name }, `已建立套件「${name}」，並把選取的元素搬進去。`) : (await run(() => api(`/projects/${pid}/packages`, "POST", { name }), `已建立套件「${name}」。`)).error)} />}
        {pop.type === "comment" && <CommentAsk target={one && one.kind !== "Comment" ? one : null} layer={owner ? byId.get(owner) ?? null : null} busy={busy} onSave={async (aboutId, text) => {
          const { v, error } = await run(() => api(`/projects/${pid}/comments`, "POST", { aboutId, text }), "已新增註解。");
          if (v) { setPop(null); if (v.created) { reveal.current = v.created; near.current = false; pickOnly(v.created); } }
          return error;
        }} />}
      </Popup>}
    </>
  );
}

const TITLE: Record<Pop["type"], string> = { kind: "選擇關係類型", use: "選擇零件", list: "從清單選", delete: "確認刪除", packages: "套件", comment: "新增註解" };
const under = (el: globalThis.Element) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
/** 零件的使用：寫出它在哪裡 */
const useName = (byId: Map<string, Element>, id: string) => { const e = byId.get(id), o = byId.get(e?.owner ?? ""); return e ? `${e.name}${isPart(byId, e) ? `（在 ${o!.name} 裡）` : ""}` : id; };
/** 寫在定義裡的零件。套件裡的 part（例如利害關係人）是一般元素 */
const isPart = (byId: Map<string, Element>, e: Element) => e.kind === "PartUsage" && /Definition$/.test(byId.get(e.owner ?? "")?.kind ?? "");

/** 就地改名：Enter 儲存、Esc 取消；中文輸入法組字中的 Enter 不送出。失敗時保留輸入的內容並說明原因 */
function Rename({ el, onSave, onClose }: { el: Element; onSave: (text: string) => Promise<string | null>; onClose: () => void }) {
  const first = el.kind === "Comment" ? el.doc : el.name;
  const [text, setText] = useState(first), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const over = useRef(false), ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); ref.current?.select(); }, []);
  const close = () => { over.current = true; onClose(); };
  const save = async () => {
    if (over.current || busy) return;
    const t = text.trim();
    if (!t || t === first) { close(); return; }
    setBusy(true);
    const bad = await onSave(t);
    if (bad === null) close(); else { setBusy(false); setError(bad); }
  };
  return (
    <div className="ld-rename">
      <input ref={ref} value={text} maxLength={el.kind === "Comment" ? 500 : 120} aria-label={el.kind === "Comment" ? "註解的內容" : "新名稱"} disabled={busy} onChange={(e) => { setText(e.target.value); setError(""); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); void save(); } else if (e.key === "Escape") { e.preventDefault(); close(); }
        }} onBlur={() => { if (!error) void save(); }} />
      {error && <p className="caption" role="alert">{error}</p>}
    </div>
  );
}

function KindPick({ from, to, kinds, swap, onSwap, onPick }: { from: string; to: string; kinds: string[]; swap: boolean; onSwap: () => void; onPick: (kind: string) => void }) {
  return <>
    <p className="caption">{from} → {to}</p>
    {kinds.map((x) => { const r = REL_KIND.get(x)!; return <button key={x} type="button" className="ld-pick" onClick={() => onPick(x)}><b>{r.zh}</b>（{r.en}）<small>{r.say(from, to)}</small></button>; })}
    {!kinds.length && <p className="caption">這個方向沒有可以新增的關係。</p>}
    {swap && <button type="button" className="tbtn" onClick={onSwap}>⇄ 對調起點和終點</button>}
  </>;
}

/** 從清單選對象：全部的模型元素，包含不在這張圖上的；只列可以連的 */
function ListPick({ a, from, ok, meta, where, onPick }: { a: View; from: Element | undefined; ok: (id: string) => boolean; meta: PageProps["meta"]; where: (id: string) => string; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const all = useMemo(() => { const own = new Map(a.analysis.elements.map((e) => [e.id, e]));
    return a.analysis.elements.filter((e) => (e.category || own.get(e.owner ?? "")?.category === "DesignAlternative" || /^Requirement/.test(e.kind)) && /(Usage|Definition)$/.test(e.kind) && !/^(Reference|Port|Attribute)/.test(e.kind) && ok(e.id)); }, [a]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map(a.analysis.elements.map((e) => [e.id, e])), [a]);
  const s = q.trim().toLowerCase(), hits = all.filter((e) => !s || label(e).toLowerCase().includes(s));
  return <>
    <p className="caption">從「{from ? label(from) : ""}」連到：</p>
    <input className="input" placeholder="搜尋名稱或編號" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋對象" />
    {hits.slice(0, 200).map((e) => <button key={e.id} type="button" className="ld-pick" onClick={() => onPick(e.id)}>{isPart(byId, e) ? useName(byId, e.id) : label(e)}<small>{meta.categories.find((c) => c.id === e.category)?.zh ?? ""}{isPart(byId, e) ? "・零件" : `・${where(e.id)}`}</small></button>)}
    {!hits.length && <p className="caption">沒有可以連的對象。</p>}
    {hits.length > 200 && <p className="caption">還有 {hits.length - 200} 個，請輸入名稱縮小範圍。</p>}
  </>;
}

function DeleteAsk({ p, ids, edge, say, busy, onOk }: { p: PageProps; ids: string[]; edge: GEdge | null; say: string; busy: boolean; onOk: () => void }) {
  const d = useDeletePreview(p.id, ids, p.view), only = !!edge && !ids.length;
  const el = ids.length === 1 && !edge ? p.view.analysis.elements.find((e) => e.id === ids[0]) : undefined;
  return <>
    <p className="body">{edge ? `刪除這條關係？${say}` : el ? `刪除${el.kind === "Comment" ? "這則註解" : `「${label(el)}」`}？` : `刪除這 ${ids.length} 個項目？`}</p>
    {!only && <DeletePreview preview={d.preview} error={d.error} meta={p.meta} />}
    {(only || d.ready) && <div style={{ marginTop: 12 }}><button type="button" className="btn danger" disabled={busy} onClick={onOk}>{busy ? "刪除中" : "確定刪除"}</button></div>}
  </>;
}

function Packages({ list, count, picked, movable, out, busy, onMove, onOut, onDelete, onCreate }: {
  list: Element[]; count: (id: string) => number; picked: number; movable: boolean; out: boolean; busy: boolean;
  onMove: (id: string) => Promise<string>; onOut: () => Promise<string>; onDelete: (id: string) => Promise<string>; onCreate: (name: string) => Promise<string>;
}) {
  const [name, setName] = useState(""), [error, setError] = useState("");
  const go = async (f: () => Promise<string>) => { setError(""); const e = await f(); setError(e); return !e; };
  return <>
    <p className="caption">{!picked ? "先選取元素，才能搬進套件。也可以先建立空的套件。" : movable ? `已選 ${picked} 個元素，選一個套件搬進去。` : "選取的項目裡有註解，或是寫在別的元素裡面的，不能單獨搬進套件。"}</p>
    {list.map((x) => { const n = count(x.id); return (
      <div className="rel" key={x.id}><span className="rn">{x.name}（{n}）</span>
        <button type="button" className="tbtn" disabled={busy || !movable} onClick={() => void go(() => onMove(x.id))}>搬進去</button>
        <button type="button" className="tbtn danger" disabled={busy || n > 0} title={n ? "裡面還有項目，要先移出" : "刪除這個空的套件"} onClick={() => void go(() => onDelete(x.id))}>刪除</button>
      </div>); })}
    {!list.length && <p className="caption">還沒有自己建立的套件。</p>}
    <button type="button" className="tbtn" disabled={busy || !out} onClick={() => void go(onOut)}>移出套件</button>
    <form onSubmit={async (e) => { e.preventDefault(); if (name.trim() && await go(() => onCreate(name.trim()))) setName(""); }}>
      <label className="field"><span className="label">新套件名稱</span><input className="input" value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} /></label>
      <button className="tbtn primary" disabled={busy || !name.trim() || (picked > 0 && !movable)}>＋ 建立{picked && movable ? "並搬進去" : ""}</button>
    </form>
    {error && <p className="msg" role="alert"><span className="tag danger">ERR</span><span>{error}</span></p>}
  </>;
}

/** 註解可以寫給選取的元素，或寫給這一層對應的系統／次系統／元件。第 1、2 層和模型地圖在模型裡沒有對應的元素，只能寫給元素 */
function CommentAsk({ target, layer, busy, onSave }: { target: Element | null; layer: Element | null; busy: boolean; onSave: (aboutId: string, text: string) => Promise<string> }) {
  const opts = [...(target ? [[target.id, `元素：${label(target)}`]] : []), ...(layer && layer.id !== target?.id ? [[layer.id, `目前這一層：${label(layer)}`]] : [])];
  const [about, setAbout] = useState(opts[0]?.[0] ?? ""), [text, setText] = useState(""), [error, setError] = useState("");
  if (!opts.length) return <p className="caption">這一層在模型裡沒有對應的元素，沒辦法寫給整層。請先在圖上選取一個元素，再新增註解。</p>;
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (text.trim()) setError(await onSave(about, text.trim())); }}>
      <label className="field"><span className="label">寫給</span><select className="input" value={about} onChange={(e) => setAbout(e.target.value)}>{opts.map(([v, zh]) => <option key={v} value={v}>{zh}</option>)}</select></label>
      <label className="field"><span className="label">內容</span><textarea className="input" rows={3} maxLength={500} required value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button className="tbtn primary" disabled={busy || !text.trim()}>＋ 新增註解</button>
      <p className="caption">會寫成 SysML 的 comment，存進模型。</p>
      {error && <p className="msg" role="alert"><span className="tag danger">ERR</span><span>{error}</span></p>}
    </form>
  );
}
