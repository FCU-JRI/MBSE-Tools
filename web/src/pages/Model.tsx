// 模型：預設打開「模型地圖」，點框上的「打開下一層」進到那一層。左欄是產品架構樹與自訂圖，右欄編輯，原始碼收成下方抽屜。
// 中間是畫布（Diagram.tsx）：層級圖的內容由 model/canvas.ts 轉成畫布的資料，自動排版只決定框一開始的位置，之後可以拖曳並存檔。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { api } from "../api.ts";
import type { Diagrams, View } from "../api.ts";
import { diagramsOf } from "../model.ts";
import type { DiagramDef } from "../model.ts";
import { Diagram } from "../Diagram.tsx";
import type { DiagramHandle } from "../Diagram.tsx";
import { SourceTab } from "../SourceTab.tsx";
import { Columns, SelectionPane } from "../layout.tsx";
import type { PageProps, TableGroup } from "../workspace.ts";
import { buildModel, viewKeyOfPart } from "./model/views.ts";
import type { Model } from "./model/views.ts";
import { specFor, viewStats } from "./model/layout.ts";
import type { Add, Go, Live } from "./model/layout.ts";
import { fwOf } from "../Process.tsx";
import { layerDef } from "./model/canvas.ts";
import { diagramLayer, fileLayers, layerTools } from "./model/framework.ts";
import { chartsOf, defaultParent, drawn, placing, REST, specRest, withExtras } from "./model/place.ts";
import { diagramCss, SCREEN } from "./model/svgString.ts";
import { useDiagrams } from "./model/useDiagrams.ts";
import { ProductTree } from "./model/ProductTree.tsx";
import { LayerTree } from "./model/LayerTree.tsx";
import type { ListSpec } from "./model/LayerTree.tsx";
import { CategoryList } from "./model/CategoryList.tsx";
import { ElementPage } from "./model/ElementPage.tsx";
import "./model.css";

/** spot.diagramId：map＝模型地圖、L1／L2／p:<零件定義 id>＝那一層、rest＝還沒歸到任何一層、custom:…＝自訂圖、e:<元素 id>＝元素說明頁。其他（舊版的圖代號）一律回到模型地圖。 */
function current(M: Model, k: string, custom: Diagrams["custom"] | null): string {
  if (k === "map" || k === REST || M.V.has(k)) return k;
  if (k.startsWith("e:") && M.U.has(k.slice(2))) return k;
  if (k.startsWith("custom:") && (!custom || custom.some((c) => c.id === k))) return k;
  return "map";
}
const LAYER_CSS = diagramCss(SCREEN);

