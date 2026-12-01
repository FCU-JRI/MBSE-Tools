// 層級圖的 SVG 畫法：畫面、匯出共用這一份，差別只有配色（SCREEN 用網站的 token，PRINT 是白底黑線）。不依賴 React。
// 框照原本 SysML 圖的記法（shapes.ts）：定義直角、使用圓角 10；底色是背景色，線是墨色 1px；關鍵字 10.5、名稱 12.5 粗體置中，隔間 10.5 靠左。
// 角色不靠顏色，用線型分：上一層給的＝點線、本層建構＝實線、往下交＝雙線、工具產生的表＝虛線。彩色只用在狀態：喊卡（warn）、不成立／不一致（danger）。
import { anchor, HEAD_KW, HEAD_PLAIN, LINE_H, nodeH, textW, WIDTH } from "./layout.ts";
import type { DEdge, DNode, Spec } from "./layout.ts";

export interface Palette { ink: string; bg: string; muted: string; line: string; lineStrong: string; onInk: string; warn: string; onWarn: string; danger: string; onDanger: string }
export const SCREEN: Palette = {
  ink: "var(--ink)", bg: "var(--bg)", muted: "var(--ink-muted)", line: "var(--line)", lineStrong: "var(--line-strong)", onInk: "var(--on-ink)",
  warn: "var(--warn)", onWarn: "var(--on-warn)", danger: "var(--danger)", onDanger: "var(--on-danger)",
};
/** 匯出與列印：白底黑線（和原本匯出的 PRINT 同一組），狀態色和畫面一致 */
export const PRINT: Palette = {
  ink: "#111111", bg: "#ffffff", muted: "#555555", line: "#555555", lineStrong: "#555555", onInk: "#ffffff",
  warn: "#ffb000", onWarn: "#000000", danger: "#ff3355", onDanger: "#000000",
};

export const diagramCss = (c: Palette): string => `
.ld text { font-family: 'Noto Sans TC','Microsoft JhengHei',sans-serif; fill: ${c.ink}; font-size: 10.5px; }
.ld .nm { font-size: 12.5px; font-weight: 600; }
.ld .ln.res, .ld .sk-t { font-weight: 600; }
.ld .calc, .ld .sk-s, .ld .elab { fill: ${c.muted}; }
.ld .sk-s, .ld .elab { font-size: 10px; }
.ld .elab { paint-order: stroke; stroke: ${c.bg}; stroke-width: 4px; stroke-linejoin: round; }
.ld .zl { font-size: 11px; font-weight: 500; letter-spacing: 0.1em; fill: ${c.muted}; }
.ld .rule { stroke: ${c.line}; stroke-width: 1; }
.ld .n { fill: ${c.bg}; stroke: ${c.ink}; stroke-width: 1; }
.ld .n-in { stroke-dasharray: 1 3; }
.ld .n-table { stroke-dasharray: 6 4; }
.ld .n-frame, .ld .n-inner { fill: none; }
.ld .n-inner { stroke: ${c.ink}; stroke-width: 1; }
.ld .sep { stroke: ${c.ink}; stroke-width: 1; }
.ld .e { fill: none; stroke: ${c.ink}; stroke-width: 1; }
.ld .e.dep { stroke-dasharray: 6 4; }
.ld .e.fb { stroke-dasharray: 10 4 2 4; }
.ld .e.trace { stroke: ${c.muted}; opacity: 0.6; }
.ld .mk { fill: none; stroke: ${c.ink}; stroke-width: 1.2; }
.ld .mk-d { fill: ${c.ink}; }
.ld .port { fill: ${c.bg}; stroke: ${c.ink}; stroke-width: 1; }
.ld .sk-frame { fill: none; stroke: ${c.muted}; stroke-width: 1; }
.ld .sk-b { fill: ${c.bg}; stroke: ${c.ink}; stroke-width: 1; }
.ld .cad { text-decoration: underline; }
.ld .sk-b.hi { stroke-width: 2; }
.ld .tg { stroke-width: 1; fill: ${c.bg}; stroke: ${c.muted}; }
.ld .tg-ok { fill: ${c.ink}; stroke: ${c.ink}; }
.ld .tg-hold { fill: ${c.warn}; stroke: ${c.lineStrong}; }
.ld .tg-bad { fill: ${c.danger}; stroke: ${c.lineStrong}; }
.ld .tt { font-size: 11px; font-weight: 700; letter-spacing: 0.1em; }
.ld .tt-pend { fill: ${c.muted}; font-weight: 500; }
.ld .tt-ok { fill: ${c.onInk}; }
.ld .tt-hold { fill: ${c.onWarn}; }
.ld .tt-bad { fill: ${c.onDanger}; }`;

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const text = (x: number, y: number, s: string, cls: string, at = "middle") => `<text x="${x}" y="${y}" class="${cls}" text-anchor="${at}">${esc(s)}</text>`;
const charW = (ch: string, size: number) => (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.6);
/** 放進指定寬度，放不下就截斷加「…」 */
function fit(s: string, width: number, size: number): string {
  if (textW(s, size) <= width) return s;
  let out = "", w = size;
  for (const ch of s) { w += charW(ch, size); if (w > width) break; out += ch; }
  return out + "…";
}

