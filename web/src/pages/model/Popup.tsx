// 蓋在畫面上的小視窗與框旁的按鈕：位置固定在可以看到圖的範圍裡，不會跑出畫面，也會避開手機下方的右欄。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

export interface Rect { left: number; top: number; right: number; bottom: number }
/** 看得到圖的範圍：圖的捲動區，扣掉蓋在上面的工具列和下方的右欄。scroll：算要捲多少，工具列當成已經貼在畫面上緣 */
export function safeArea(canvas: Element | null, scroll = false): Rect {
  const r: Rect = { left: 8, top: 8, right: window.innerWidth - 8, bottom: window.innerHeight - 8 };
  const cut = (b: DOMRect | undefined) => { if (b) { r.left = Math.max(r.left, b.left); r.right = Math.min(r.right, b.right); r.top = Math.max(r.top, b.top); r.bottom = Math.min(r.bottom, b.bottom); } };
  // 圖只限制左右（它只左右捲）；上下看外面的捲動區，圖很矮時按鈕才有地方放
  const area = canvas?.getBoundingClientRect();
  cut(area && new DOMRect(area.x, 0, area.width, window.innerHeight));
  const narrow = window.matchMedia("(max-width: 860px)").matches;
  cut(narrow ? undefined : canvas?.closest(".ld-scroll")?.getBoundingClientRect());
  if (narrow) {
    const side = document.querySelector(".work > .side.right:not([hidden])")?.getBoundingClientRect();
    if (side && side.top < window.innerHeight) r.bottom = Math.min(r.bottom, side.top - 8);
    const hint = canvas?.closest(".ld-wrap")?.querySelector(".ld-hint")?.getBoundingClientRect();
    if (hint && (scroll || hint.top < 120)) r.top = Math.max(r.top, scroll ? hint.height + 56 : hint.bottom); // 捲動後工具列（約 50px）和說明列會貼在畫面上緣
  }
  return r;
}

/** 彈出視窗：Esc 或點外面關閉，關掉後把焦點還給原本的地方 */
export function Popup({ x, y, title, onClose, children }: { x: number; y: number; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, max: 440 });
  const close = useRef(onClose); close.current = onClose;
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const side = window.matchMedia("(max-width: 860px)").matches ? document.querySelector(".work > .side.right:not([hidden])")?.getBoundingClientRect() : undefined;
    const floor = side && side.top > 200 && side.top < window.innerHeight ? side.top - 8 : window.innerHeight - 16;
    const max = Math.min(460, floor - 16), h = Math.min(el.scrollHeight + 2, max);
    const next = { left: Math.max(16, Math.min(x, window.innerWidth - el.offsetWidth - 16)), top: Math.max(16, Math.min(y, floor - h)), max };
    setPos((p) => (p.left === next.left && p.top === next.top && p.max === next.max ? p : next));
  };
  useLayoutEffect(place);
  const again = useRef(place); again.current = place;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, textarea, select, .ld-pick, button")?.focus({ preventScroll: true });
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close.current(); } };
    // 打開視窗的那一次點擊還沒結束，下一輪才開始聽
    const t = setTimeout(() => document.addEventListener("pointerdown", down, true), 0);
    document.addEventListener("keydown", key, true);
    const re = () => again.current();
    window.addEventListener("resize", re);
    // 內容載入後變高（例如刪除預覽）也要重新定位，按鈕才不會跑到畫面外
    const ro = new ResizeObserver(re);
    if (ref.current) ro.observe(ref.current);
    return () => { ro.disconnect(); clearTimeout(t); document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); window.removeEventListener("resize", re); if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div ref={ref} className="ld-pop no-print" role="dialog" aria-label={title} style={{ left: pos.left, top: pos.top, maxHeight: pos.max }}>
      <div className="section-head"><h2 className="section-title">{title}</h2><button type="button" className="tbtn" onClick={onClose}>取消</button></div>
      {children}
    </div>, document.body);
}

/** 跟著某個框的浮動內容：框捲到看不見就不顯示。place 決定放在框的上方（放不下就下方）或蓋在名稱上 */
export function Beside({ svg, node, over, version, children }: { svg: SVGSVGElement | null; node: string; over?: boolean; version: unknown; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    let raf = 0, last = "";
    const place = () => {
      const g = svg && [...svg.querySelectorAll<SVGGElement>("[data-node]")].find((x) => x.dataset.node === node);
      const b = (g?.querySelector(".n") ?? g)?.getBoundingClientRect(), el = ref.current, area = safeArea(svg?.closest(".ld-canvas") ?? null);
      let next: typeof pos = null;
      if (b && el && b.right > area.left && b.left < area.right && b.bottom > area.top && b.top < area.bottom) {
        const w = over ? Math.max(140, Math.min(b.width, area.right - area.left)) : el.offsetWidth, h = el.offsetHeight;
        const left = Math.max(area.left, Math.min(over ? b.left : b.left, area.right - w));
        const above = b.top - h - 8, below = b.bottom + 8;
        const top = over ? Math.min(b.top + 14, area.bottom - h) : above >= area.top ? above : below + h <= area.bottom ? below : Math.max(area.top, Math.min(b.top + 4, area.bottom - h));
        next = { left: Math.round(left), top: Math.round(Math.max(area.top, top)), width: Math.round(w) };
      }
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setPos(next); }
    };
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    place(); later();
    const ro = new ResizeObserver(later);
    if (svg) { ro.observe(svg); const s = svg.closest(".ld-scroll"); if (s) ro.observe(s); }
    const side = document.querySelector(".work > .side.right"); if (side) ro.observe(side);
    document.addEventListener("scroll", later, true); window.addEventListener("resize", later);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); };
  }, [svg, node, over, version]);
  // 還沒算好位置時用透明，不用 visibility：隱藏的輸入框拿不到游標
  return createPortal(<div ref={ref} className="ld-beside no-print" style={pos ? { left: pos.left, top: pos.top, width: over ? pos.width : undefined } : { opacity: 0, pointerEvents: "none", left: 0, top: 0 }}>{children}</div>, document.body);
}