export function ModelPage(p: PageProps) {
  const { id, view, meta, readOnly } = p;
  const M = useMemo(() => buildModel(view), [view]);
  const P = useMemo(() => placing(view, M, meta.categories.map((c) => c.id)), [view, M, meta]);
  const { extra, ready, save: saveExtra, adopt } = useDiagrams(id, readOnly, view.analysis, p.onNotice);
  const k = current(M, p.spot.diagramId, ready ? extra.custom : null);
  // 左欄點了某層的類別：中間改列出這個類別的元素；換圖就回到圖
  const [listCat, setListCat] = useState<ListSpec | null>(null);
  const open = useCallback((to: string) => { setListCat(null); p.setSpot({ diagramId: to }); }, [p.setSpot]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedId = p.sel?.type === "element" ? p.sel.id : null;
  const source = p.spot.source;
  const [busy, setBusy] = useState(false);
  // 迴圈下半排的真值（E 包）：計算引擎的質量預算與需求判定、版本紀錄；模型一變就重抓。抓不到時圖照樣畫，只用模型值。
  const [live, setLive] = useState<Live | null>(null);
  /** 抓過一次了：有真值的框和沒有的不一樣，第一次要等抓完才排位置 */
  const [asked, setAsked] = useState(false);
  const fmeaThreshold = fwOf(view)?.settings.fmeaThreshold ?? null;
  useEffect(() => {
    let off = false;
    if (!view.analysis.ok) { setLive(null); setAsked(true); return; }
    Promise.all([
      api<{ rows: Live["budget"] }>(`/projects/${id}/calc/budget`).then((r) => r.rows ?? []).catch(() => []),
      api<{ rows: Live["verdicts"] }>(`/projects/${id}/calc/verdicts`).then((r) => r.rows ?? []).catch(() => []),
      api<{ iterations: Live["iterations"] }>(`/projects/${id}/iterations`).then((r) => r.iterations ?? []).catch(() => []),
    ]).then(([budget, verdicts, iterations]) => { if (!off) { setLive({ budget, verdicts, iterations, fmeaThreshold }); setAsked(true); } });
    return () => { off = true; };
  }, [id, view, fmeaThreshold]);

  const onGo = (to: unknown) => {
    const g = to as Go;
    if ("view" in g) open(g.view);
    else if ("table" in g) p.go("tables", g.table as TableGroup);
    else p.setSel({ type: "element", id: g.el });
  };
  // 左欄搜尋點到元素：層級圖有的打開說明頁；其他的打開它所在的那張圖。共用元件庫的只在右欄打開
  const openElement = (eid: string) => {
    p.setSel({ type: "element", id: eid });
    if (M.U.has(eid)) open(`e:${eid}`); else if (P.items.some((e) => e.id === eid)) open(P.home(eid));
  };
  /** 伺服器一起回傳自訂圖與標註時（搬移、復原），直接用它的 */
  const changed = (v: View) => { const d = (v as View & { diagrams?: Diagrams }).diagrams; if (d) adopt(d); p.setView(v); p.onNotice(""); };

  // 復原、重做（MOD-13）：在圖上由畫布處理（位置要一起換回來）；元素說明頁和類別列表沒有畫布，才由這裡處理
  const handle = useRef<DiagramHandle | null>(null);
  const chart = !k.startsWith("e:") && !listCat;
  const step = async (dir: "undo" | "redo") => {
    if (readOnly || busy || !view.history?.[dir]) return;
    if (chart) { await handle.current?.step(dir); return; }
    setBusy(true);
    try { changed(await api<View>(`/projects/${id}/${dir}`, "POST", {})); } catch (e) { p.onNotice((e as Error).message); } finally { setBusy(false); }
  };
  const stepRef = useRef(step); stepRef.current = step;
  useEffect(() => {
    if (chart) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable],.cm-editor")) return;
      const key = e.key.toLowerCase(), dir = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null;
      if (!dir) return;
      e.preventDefault(); stepRef.current(dir);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chart]);

  // 剛建好的自訂圖：直接跳出「選要放進來的項目」
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const addDiagram = (title: string) => {
    const did = `custom:${Date.now().toString(36)}`;
    setJustCreated(did);
    saveExtra({ ...extra, custom: [...extra.custom, { id: did, title: title.trim().slice(0, 60) || "自訂圖", members: [] }] });
    open(did);
  };

  const title = k === "map" ? "模型地圖" : k === REST ? "還沒歸到任何一層" : M.V.get(k)?.title ?? "";
  const spec = useMemo(() => {
    if (k === REST) return specRest(M, P);
    const base = specFor(M, k, live);
    return base && withExtras(base, M, P, k);
  }, [M, P, k, live]);
  const layered = useMemo(() => (spec ? layerDef(view, M, P, k, spec, title) : null), [view, M, P, k, spec, title]);
  const customDef = useMemo(() => diagramsOf(view.analysis, extra).find((d) => d.id === k), [view.analysis, extra.custom, k]); // eslint-disable-line react-hooks/exhaustive-deps
  const def: DiagramDef | undefined = layered ?? customDef;

  // 工具箱依框架（MOD-14）：層級圖列那一層需要的元素與關係；模型地圖、還沒歸層和自訂圖照原本的規則判斷在哪一層
  const now = fwOf(view)?.layers.find((l) => !l.passed)?.id ?? fileLayers()[0]?.id ?? null;
  const toolLayer = fileLayers().find((l) => l.order === M.V.get(k)?.layer)?.id ?? diagramLayer(null, k === "map" ? ["System", "Subsystem", "Component"] : [], now);
  const tools = useMemo(() => (toolLayer ? { layerZh: fileLayers().find((l) => l.id === toolLayer)?.zh ?? "", ...layerTools(toolLayer) } : undefined), [toolLayer]);

  // 新增後一定找得到：不在目前這張層級圖，就切換到它所在的圖並說明原因
  const [said, setSaid] = useState<{ text: string; k: string } | null>(null);
  const viewName = (x: string) => (x === "map" ? "模型地圖" : x === REST ? "還沒歸到任何一層" : M.V.get(x)?.title ?? x);
  const locate = (eid: string) => {
    const e = view.analysis.elements.find((x) => x.id === eid);
    if (!e || !spec || listCat || drawn(spec).has(eid)) return; // 在類別列表裡新增的留在列表
    const loose = M.V.has(viewKeyOfPart(eid)) && !M.U.get(eid)?.parent; // 有自己的層級圖、但還沒放進系統：在模型地圖最下面
    const to = loose ? "map" : P.home(eid);
    if (to === k) return;
    setSaid({ k: to, text: to === REST ? `已新增「${e.name}」。現在還看不出它屬於哪一層，先放在「還沒歸到任何一層」；連上關係（例如滿足、追溯）之後會自動歸到那一層。`
      : to === "map" ? `已新增「${e.name}」。${M.systems.some((s) => s.id === eid) ? "系統列在模型地圖。" : "它還沒放進任何系統，列在模型地圖最下面；用「組成」把它放進系統。"}`
      : `已新增「${e.name}」。依模型裡的關係與類別，它屬於「${viewName(to)}」，所以切換到那張圖。` });
    open(to);
  };
  // 右欄的新增表單建好後會選取新元素：和打開表單時的元素比對，才知道是剛新增的
  const before = useRef<Set<string> | null>(null), prev = useRef(p.sel);
  useEffect(() => {
    const was = prev.current, sel = p.sel;
    prev.current = sel;
    if (sel?.type === "new") { if (was?.type !== "new") before.current = new Set(view.analysis.elements.map((e) => e.id)); return; }
    const old = before.current;
    before.current = null;
    if (was?.type === "new" && sel?.type === "element" && old && !old.has(sel.id)) locate(sel.id);
  }, [p.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  // 右欄的新增表單也用同一個預設上層（表單上可以改）
  const page: PageProps = { ...p, setView: changed, setSel: (s) => p.setSel(s?.type === "new" && !s.parentId ? { ...s, parentId: defaultParent(view, k, s.category) } : s) };

  // 區帶是背景、不能點，原本區帶右上角的「＋ 新增」放在畫布上方（MOD-40）
  const adds = [...new Map((spec?.zones ?? []).flatMap((z) => z.add ?? []).map((x) => [x.category, x])).values()];

  // 可以打開的圖：名稱列的「切換圖」和左欄「全部（依類型）」共用
  const charts = useMemo(() => chartsOf(M, extra.custom), [M, extra.custom]);
  const selectElement = (eid: string) => p.setSel({ type: "element", id: eid }), newOf = (c: string) => page.setSel({ type: "new", category: c, parentId: null });
  const left = <ProductTree view={view} meta={meta} M={M} current={k} rest={P.rest} custom={extra.custom} onView={open} onElement={openElement} onAddDiagram={readOnly ? undefined : addDiagram}>
    <LayerTree view={view} meta={meta} diagrams={charts} diagramId={k} selectedId={selectedId} listCat={listCat} onDiagram={open} onList={setListCat} onCategory={newOf} onElement={selectElement} />
  </ProductTree>;
  return (
    <Columns left={left} right={p.sel ? <SelectionPane {...page} /> : undefined}>
      <div className="model-bar">
        <div className="model-where">
        <Crumbs M={M} k={k} custom={customDef?.title} onView={open} />
        <select className="input model-pick" value={charts.some((c) => c.id === k) ? k : ""} onChange={(e) => open(e.target.value)} aria-label="切換圖" title="切換圖">
          {!charts.some((c) => c.id === k) && <option value="" disabled>元素說明頁</option>}
          {charts.map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}</option>)}
        </select>
        {listCat && <span className="tag">列表中</span>}
        </div>
        <span className="grow" />
        {selectedId && M.U.has(selectedId) && !k.startsWith("e:") && <button className="tbtn" onClick={() => open(`e:${selectedId}`)} title="這個元素的為什麼、判定條件、欄位與被誰引用">說明頁 →</button>}
        {!readOnly && <>
          <button className="tbtn" disabled={busy || !view.history?.undo} onClick={() => step("undo")} title="回到上一步（對模型的修改），Ctrl+Z">↶ 復原</button>
          <button className="tbtn" disabled={busy || !view.history?.redo} onClick={() => step("redo")} title="把剛才復原的那一步做回來，Ctrl+Y">↷ 重做</button>
        </>}
        {def && !listCat && <ExportMenu handle={handle} />}
        <button className="tbtn" aria-pressed={source} onClick={() => p.setSpot({ source: !source })} title="SysML v2 文字原始碼">{"</>"} 原始碼</button>
      </div>
      <div className={`model-main ${source ? "with-source" : ""}`}>
        {listCat
          ? <CategoryList key={`${listCat.layer}:${listCat.category}`} view={view} meta={meta} spec={listCat} selectedId={selectedId} readOnly={readOnly} onElement={selectElement} onNew={newOf} onClose={() => setListCat(null)} onChanged={changed} />
          : !chart ? <div className="ld-scroll"><ElementPage M={M} id={k.slice(2)} onElement={openElement} onView={open} /></div>
          : !def || !ready || !asked ? <p className="body muted ld-wait">載入中</p>
          : <div className="ld-page">
              <style>{LAYER_CSS}</style>
              {layered && <About title={title} text={note(M, k)} adds={readOnly ? [] : adds} onAdd={(c) => page.setSel({ type: "new", category: c, parentId: null })} />}
              {said?.k === k && <div className="ld-said" role="status"><p className="caption">{said.text}</p><button className="tbtn" onClick={() => setSaid(null)}>知道了</button></div>}
              <Diagram key={layered ? k : "custom"} readOnly={readOnly} view={view} meta={meta} def={def} extra={extra} pickOnOpen={def.id === justCreated} onPicked={() => setJustCreated(null)} onExtra={saveExtra} selectedId={selectedId}
                onSelectElement={(eid) => p.setSel(eid ? { type: "element", id: eid } : null)} onSelectEdge={(e) => e && p.setSel({ type: "edge", edge: e.rel ?? e })} onNew={(c, parentId) => p.setSel({ type: "new", category: c, parentId })} onGo={onGo}
                onChanged={changed} onError={p.onNotice} handle={handle} framework={tools} />
            </div>}
      </div>
      {source && (
        <div className="source-drawer" role="region" aria-label="原始碼">
          <div className="tbtn-row source-drawer-head"><span className="grow" /><button className="tbtn" onClick={() => p.setSpot({ source: false })} aria-label="收起原始碼">收起 ▾</button></div>
          <div className="source-drawer-body"><SourceTab id={id} onSaved={p.reload} readOnly={readOnly} /></div>
        </div>
      )}
    </Columns>
  );
}