/** 狀態標籤：和網站的 .tag 同一種畫法（直角、髮絲線、11px） */
const TAG_H = 18;
const tagW = (t: string) => Math.ceil(textW(t, 11) + [...t].length * 1.1 + 14);
const tagSvg = (x: number, y: number, t: string, kind: string) =>
  `<rect x="${x}" y="${y}" width="${tagW(t)}" height="${TAG_H}" class="tg tg-${kind}"/>${text(x + tagW(t) / 2, y + 13, t, `tt tt-${kind}`)}`;

/** screen：畫面上才畫 CAD 縮圖與「開啟 CAD」連結；匯出檔不嵌外部圖片，維持方塊配置圖 */
export function nodeSvg(n: DNode, selected = false, screen = false): string {
  const h = nodeH(n), out: string[] = [], rx = n.frame || n.def ? 0 : 10;
  if (n.note) {
    // 註解：折角框，和原本 SysML 圖的 comment 同一種畫法
    const f = 12, r = n.x + n.w;
    return `<path d="M${n.x} ${n.y} H${r - f} L${r} ${n.y + f} V${n.y + h} H${n.x} Z" class="n${selected ? " is-sel" : ""}"/><path d="M${r - f} ${n.y} V${n.y + f} H${r}" class="n-inner"/>`
      + text(n.x + n.w / 2, n.y + 16, n.kw ?? "", "kw") + n.lines.map((s, i) => text(n.x + 10, n.y + 36 + i * LINE_H, s, "ln", "start")).join("");
  }
  out.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${h}" rx="${rx}" class="n n-${n.frame ? "frame" : n.tone}${selected ? " is-sel" : ""}"/>`);
  if (n.frame) return out.join("") + text(n.x + 10, n.y + 17, `${n.kw ?? ""}  ${n.name}`, "kw", "start");
  // 往下交：雙線框
  if (n.tone === "out") out.push(`<rect x="${n.x + 3}" y="${n.y + 3}" width="${n.w - 6}" height="${h - 6}" rx="${Math.max(0, rx - 3)}" class="n-inner"/>`);
  const inset = n.tone === "out" ? 3 : 0, cx = n.x + n.w / 2, sy = n.y + (n.kw ? HEAD_KW : HEAD_PLAIN);
  const sep = `<line x1="${n.x + inset}" x2="${n.x + n.w - inset}" y1="${sy}" y2="${sy}" class="sep"/>`;
  if (n.kw) out.push(text(cx, n.y + 17, fit(n.kw, n.w - 12, 10.5), "kw"));
  out.push(text(cx, n.y + (n.kw ? 34 : 20), fit(n.name, n.w - 14, 12.5), "nm"));
  if (n.lines.length) {
    out.push(sep);
    n.lines.forEach((s, i) => { const m = s.startsWith("$ "); out.push(text(n.x + 8, sy + 17 + i * LINE_H, fit(m ? s.slice(2) : s, n.w - 14, 10.5), m ? "calc" : s.startsWith("→ ") ? "ln res" : "ln", "start")); });
  }
  if (n.blocks) out.push(sep, blocksSvg(n, sy, h, screen));
  if (n.badge) out.push(tagSvg(n.x + n.w - tagW(n.badge[0]), n.y - 15, n.badge[0], n.badge[1]));
  return out.join("");
}

