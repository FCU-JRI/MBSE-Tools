// 層級圖的畫面：畫法全部來自 svgString.ts（和匯出同一份），這裡只加操作與協作標示。固定版面、自動排版，不可拖拉位置。
// 點一下選取，點兩下（或點「▸ 打開下一層」）進下一層；〔表〕、設計示意、計算等工具產生的框維持原本的跳轉。
// 圓點、選取框、拉線中的線都只在畫面上，不會進匯出檔。別人選了同一個元素時，框外多一圈他的顏色（F-38）。
import { forwardRef } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { usePeerColor, usePeersOn } from "../../presence.tsx";
import type { GEdge } from "../../model.ts";
import { HEAD_KW, LINE_H, nodeH, WIDTH } from "./layout.ts";
import type { DEdge, DNode, Go, Spec } from "./layout.ts";
import { backSvg, DEFS, diagramCss, edgePath, edgesSvg, isUnder, nodeSvg, SCREEN, specHeight, specSpan } from "./svgString.ts";

const CSS = diagramCss(SCREEN);
const html = (s: string) => ({ dangerouslySetInnerHTML: { __html: s } }); // 文字在 svgString.ts 都已跳脫
/** 點的是框裡的「開啟 CAD」連結：讓連結自己開，不選取框 */
const inLink = (e: MouseEvent | KeyboardEvent) => !!(e.target as Element).closest("a");
/** 代表模型元素、可以選取的框 */
export const pickable = (n: DNode) => !!n.el && !n.tool;
/** 可以連線的框（註解不行） */
export const linkable = (n: DNode) => pickable(n) && !n.note;
/** 點兩下要去的地方：下一層的圖，或風險的 FMEA 表 */
export const opens = (n: DNode): Go | null => (pickable(n) && n.go && !("el" in n.go) ? n.go : null);
/** 圓點的位置：框的右邊、名稱那一區 */
export const dotAt = (n: DNode): [number, number] => [n.x + n.w, n.y + Math.min(23, nodeH(n) / 2)];

export interface Marks {
  selected: ReadonlySet<string>; edgeId: string | null;
  /** 連線的起點（元素代號）與可以當終點的元素；沒有起點就不淡化 */
  from: string | null; targets: ReadonlySet<string> | null; over: string | null;
}
interface Handlers {
  edit: boolean; linking: boolean;
  onNode: (n: DNode, e: { shiftKey: boolean; clientX: number; clientY: number; key?: boolean }) => void;
  onOpen: (n: DNode) => void; onEdge: (r: GEdge) => void; onIface: (id: string) => void;
  onDrag: (n: DNode, e: PointerEvent, dot: boolean) => void; onEmpty: () => void;
}

