// 模型頁左欄：最上方搜尋（圖與所有類別的元素），下面是依產品架構長成的樹與自訂圖，再下面是「依框架的層」與「全部（依類型）」（LayerTree.tsx，由 children 帶入，搜尋時不顯示）。
// 第 1、2 層各一列；第 3 層每個系統可收合（可以有多個系統）；第 4 層次系統一律列出；次系統底下的第 5 層元件可收合。
// 打開某一層時，它的上層自動展開。收合狀態是每個人的偏好，存在瀏覽器。
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Diagrams, Meta, View } from "../../api.ts";
import { label as nameOf } from "../../model.ts";
import type { Model } from "./views.ts";
import { viewKeyOfPart } from "./views.ts";
import { chartsOf, REST } from "./place.ts";

interface Props {
  view: View; meta: Meta; M: Model; current: string; /** 還沒歸到任何一層的元素數 */ rest: number; custom: Diagrams["custom"];
  onView: (k: string) => void; onElement: (id: string) => void; /** 唯讀時沒有 */ onAddDiagram?: (title: string) => void;
  children?: ReactNode;
}

const KEY = "jri.modelTree";
const load = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { return {}; } };
const save = (o: Record<string, boolean>) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* 只在本次有效 */ } };

export function ProductTree({ view, meta, M, current, rest, custom, onView, onElement, onAddDiagram, children }: Props) {
  const [naming, setNaming] = useState(false);
  const finish = (v: string) => { setNaming(false); if (v.trim()) onAddDiagram?.(v); };
  const [open, setOpen] = useState<Record<string, boolean>>(load);
  const [q, setQ] = useState("");
  // 打開某層時，把它的上層都展開
  useEffect(() => {
    const v = M.V.get(current.startsWith("e:") ? M.where(current.slice(2)) ?? "" : current);
    if (!v?.owner) return;
    const add: Record<string, boolean> = {};
    for (let p = M.U.get(v.owner)?.parent; p; p = M.U.get(p)?.parent ?? null) if (open[p] !== true) add[p] = true;
    if (Object.keys(add).length) setOpen((o) => { const n = { ...o, ...add }; save(n); return n; });
  }, [current, M]); // eslint-disable-line react-hooks/exhaustive-deps
  const isOpen = (id: string, dflt: boolean) => open[id] ?? dflt;
  const toggle = (id: string, dflt: boolean) => setOpen((o) => { const n = { ...o, [id]: !(o[id] ?? dflt) }; save(n); return n; });

  const link = (k: string, label: string) => (
    <button type="button" className="tree-row" aria-current={current === k} onClick={() => onView(k)}><span className="tn">{label}</span></button>
  );
  const row = (inner: ReactElement, t?: ReactElement | null) => <div className="pt-row">{t ?? <span className="pt-sp" />}{inner}</div>;

  const needle = q.trim().toLowerCase(), hit = (...xs: (string | null | undefined)[]) => xs.some((x) => (x ?? "").toLowerCase().includes(needle));
  const charts = needle ? chartsOf(M, custom).filter((c) => hit(c.title, c.code)) : [];
  const els = needle ? view.analysis.elements.filter((e) => (e.category || (M.U.has(e.id) && M.U.get(e.id)!.el.id === e.id)) && hit(e.name, e.shortName)) : [];
  const catZh = (c: string | null) => meta.categories.find((x) => x.id === c)?.zh ?? "";
  return (
    <div className="pt">
      <div className="section">
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋名稱或編號" aria-label="搜尋模型元素" />
      </div>
      {q.trim()
        ? <div className="section" aria-label="搜尋結果">
            <div className="section-head"><h2 className="section-title">搜尋結果</h2><span className="label">{charts.length + els.length}</span></div>
            {charts.length + els.length === 0 && <p className="caption">沒有符合的圖或元素。</p>}
            {charts.map((c) => <button key={c.id} type="button" className="tree-row" aria-current={c.id === current} onClick={() => onView(c.id)}><span className="tid">{c.code}</span><span className="tn">{c.title}</span><span className="tc">圖</span></button>)}
            {els.slice(0, 200).map((e) => <button key={e.id} type="button" className="tree-row" title={nameOf(e)} onClick={() => onElement(e.id)}><span className="tid">{e.shortName}</span><span className="tn">{e.name}</span><span className="tc">{catZh(e.category)}</span></button>)}
            {els.length > 200 && <p className="caption">只列出前 200 個，請把搜尋寫得更具體。</p>}
          </div>
        : <><nav className="pt-tree" aria-label="依產品架構的圖">
            <div className="section-head"><h2 className="section-title">圖（依產品架構）</h2></div>
            {row(link("map", "模型地圖"))}
            <div className="label pt-lv">第 1 層</div>{row(link("L1", "任務定義"))}
            <div className="label pt-lv">第 2 層</div>{row(link("L2", "任務剖面"))}
            <div className="label pt-lv">第 3 層　系統</div>
            {M.systems.length === 0 && <p className="caption pt-empty">還沒有系統。到模型地圖或右欄新增「系統」。</p>}
            {M.systems.map((s) => {
              const so = isOpen(s.id, true);
              return (
                <div key={s.id}>
                  {row(link(viewKeyOfPart(s.id), s.name), <button type="button" className="pt-tg" aria-expanded={so} aria-label={`${so ? "收合" : "展開"}${s.name}`} onClick={() => toggle(s.id, true)}>{so ? "▾" : "▸"}</button>)}
                  {so && <div className="pt-child">
                    <div className="label pt-lv">第 4 層　次系統</div>
                    {M.drillKids(s.id).map((sub) => {
                      const comps = M.drillKids(sub.id), co = isOpen(sub.id, false);
                      return <div key={sub.id}>
                        {row(link(viewKeyOfPart(sub.id), sub.name), comps.length ? <button type="button" className="pt-tg" aria-expanded={co} aria-label={`${co ? "收合" : "展開"}${sub.name}的元件`} onClick={() => toggle(sub.id, false)}>{co ? "▾" : "▸"}</button> : null)}
                        {co && comps.length > 0 && <div className="pt-child"><div className="label pt-lv">第 5 層　元件</div>{comps.map((c) => <div key={c.id}>{row(link(viewKeyOfPart(c.id), c.name))}</div>)}</div>}
                      </div>;
                    })}
                  </div>}
                </div>
              );
            })}
            {(rest > 0 || current === REST) && <><div className="label pt-lv">其他</div>{row(link(REST, `還沒歸到任何一層（${rest}）`))}</>}
            <div className="section-head pt-custom"><h2 className="section-title">自訂圖</h2><span className="label">{custom.length}</span></div>
            {custom.map((c) => <div key={c.id}>{row(link(c.id, c.title))}</div>)}
            {onAddDiagram ? row(naming
              ? <input className="input" autoFocus placeholder="圖的名稱，例如：任務總覽" maxLength={60} aria-label="新自訂圖的名稱"
                  onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") finish((e.target as HTMLInputElement).value); if (e.key === "Escape") setNaming(false); }} onBlur={(e) => finish(e.target.value)} />
              : <button type="button" className="tbtn" onClick={() => setNaming(true)} title="自己決定放哪些項目的圖，任何類別都能放在一起">＋ 新增自訂圖</button>)
              : custom.length === 0 && <p className="caption pt-empty">還沒有自訂圖。</p>}
          </nav>{children}</>}
    </div>
  );
}