/** 設計示意：外框是本層的定義，裡面是組成零件（都是直角）；這一輪改到的零件用粗線 */
function blocksSvg(n: DNode, sy: number, h: number, screen: boolean): string {
  const blocks = n.blocks ?? [], cap = n.caption ?? [], out: string[] = [];
  const cols = n.w < 200 ? 2 : 3, gap = 6, bw = (n.w - 20 - (cols - 1) * gap) / cols, bh = 30;
  out.push(`<rect x="${n.x + 6}" y="${sy + 6}" width="${n.w - 12}" height="${Math.ceil(Math.max(1, blocks.length) / cols) * (bh + gap) + 6}" class="sk-frame"/>`);
  const frameH = Math.ceil(Math.max(1, blocks.length) / cols) * (bh + gap) + 6;
  const url = screen && n.cad && /^https?:\/\//i.test(n.cad.url) ? esc(n.cad.url) : ""; // 只接受 http(s)
  const thumb = !!url && n.cad!.image;
  if (thumb) out.push(`<image href="${url}" x="${n.x + 8}" y="${sy + 8}" width="${n.w - 16}" height="${frameH - 4}" preserveAspectRatio="xMidYMid meet"/>`);
  if (!thumb) blocks.forEach((b, i) => {
    const bx = n.x + 10 + (i % cols) * (bw + gap), by = sy + 10 + Math.floor(i / cols) * (bh + gap);
    out.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" class="sk-b${b.hi ? " hi" : ""}"/>`, text(bx + bw / 2, by + (b.sub ? 13 : 19), fit(b.name, bw - 6, 10.5), "sk-t"));
    if (b.sub) out.push(text(bx + bw / 2, by + 25, fit(b.sub, bw - 6, 10), "sk-s"));
  });
  const cy = n.y + h - 10 - (cap.length - 1) * 14;
  cap.forEach((s, i) => out.push(text(n.x + 8, cy + i * 14, s, "ln", "start")));
  if (url) out.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${text(n.x + n.w - 8, cy + (cap.length - 1) * 14, "開啟 CAD ↗", "cad", "end")}</a>`);
  return out.join("");
}

export function edgePath(e: DEdge, N: Map<string, DNode>): { d: string; pts: [number, number][] } | null {
  let pts = e.pts;
  if (!pts) {
    const a = N.get(e.f ?? ""), b = N.get(e.t ?? "");
    if (!a || !b) return null;
    const [x1, y1] = anchor(a, e.fs, e.fo), [x2, y2] = anchor(b, e.ts, e.to);
    if (e.k === "trace") { const mx = (x1 + x2) / 2; return { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, pts: [[x1, y1], [x2, y2]] }; }
    const lr = (s?: string) => s === "l" || s === "r";
    if (lr(e.fs) && lr(e.ts)) { const mx = e.mx ?? (x1 + x2) / 2; pts = Math.abs(y1 - y2) < 1 ? [[x1, y1], [x2, y2]] : [[x1, y1], [mx, y1], [mx, y2], [x2, y2]]; }
    else if (!lr(e.fs) && !lr(e.ts)) { const my = e.my ?? (y1 + y2) / 2; pts = Math.abs(x1 - x2) < 1 ? [[x1, y1], [x2, y2]] : [[x1, y1], [x1, my], [x2, my], [x2, y2]]; }
    else if (lr(e.fs)) pts = [[x1, y1], [x2, y1], [x2, y2]];
    else pts = [[x1, y1], [x1, y2], [x2, y2]];
  }
  return { d: "M" + pts.map((p) => p.join(",")).join(" L"), pts };
}

/** 所有的線先畫、標籤最後畫，標籤才不會被別條線穿過 */
export const edgesSvg = (edges: DEdge[], N: Map<string, DNode>): string => { const parts = edges.map((e) => edgeSvg(e, N)); return parts.map((p) => p[0]).join("") + parts.map((p) => p[1]).join(""); };

function edgeSvg(e: DEdge, N: Map<string, DNode>): [line: string, label: string] {
  const p = edgePath(e, N);
  if (!p) return ["", ""];
  if (e.k === "trace") return [`<path d="${p.d}" class="e trace"/>`, ""];
  if (e.k === "link") {
    const m = e.mark === "diamond" ? ` marker-start="url(#ld-dm)"` : e.mark === "none" ? "" : ` marker-end="url(#ld-ar)"`;
    return [`<path d="${p.d}" class="e${e.dash ? " dep" : ""}"${m}/>`, e.label ? text(e.lx ?? 0, e.ly ?? 0, e.label, "elab") : ""];
  }
  const dash = e.k === "derive" || e.k === "satisfy" || e.k === "dep", pts = p.pts;
  const lab: string[] = [];
  const out = [`<path d="${p.d}" class="e${dash ? " dep" : ""}${e.k === "fb" ? " fb" : ""}" ${e.k === "comp" ? `marker-start="url(#ld-dm)"` : `marker-end="url(#ld-ar)"`}/>`];
  if (e.k === "iface") for (const [x, y] of [pts[0], pts[pts.length - 1]]) out.push(`<rect x="${x - 4}" y="${y - 4}" width="8" height="8" class="port"/>`);
  if (e.label) {
    let best = 0, bi = 0;
    for (let i = 0; i < pts.length - 1; i++) { const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); if (d > best) { best = d; bi = i; } }
    const [a, b] = [pts[bi], pts[bi + 1]], horiz = Math.abs(a[1] - b[1]) < 1;
    const lx = e.lx ?? (a[0] + b[0]) / 2 + (horiz ? 0 : 6), ly = e.ly ?? (a[1] + b[1]) / 2 + (horiz ? -6 : 4);
    lab.push(text(lx, ly, e.label, "elab", e.la ?? (horiz ? "middle" : "start")));
    // 兩端不一致：線維持墨色，狀態標在標籤旁
    if (e.bad) lab.push(e.over ? tagSvg(lx, ly - 30, "不一致", "bad") : tagSvg(lx + textW(e.label, 10) * (e.la === "start" ? 1 : 0.5) + 8, ly - 14, "不一致", "bad"));
  }
  return [out.join(""), lab.join("")];
}

/** 畫在框下面的線：追溯，以及關係線與註解的虛線 */
export const isUnder = (e: DEdge) => e.k === "trace" || !!e.under;

/** 區帶：上緣一條髮絲線加標題，沒有框和底色 */
export const backSvg = (spec: Spec): string => [
  ...(spec.zones ?? []).filter((z) => z.label).map((z) => `<line x1="0" x2="${WIDTH}" y1="${z.y}" y2="${z.y}" class="rule"/>${text(0, z.y + 18, z.label, "zl", "start")}`),
  ...(spec.heads ?? []).map((h) => text(h.x, h.y, h.t, "zl", "start")),
].join("");

/** 箭頭（開放箭頭）與組成的實心菱形，形狀同原本的 SysML 圖 */
export const DEFS = `<marker id="ld-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L9 5 L1 9" class="mk"/></marker>`
  + `<marker id="ld-dm" viewBox="0 0 20 12" refX="1" refY="6" markerWidth="18" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 6 L10 1 L19 6 L10 11 Z" class="mk-d"/></marker>`;

export function specHeight(spec: Spec): number {
  let H = 0;
  for (const n of spec.nodes) H = Math.max(H, n.y + nodeH(n));
  for (const z of spec.zones ?? []) H = Math.max(H, z.y + z.h);
  for (const e of spec.edges) for (const p of e.pts ?? []) H = Math.max(H, p[1] + 8);
  return H + 16;
}

/** 圖的左緣與寬度：一般就是 WIDTH；框超出時跟著變寬，才不會被切掉（例如很多次系統或模式） */
export function specSpan(spec: Spec): { x: number; w: number } {
  const x = Math.min(0, ...spec.nodes.map((n) => n.x - 8)), r = Math.max(WIDTH, ...spec.nodes.map((n) => n.x + n.w + 16));
  return { x, w: r - x };
}

/** 整張圖的 SVG 字串（匯出用：白底黑線，不含新增按鈕與協作標示）。xml：存檔時加 XML 宣告 */
export function specToSvg(spec: Spec, opts: { xml?: boolean } = {}): string {
  const H = specHeight(spec), N = new Map(spec.nodes.map((n) => [n.id, n])), m = 16, { x, w } = specSpan(spec);
  return (opts.xml ? `<?xml version="1.0" encoding="UTF-8"?>\n` : "")
    + `<svg xmlns="http://www.w3.org/2000/svg" class="ld" viewBox="${x - m} ${-m} ${w + m * 2} ${H + m * 2}" width="${w + m * 2}" height="${H + m * 2}" role="img" aria-label="${esc(spec.label)}">`
    + `<style>${diagramCss(PRINT)}</style><defs>${DEFS}</defs><rect x="${x - m}" y="${-m}" width="${w + m * 2}" height="${H + m * 2}" fill="${PRINT.bg}"/>`
    + backSvg(spec) + edgesSvg(spec.edges.filter(isUnder), N)
    + spec.nodes.map((n) => nodeSvg(n)).join("") + edgesSvg(spec.edges.filter((e) => !isUnder(e)), N) + `</svg>`;
}