/** 畫布上方一列：標題、「＋ 新增」，以及可以收合的說明與圖例（收合狀態記在瀏覽器；窄畫面一開始先收合，把空間留給圖） */
function About({ title, text, adds, onAdd }: { title: string; text: string; adds: Add[]; onAdd: (category: string) => void }) {
  const [open, setOpen] = useState(() => { try { const v = localStorage.getItem("jri.layerAbout"); return v ? v === "open" : !matchMedia("(max-width: 860px)").matches; } catch { return true; } });
  const toggle = () => setOpen((o) => { try { localStorage.setItem("jri.layerAbout", o ? "closed" : "open"); } catch { /* 只在本次有效 */ } return !o; });
  return (
    <div className="ld-about">
      <div className="ld-about-head"><h2 className="heading ld-title">{title}</h2>{adds.map((x) => <button key={x.category} type="button" className="tbtn" aria-label={`新增${x.label}`} onClick={() => onAdd(x.category)}>＋ {x.label}</button>)}<button type="button" className="tbtn" aria-expanded={open} onClick={toggle}>{open ? "收合說明與圖例 ▴" : "說明與圖例 ▾"}</button></div>
      {open && <><p className="body muted ld-note">{text}</p><Legend /></>}
    </div>
  );
}

/** 麵包屑：從「模型地圖」開始 */
function Crumbs({ M, k, custom, onView }: { M: Model; k: string; custom?: string; onView: (k: string) => void }) {
  const el = k.startsWith("e:") ? M.U.get(k.slice(2)) : undefined;
  const vk = el ? M.where(el.id) : k === "map" || k === REST ? null : k;
  const chain: { k: string; short: string }[] = [];
  for (let v = vk ? M.V.get(vk) : undefined; v; v = v.parent ? M.V.get(v.parent) : undefined) chain.unshift({ k: v.k, short: v.short });
  const items = [{ k: "map", short: "模型地圖" }, ...(custom ? [{ k, short: custom }] : k === REST ? [{ k: REST, short: "還沒歸到任何一層" }] : chain)];
  return (
    <nav className="ld-crumb" aria-label="目前位置">
      {items.map((c, i) => {
        const last = i === items.length - 1 && !el;
        return <span key={c.k}>{i > 0 && <span className="faint"> › </span>}{last ? <span aria-current="page">{c.short}</span> : <button type="button" className="tbtn" title={c.short} onClick={() => onView(c.k)}>{c.short}</button>}</span>;
      })}
      {el && <><span className="faint"> › </span><span aria-current="page">{el.sn || el.name}</span></>}
    </nav>
  );
}

