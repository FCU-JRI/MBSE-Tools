// 圖左側的直排工具列（MOD-07、MOD-40），外觀和收合沿用原本的工具箱；手機上改成橫排。
// 這裡只放按鈕，做什麼由 LayerEditor 決定。收合與釘選存在瀏覽器，沿用原本的設定鍵。
import { useState } from "react";
import type { Meta } from "../../api.ts";
import { REL_KIND, REL_KINDS } from "../../relations.ts";
import { iconOf, iconSvg, linkIcon } from "./tools.ts";
import type { IconName, Tools } from "./tools.ts";

const read = <T extends object>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? { ...fallback, ...JSON.parse(v) } : fallback; } catch { return fallback; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 無法儲存時只在本次有效 */ } };
export interface Pins { els: string[]; links: string[] }
/** 讀到的內容不對就當成沒有釘選 */
const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

export function useToolPrefs() {
  const [collapsed, setCollapsed] = useState(() => read("jri.toolbox", { collapsed: false }).collapsed === true);
  const [pins, setPins] = useState<Pins>(() => { const p = read<Pins>("jri.tools.custom", { els: [], links: [] }); return { els: list(p.els), links: list(p.links) }; });
  return {
    collapsed, pins,
    toggle: () => setCollapsed((c) => { write("jri.toolbox", { collapsed: !c }); return !c; }),
    pin: (key: keyof Pins, id: string) => setPins((p) => { const next = { ...p, [key]: p[key].includes(id) ? p[key].filter((x) => x !== id) : [...p[key], id] }; write("jri.tools.custom", next); return next; }),
  };
}

interface ToolProps { text: string; onClick: () => void; icon?: IconName; glyph?: string; sub?: string; on?: boolean; disabled?: boolean; title?: string }
/** 工具按鈕。沒有圖示的用一個字元代替，收合時仍看得出是什麼 */
function Tool({ text, onClick, icon, glyph, sub, on, disabled, title }: ToolProps) {
  return (
    <button type="button" className="tool" aria-pressed={on} aria-label={text} title={title ?? text} disabled={disabled} onClick={onClick}>
      {icon ? <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: iconSvg(icon) }} /> : <i className="glyph" aria-hidden="true">{glyph ?? text.slice(0, 1)}</i>}
      <span>{text}{sub && <small>{sub}</small>}</span>
    </button>
  );
}

export type Panel = null | "more" | "all";
export interface ToolActions {
  select: () => void; add: (category: string) => void; link: (kind: string) => void; undo: () => void; redo: () => void; fit: () => void; zoom: (f: "in" | "out" | "one") => void;
  remove: () => void; packages: () => void; comment: () => void; moveOut: () => void; setPanel: (p: Panel) => void;
}
interface Props {
  tools: Tools; meta: Meta; edit: boolean; busy: boolean; linking: string | null; /** 是否在連線模式 */ mode: boolean; panel: Panel;
  can: { undo: boolean; redo: boolean; remove: boolean; moveOut: boolean }; prefs: ReturnType<typeof useToolPrefs>; act: ToolActions;
}

export function Toolbox({ tools, meta, edit, busy, linking, mode, panel, can, prefs, act }: Props) {
  const catOf = (c: string) => meta.categories.find((x) => x.id === c);
  return (
    <div className={`toolbox ${prefs.collapsed ? "collapsed" : ""}`} role="toolbar" aria-label="圖形編輯工具">
      <div className="tool-group">
        <span className="label">{tools.title}</span>
        <Tool onClick={prefs.toggle} glyph={prefs.collapsed ? "»" : "«"} text={prefs.collapsed ? "展開工具列" : "收合工具列"} />
        {edit && <Tool on={!mode} onClick={act.select} icon="select" text="選取" sub="Shift 可多選" title="點一下選取，點兩下進到下一層；按住 Shift 可以選多個" />}
      </div>
      {edit && tools.cats.length > 0 && <div className="tool-group" data-tools="elements">
        <span className="label" title={`「${tools.title}」會用到的元素`}>{tools.title}・元素</span>
        {tools.cats.map((c) => <Tool key={c} icon={iconOf(c)} text={catOf(c)?.zh ?? c} title={catOf(c)?.help} disabled={busy} onClick={() => act.add(c)} />)}
      </div>}
      {edit && tools.links.length > 0 && <div className="tool-group" data-tools="links">
        <span className="label">{tools.title}・關係</span>
        {tools.links.map((k) => <LinkTool key={k} kind={k} on={linking === k} onClick={() => act.link(k)} />)}
      </div>}
      <div className="tool-group" data-tools="basic">
        {edit && <Tool disabled={busy || !can.undo} onClick={act.undo} glyph="↶" text="復原" sub="Ctrl+Z" title="回到上一步（對模型的修改）。可以連續按，一步一步往回。" />}
        <Tool onClick={act.fit} glyph="⤢" text="全覽" title="縮小到看得到整張圖" />
      </div>
      <div className="tool-group">
        <Tool on={panel !== null} onClick={() => act.setPanel(panel ? null : "more")} glyph="⋯" text="更多" title={edit ? "套件、註解、重做、刪除、移出套件、全部工具、放大縮小" : "放大、縮小、原始大小"} />
      </div>
    </div>
  );
}
function LinkTool({ kind, on, onClick }: { kind: string; on: boolean; onClick: () => void }) {
  const k = REL_KIND.get(kind)!;
  return <Tool icon={linkIcon(kind)} text={k.zh} sub={k.en} on={on} title={k.hint} onClick={onClick} />;
}

