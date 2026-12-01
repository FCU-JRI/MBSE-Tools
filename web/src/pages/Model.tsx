// 模型（C＋D，照框架示意重做）：預設打開「模型地圖」，一層一列；點兩下框打開那一層的層級圖。
// 左欄是產品架構樹，中間是固定區帶、自動排版的層級圖或元素說明頁，右欄編輯，原始碼收成下方抽屜。
// 圖上編輯（工具列、選取、拉線、改名、刪除…）在 LayerEditor；位置自動排版，不能拖拉。名稱列「匯出 ▾」匯出目前這張層級圖（SVG／PNG）。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.ts";
import type { View } from "../api.ts";
import { SourceTab } from "../SourceTab.tsx";
import { Columns, SelectionPane } from "../layout.tsx";
import type { PageProps } from "../workspace.ts";
import { downloadPng, downloadSvg } from "../download.ts";
import { buildModel } from "./model/views.ts";
import type { Model } from "./model/views.ts";
import { specFor, viewStats } from "./model/layout.ts";
import type { Live, Spec } from "./model/layout.ts";
import { LayerEditor } from "./model/LayerEditor.tsx";
import { withRelations } from "./model/lines.ts";
import { newDefaults, placing, REST, specRest, withExtras } from "./model/place.ts";
import { fwOf } from "../Process.tsx";
import { specToSvg } from "./model/svgString.ts";
import { ProductTree } from "./model/ProductTree.tsx";
import { ElementPage } from "./model/ElementPage.tsx";
import "./model.css";

/** spot.diagramId：map＝模型地圖、rest＝還沒歸到任何一層、L1／L2／p:<零件定義 id>＝那一層、e:<元素 id>＝元素說明頁。其他（舊版的圖代號）一律回到模型地圖。 */
function current(M: Model, k: string): string {
  if (k === "map" || k === REST || M.V.has(k)) return k;
  if (k.startsWith("e:") && M.U.has(k.slice(2))) return k;
  return "map";
}

