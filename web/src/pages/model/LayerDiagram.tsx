// 層級圖的畫面（C＋D）：畫法全部來自 svgString.ts（和匯出同一份），這裡只加操作與協作標示。固定版面、不可拖拉。
// 點框：元素框選取元素（右欄編輯）、零件框打開下一層、〔表〕框跳到對應的表。別人選了同一個元素時，框外多一圈他的顏色（F-38）。
import type { KeyboardEvent, MouseEvent } from "react";
import { usePeerColor, usePeersOn } from "../../presence.tsx";
import { nodeH, WIDTH } from "./layout.ts";
import type { Add, DNode, Go, Spec } from "./layout.ts";
import { backSvg, DEFS, diagramCss, edgesSvg, nodeSvg, SCREEN, specHeight } from "./svgString.ts";

interface Props { spec: Spec; selectedId: string | null; onGo: (g: Go) => void; onAdd?: (a: Add) => void }
const CSS = diagramCss(SCREEN);
const html = (s: string) => ({ dangerouslySetInnerHTML: { __html: s } }); // 文字在 svgString.ts 都已跳脫

/** 點的是框裡的「開啟 CAD」連結：讓連結自己開，不選取框 */
const inLink = (e: MouseEvent | KeyboardEvent) => !!(e.target as Element).closest("a");

/** 一個框（獨立元件，才能各自讀協作者的選取） */
function NodeG({ n, selected, onGo }: { n: DNode; selected: boolean; onGo: (g: Go) => void }) {
  const peer = usePeerColor(n.el ?? null);
  const peers = usePeersOn(n.el ?? null);
  const go = n.go;
  const act = go ? { className: `go${selected ? " sel" : ""}`, tabIndex: 0, role: "link", "aria-label": `${n.kw ?? ""} ${n.name}`.trim(), onClick: (e: MouseEvent) => { if (!inLink(e)) onGo(go); }, onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" && !inLink(e)) onGo(go); } } : {};
  return (
    <g {...act} data-el={n.el}>
      {peer && <rect x={n.x - 4} y={n.y - 4} width={n.w + 8} height={nodeH(n) + 8} rx={3} className="pz-ring" style={{ stroke: peer }}><title>{peers.map((p) => `${p.name} 正在看`).join("、")}</title></rect>}
      <g {...html(nodeSvg(n, selected, true))} />
    </g>
  );
}

export function LayerDiagram({ spec, selectedId, onGo, onAdd }: Props) {
  const N = new Map(spec.nodes.map((n) => [n.id, n]));
  const edges = (trace: boolean) => html(edgesSvg(spec.edges.filter((e) => (e.k === "trace") === trace), N));
  return (
    <svg className="ld" viewBox={`-2 -2 ${WIDTH + 4} ${specHeight(spec) + 4}`} role="img" aria-label={spec.label}>
      <style>{CSS}</style>
      <defs {...html(DEFS)} />
      <g {...html(backSvg(spec))} />
      {onAdd && (spec.zones ?? []).map((z, i) => <ZoneAdds key={i} z={z} onAdd={onAdd} />)}
      <g {...edges(true)} />
      <g>{spec.nodes.map((n) => <NodeG key={n.id} n={n} selected={!!n.el && n.el === selectedId} onGo={onGo} />)}</g>
      <g className="ld-edges" {...edges(false)} />
    </svg>
  );
}

/** 區帶右上角的「＋ 新增」：和網站的文字按鈕（.tbtn）同一種樣式 */
function ZoneAdds({ z, onAdd }: { z: { y: number; add?: Add[] }; onAdd: (a: Add) => void }) {
  let x = WIDTH;
  const items = [...(z.add ?? [])].reverse().map((a) => { const w = 26 + a.label.length * 11.6; x -= w; return { a, x, w }; });
  return <>{items.map(({ a, x: ax, w }) => (
    <g key={a.category} className="ld-add" tabIndex={0} role="button" aria-label={`新增${a.label}`}
      onClick={() => onAdd(a)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onAdd(a); } }}>
      <rect x={ax} y={z.y + 1} width={w} height={26} />
      <text x={ax + w / 2} y={z.y + 18} textAnchor="middle">＋ {a.label}</text>
    </g>
  ))}</>;
}