/** 「更多」與「全部工具」：蓋在圖上的面板 */
export function ToolPanel({ meta, edit, busy, linking, panel, can, prefs, act }: Omit<Props, "tools" | "mode">) {
  const [q, setQ] = useState("");
  if (!panel) return null;
  const close = () => act.setPanel(null), run = (fn: () => void) => () => { close(); fn(); };
  const match = (...s: string[]) => !q.trim() || s.some((x) => x.toLowerCase().includes(q.trim().toLowerCase()));
  const Pin = ({ k, id }: { k: keyof Pins; id: string }) => {
    const on = prefs.pins[k].includes(id);
    return <button type="button" className="pin" aria-pressed={on} title={on ? "從工具列移除" : "釘選後，每一層的工具列都會顯示"} onClick={() => prefs.pin(k, id)}>{on ? "已釘選" : "釘選"}</button>;
  };
  return (
    <div className="canvas-panel" role="dialog" aria-label={panel === "more" ? "更多" : "全部工具"}>
      <div className="section-head"><h2 className="section-title">{panel === "more" ? "更多" : "全部工具"}</h2><button type="button" className="tbtn" onClick={close}>關閉</button></div>
      {panel === "more" && <>
        {edit && <div className="tool-group"><span className="label">組織（寫進模型）</span>
          <Tool icon="package" text="套件" sub="package" onClick={run(act.packages)} title="把選取的元素放進套件，或建立、刪除空的套件。會寫進模型。" />
          <Tool icon="comment" text="註解" sub="comment" onClick={run(act.comment)} title="寫給選取的元素，或寫給目前這一層。會寫進模型。" />
        </div>}
        {edit && <div className="tool-group"><span className="label">編輯</span>
          <Tool glyph="↷" text="重做" sub="Ctrl+Y" disabled={busy || !can.redo} onClick={act.redo} title="把剛才復原的那一步做回來" />
          <Tool glyph="✕" text="刪除選取" disabled={busy || !can.remove} onClick={run(act.remove)} title="刪除前會先列出會一起刪掉的內容（Delete 鍵）" />
          <Tool glyph="⇱" text="移出套件" disabled={busy || !can.moveOut} onClick={run(act.moveOut)} title="把選取的元素移回上一層套件" />
          <Tool glyph="⋯" text="全部工具" onClick={() => { setQ(""); act.setPanel("all"); }} title="所有元素與關係，可以搜尋和釘選" />
        </div>}
        <div className="tool-group"><span className="label">檢視</span>
          <Tool glyph="＋" text="放大" onClick={() => act.zoom("in")} /><Tool glyph="－" text="縮小" onClick={() => act.zoom("out")} /><Tool glyph="1" text="原始大小" onClick={() => act.zoom("one")} />
        </div>
      </>}
      {panel === "all" && edit && <>
        <input className="input" placeholder="搜尋" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋工具" autoFocus />
        <p className="caption">釘選後，每一層的工具列都會顯示。</p>
        {Object.entries(meta.pillars).map(([p, zh]) => {
          const cats = meta.categories.filter((c) => c.pillar === p && match(c.zh, c.id, c.en));
          return cats.length > 0 && <div className="tool-group" key={p}><span className="label">{zh}</span>
            {cats.map((c) => <div className="tool-row" key={c.id}><Tool icon={iconOf(c.id)} text={c.zh} title={c.help} disabled={busy} onClick={run(() => act.add(c.id))} /><Pin k="els" id={c.id} /></div>)}
          </div>;
        })}
        {REL_KINDS.some((k) => match(k.zh, k.en)) && <div className="tool-group"><span className="label">連線</span>
          {REL_KINDS.filter((k) => match(k.zh, k.en)).map((k) => <div className="tool-row" key={k.kind}><LinkTool kind={k.kind} on={linking === k.kind} onClick={run(() => act.link(k.kind))} /><Pin k="links" id={k.kind} /></div>)}
        </div>}
      </>}
    </div>
  );
}