export function ModelPage(p: PageProps) {
  const { id, view, readOnly } = p;
  const M = useMemo(() => buildModel(view), [view]);
  const P = useMemo(() => placing(view, M, p.meta.categories.map((c) => c.id)), [view, M, p.meta]);
  const k = current(M, p.spot.diagramId);
  const open = useCallback((to: string) => p.setSpot({ diagramId: to }), [p.setSpot]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedId = p.sel?.type === "element" ? p.sel.id : null;
  const source = p.spot.source;
  const [busy, setBusy] = useState(false);
  // 迴圈下半排的真值（E 包）：計算引擎的質量預算與需求判定、版本紀錄；模型一變就重抓。抓不到時圖照樣畫，只用模型值。
  const [live, setLive] = useState<Live | null>(null);
  const fmeaThreshold = fwOf(view)?.settings.fmeaThreshold ?? null;
  useEffect(() => {
    let off = false;
    if (!view.analysis.ok) { setLive(null); return; }
    Promise.all([
      api<{ rows: Live["budget"] }>(`/projects/${id}/calc/budget`).then((r) => r.rows ?? []).catch(() => []),
      api<{ rows: Live["verdicts"] }>(`/projects/${id}/calc/verdicts`).then((r) => r.rows ?? []).catch(() => []),
      api<{ iterations: Live["iterations"] }>(`/projects/${id}/iterations`).then((r) => r.iterations ?? []).catch(() => []),
    ]).then(([budget, verdicts, iterations]) => { if (!off) setLive({ budget, verdicts, iterations, fmeaThreshold }); });
    return () => { off = true; };
  }, [id, view, fmeaThreshold]);

  // 右欄的新增表單也預設放在目前的層（沒有指定過的才補）
  const page: PageProps = { ...p, setSel: (s) => p.setSel(s?.type === "new" && s.view === undefined && !s.parentId ? { ...s, view: k, ...newDefaults(view, M, k, s.category) } : s) };
  const openElement = (eid: string) => { p.setSel({ type: "element", id: eid }); open(`e:${eid}`); };

  // 復原、重做（MOD-13）：名稱列的按鈕與 Ctrl+Z／Ctrl+Y
  const step = async (dir: "undo" | "redo") => {
    if (readOnly || busy || !view.history?.[dir]) return;
    setBusy(true);
    try { p.setView(await api<View>(`/projects/${id}/${dir}`, "POST", {})); p.onNotice(""); } catch (e) { p.onNotice((e as Error).message); } finally { setBusy(false); }
  };
  const stepRef = useRef(step); stepRef.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable],.cm-editor")) return;
      const key = e.key.toLowerCase(), dir = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null;
      if (!dir) return;
      e.preventDefault(); stepRef.current(dir);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const spec = useMemo(() => {
    if (k.startsWith("e:")) return null;
    if (k === REST) return specRest(M, P);
    const base = specFor(M, k, live);
    return base && withExtras(base, M, P, k);
  }, [M, P, k, live]);
  const title = k === "map" ? "模型地圖" : k === REST ? "還沒歸到任何一層" : k.startsWith("e:") ? M.U.get(k.slice(2))?.name ?? "" : M.V.get(k)?.title ?? "";
  const left = <ProductTree M={M} current={k} rest={P.rest} onView={open} onElement={openElement} />;
  return (
    <Columns left={left} right={p.sel ? <SelectionPane {...page} /> : undefined}>
      <div className="model-bar">
        <Crumbs M={M} k={k} onView={open} />
        <span className="grow" />
        {selectedId && M.U.has(selectedId) && !k.startsWith("e:") && <button className="tbtn" onClick={() => open(`e:${selectedId}`)} title="這個元素的為什麼、判定條件、欄位與被誰引用">說明頁 →</button>}
        {!readOnly && <>
          <button className="tbtn" disabled={busy || !view.history?.undo} onClick={() => step("undo")} title="回到上一步（對模型的修改），Ctrl+Z">↶ 復原</button>
          <button className="tbtn" disabled={busy || !view.history?.redo} onClick={() => step("redo")} title="把剛才復原的那一步做回來，Ctrl+Y">↷ 重做</button>
        </>}
        {spec && <ExportMenu spec={() => withRelations(spec, view.analysis)} name={title} />}
        <button className="tbtn" aria-pressed={source} onClick={() => p.setSpot({ source: !source })} title="SysML v2 文字原始碼">{"</>"} 原始碼</button>
      </div>
      <div className={`model-main ${source ? "with-source" : ""}`}>
        {spec
          ? <LayerEditor p={page} M={M} P={P} k={k} spec={spec} onOpen={open} onStep={step} stepping={busy}>
              <h2 className="heading ld-title">{title}</h2>
              <p className="body muted ld-note">{note(M, k)}</p>
              <Legend />
            </LayerEditor>
          : <div className="ld-scroll"><ElementPage M={M} id={k.slice(2)} onElement={openElement} onView={open} /></div>}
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

/** 麵包屑：從「模型地圖」開始 */
function Crumbs({ M, k, onView }: { M: Model; k: string; onView: (k: string) => void }) {
  const el = k.startsWith("e:") ? M.U.get(k.slice(2)) : undefined;
  const vk = el ? M.where(el.id) : k === "map" || k === REST ? null : k;
  const chain: { k: string; short: string }[] = [];
  for (let v = vk ? M.V.get(vk) : undefined; v; v = v.parent ? M.V.get(v.parent) : undefined) chain.unshift({ k: v.k, short: v.short });
  const items = [{ k: "map", short: "模型地圖" }, ...(k === REST ? [{ k: REST, short: "還沒歸到任何一層" }] : chain)];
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
  if (k === "map") return "整個模型依產品架構展開：上兩列是任務定義與任務剖面，下面是系統、次系統、元件。每個框標出該層需求數、待驗證數、決策狀態與質量配額；點兩下框打開那一層。左欄是同一棵樹，可以收合。";
  if (k === REST) return "依模型的關係還看不出屬於哪一層的元素與註解。連上關係（例如滿足、追溯、組成）之後，會自動歸到對應的層；也可以在這裡改名、連線或刪除。";
  if (k === "L1") return "從需求書萃取利害關係人與關注，經使用情境、需要、目標、MOE，推到任務需求（雙線框，交給第 2 層）。細線是追溯關係。點框在右欄編輯。";
  if (k === "L2") return "剖面本身就是設計：候選剖面進方案比較與風險，風險回頭修正方案（點劃線），決策放行後才展開成節點與模式。每個節點「要做到什麼」交給第 3 層寫系統需求。";
  const v = M.V.get(k)!, s = viewStats(M, k), drill = (M.U.get(v.owner ?? "")?.kids ?? []).some((c) => M.V.has(`p:${c}`));
  return `點線框是上一層給的配額與需求。本層 ${s.reqs} 條需求（${s.pend} 條待驗證）${s.hold.length ? `，決策 ${s.hold.map((d) => d.sn || d.name).join("、")} 喊卡中` : ""}。點框在右欄編輯${drill ? "，點兩下有「▸」的零件打開下一層" : ""}；〔表〕框跳到對應的表。`;
}

function Legend() {
  return (
    <div className="ld-legend caption">
      <span><i className="sw sw-in" />點線框：上一層給的</span><span><i className="sw" />實線框：本層建構</span><span><i className="sw sw-out" />雙線框：往下一層交</span>
      <span><i className="sw sw-table" />虛線框：〔表〕工具產生</span><span><i className="sw sw-hi" />粗線：這一輪改到的零件</span>
      <span>直角＝定義</span><span>圓角＝使用</span><span>實線箭頭＝先後</span><span>虛線箭頭＝相依</span><span>點劃線箭頭＝風險回頭修正</span><span>◆＝組成</span><span>□─□＝有方向的介面</span>
    </div>
  );
}

/** 名稱列的「匯出 ▾」：目前這張層級圖存成 SVG 或 PNG（MOD-12），白底黑線，和畫面同一套畫法。 */
function ExportMenu({ spec, name }: { spec: () => Spec; name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const file = name.replace(/[\\/:*?"<>|\s]+/g, "_") || "層級圖";
  const run = (kind: "svg" | "png") => { setOpen(false); const s = specToSvg(spec(), { xml: true }); void (kind === "svg" ? downloadSvg(s, file) : downloadPng(s, file)); };
  return (
    <div className="export-menu" ref={ref}>
      <button className="tbtn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="把這張層級圖匯出成檔案，放進審查報告">匯出 ▾</button>
      {open && (
        <div className="ctx-menu" role="menu">
          <button role="menuitem" onClick={() => run("svg")}>SVG（向量，可縮放）</button>
          <button role="menuitem" onClick={() => run("png")}>PNG（圖片）</button>
        </div>
      )}
    </div>
  );
}