function note(M: Model, k: string): string {
  if (k === "map") return "整個模型依產品架構展開：上兩列是任務定義與任務剖面，下面是系統、次系統、元件。每個框標出該層需求數、待驗證數、決策狀態與質量配額。點框在右欄編輯；框上的「打開下一層」進到那一層，左欄的樹也可以。";
  if (k === REST) return "這裡列出還看不出屬於哪一層的元素和註解。連上關係（例如滿足、追溯、組成）之後，會自動歸到那一層。";
  if (k === "L1") return "從需求書萃取利害關係人與關注，經使用情境、需要、目標、MOE，推到任務需求（雙線框，交給第 2 層）。細線是追溯關係。點框在右欄編輯。";
  if (k === "L2") return "剖面本身就是設計：候選剖面進方案比較與風險，風險回頭修正方案（點劃線），決策放行後才展開成節點與模式。每個節點「要做到什麼」交給第 3 層寫系統需求。";
  const v = M.V.get(k)!, s = viewStats(M, k), drill = (M.U.get(v.owner ?? "")?.kids ?? []).some((c) => M.V.has(`p:${c}`));
  return `點線框是上一層給的配額與需求。本層 ${s.reqs} 條需求（${s.pend} 條待驗證）${s.hold.length ? `，決策 ${s.hold.map((d) => d.sn || d.name).join("、")} 喊卡中` : ""}。點框在右欄編輯${drill ? "；零件框上的「打開下一層」進到那一層" : ""}；〔表〕框跳到對應的表。`;
}