/** 一個框（獨立元件，才能各自讀協作者的選取） */
function NodeG({ n, marks, h }: { n: DNode; marks: Marks; h: Handlers }) {
  const el = pickable(n) ? n.el! : null;
  const peer = usePeerColor(n.el ?? null), peers = usePeersOn(n.el ?? null);
  const selected = !!el && marks.selected.has(el), open = opens(n), can = linkable(n);
  const click = !!n.go || !!el;
  const dim = marks.from !== null && el !== marks.from && !(el && marks.targets?.has(el));
  const cls = ["ld-n", click && "go", selected && "sel", dim && "no", el && marks.from === el && "src", el && marks.over === el && "hit"].filter(Boolean).join(" ");
  const label = `${n.kw ?? ""} ${n.name}${open && "view" in open ? "，有下一層" : ""}`.trim();
  const act = click ? {
    tabIndex: 0, role: el || h.linking ? "button" : "link", "aria-label": label, "aria-pressed": el ? selected : undefined,
    onClick: (e: MouseEvent) => { if (!inLink(e)) { e.stopPropagation(); h.onNode(n, e); } },
    onKeyDown: (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || inLink(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (!h.linking && selected && open && e.key === "Enter") h.onOpen(n); else h.onNode(n, { shiftKey: e.shiftKey, clientX: 0, clientY: 0, key: true });
    },
    // 連線時可以從整個框拉；觸控只用圓點拉，免得影響捲動
    onPointerDown: (e: PointerEvent) => { if (h.edit && h.linking && can && e.pointerType !== "touch" && e.button === 0) h.onDrag(n, e, false); },
  } : {};
  const row = n.lines.indexOf("▸ 打開下一層"), [dx, dy] = dotAt(n);
  return (
    <g {...act} className={cls} data-el={el ?? undefined} data-node={n.id}>
      {peer && <rect x={n.x - 4} y={n.y - 4} width={n.w + 8} height={nodeH(n) + 8} rx={3} className="pz-ring" style={{ stroke: peer }}><title>{peers.map((p) => `${p.name} 正在看`).join("、")}</title></rect>}
      <g {...html(nodeSvg(n, selected, true))} />
      {row >= 0 && open && !h.linking && (
        <rect className="ld-down" x={n.x + 4} y={n.y + HEAD_KW + 3 + row * LINE_H} width={n.w - 8} height={LINE_H + 4} tabIndex={0} role="button" aria-label={`打開${n.name}的下一層`}
          onClick={(e) => { e.stopPropagation(); h.onOpen(n); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); h.onOpen(n); } }} />
      )}
      {h.edit && can && (
        <g className="ld-dot" data-dot={n.id} onPointerDown={(e) => { if (e.button === 0) { e.stopPropagation(); e.preventDefault(); h.onDrag(n, e, true); } }}>
          <title>從這裡拉線到另一個框</title>
          <circle className="area" cx={dx} cy={dy} r={14} /><circle className="dot" cx={dx} cy={dy} r={5.5} />
        </g>
      )}
    </g>
  );
}

interface Props extends Handlers { spec: Spec; marks: Marks; /** 縮放；null＝寬度跟著畫面（預設） */ zoom: number | null }
export const LayerDiagram = forwardRef<SVGSVGElement, Props>(function LayerDiagram({ spec, marks, zoom, ...h }, ref) {
  const N = new Map(spec.nodes.map((n) => [n.id, n]));
  const draw = (under: boolean) => html(edgesSvg(spec.edges.filter((e) => isUnder(e) === under), N));
  const height = specHeight(spec) + 4, span = specSpan(spec), width = span.w + 4;
  return (
    <svg ref={ref} className={`ld${h.linking ? " linking" : ""}`} viewBox={`${span.x - 2} -2 ${width} ${height}`} role="group" aria-label={spec.label}
      style={zoom === null ? (span.w > WIDTH ? { width: "auto", minWidth: Math.round((1060 * width) / (WIDTH + 4)) } : undefined) : { width: width * zoom, minWidth: 0, height: height * zoom }} onClick={h.onEmpty}>
      <style>{CSS}</style>
      <defs {...html(DEFS)} />
      <g {...html(backSvg(spec))} />
      <g {...draw(true)} />
      {spec.edges.map((e, i) => <EdgeHit key={`${e.rel?.id ?? e.el ?? "x"}:${i}`} e={e} N={N} on={!!e.rel && e.rel.id === marks.edgeId || !!e.el && marks.selected.has(e.el)} h={h} />)}
      <g>{spec.nodes.map((n) => <NodeG key={n.id} n={n} marks={marks} h={h} />)}</g>
      <g className="ld-edges" {...draw(false)} />
      <path className="ld-rub" data-rub="" d="" />
    </svg>
  );
});

/** 關係線的點選範圍（比線寬）與選取時的粗線；介面線選取的是介面元素。沒有對應關係的線不能點 */
function EdgeHit({ e, N, on, h }: { e: DEdge; N: Map<string, DNode>; on: boolean; h: Handlers }) {
  const p = e.rel || e.el ? edgePath(e, N) : null;
  if (!p) return null;
  const pick = () => (e.rel ? h.onEdge(e.rel) : h.onIface(e.el!));
  return (
    <g className="ld-edge" data-edge={e.rel?.id ?? e.el}>
      {on && <path d={p.d} className="e on" />}
      {!h.linking && <path d={p.d} className="ld-hit" tabIndex={0} role="button" aria-label={`${e.label || "關係線"}，點選後在右欄查看`} aria-pressed={on}
        onClick={(ev) => { ev.stopPropagation(); pick(); }} onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(); } }} />}
    </g>
  );
}