function Legend() {
  return (
    <div className="ld-legend caption">
      <span><i className="sw sw-in" />點線框：上一層給的</span><span><i className="sw" />實線框：本層建構</span><span><i className="sw sw-out" />雙線框：往下一層交</span>
      <span><i className="sw sw-table" />虛線框：〔表〕工具產生</span><span><i className="sw sw-hi" />粗線：這一輪改到的零件</span>
      <span>直角＝定義</span><span>圓角＝使用</span><span>實線箭頭＝先後</span><span>虛線箭頭＝相依</span><span>點劃線箭頭＝風險回頭修正</span><span>◆＝組成</span><span>□─□＝有方向的介面</span><span>淡線＝其他關係</span><span>細線外框＝區帶，跟著裡面的框移動</span>
    </div>
  );
}

/** 名稱列的「匯出 ▾」：SVG／PNG；有草稿標註時可選要不要一起匯出（偏好存在瀏覽器）。 */
function ExportMenu({ handle }: { handle: RefObject<DiagramHandle | null> }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => { try { return !!JSON.parse(localStorage.getItem("jri.export") ?? "{}").draft; } catch { return false; } });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const run = (kind: "svg" | "png") => { setOpen(false); handle.current?.exportAs(kind, draft); };
  const toggleDraft = () => setDraft((v) => { try { localStorage.setItem("jri.export", JSON.stringify({ draft: !v })); } catch { /* 只在本次有效 */ } return !v; });
  return (
    <div className="export-menu" ref={ref}>
      <button className="tbtn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="把這張圖匯出成檔案，放進審查報告">匯出 ▾</button>
      {open && (
        <div className="ctx-menu" role="menu">
          <button role="menuitem" onClick={() => run("svg")}>SVG（向量，可縮放）</button>
          <button role="menuitem" onClick={() => run("png")}>PNG（圖片）</button>
          {(handle.current?.notes ?? 0) > 0 && <label className="caption export-draft"><input type="checkbox" checked={draft} onChange={toggleDraft} /> 含草稿標註</label>}
        </div>
      )}
    </div>
  );
}
