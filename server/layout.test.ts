// 版面：模型頁與新表格不把整頁撐寬的樣式要留著。
// 這裡只檢查樣式與標記還在，量不到按鈕真正的位置，不能取代在瀏覽器量各種寬度與高度。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../web/src/${p}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** 選擇器（完全相同的一段）在這份 CSS 裡的所有宣告；只看 @media 外面的規則。 */
function decls(css: string, selector: string): string {
  const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  return [...top.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim() === selector)).map((m) => m[2]).join(";");
}

test("模型頁：名稱列、圖、原始碼、左欄的樹都不把整頁撐寬", () => {
  const css = read("pages/model.css");
  for (const s of [".model-bar", ".model-main", ".source-drawer", ".pt"]) assert.match(decls(css, s), /contain:\s*inline-size/, s);
  assert.match(decls(css, ".model-bar"), /flex-wrap:\s*wrap/);
  assert.match(decls(css, ".model-bar"), /justify-content:\s*flex-end/, "換行後「匯出」選單往左展開才不會出畫面");
  // 圖改放在畫布裡（滾輪縮放、占滿剩下的空間），沒有左右捲動的容器了：改看畫布的容器可以縮到比內容窄，圖再大也不撐寬
  assert.match(decls(css, ".ld-page"), /min-width:\s*0/, "畫布的容器不會被圖撐寬");
  assert.match(decls(css, ".ld-page"), /min-height:\s*0/);
});

test("模型頁窄螢幕：右欄貼在畫面下緣", () => {
  const narrow = read("pages/model.css").split("@media (max-width: 860px)")[1] ?? "";
  assert.match(narrow, /\.side\.right\s*\{[^}]*position:\s*sticky;\s*bottom:\s*0/);
});

test("FMEA 與新表格在自己的區域內捲動", () => {
  assert.match(decls(read("pages/tables.css"), ".tscroll.fit"), /contain:\s*inline-size/);
  const records = read("pages/tables/Records.tsx"), deliverables = read("Deliverables.tsx");
  for (const n of ["決策", "TPM 追蹤", "候選方案", "模型元素總表"]) assert.ok(records.includes(`<DataTable fit name="${n}"`), n);
  assert.ok(deliverables.includes('<DataTable fit name="FMEA"'), "FMEA");
  assert.match(read("pages/tables/DataTable.tsx"), /tscroll \$\{p\.fit \? "fit" : ""\}/);
});

test("工具列：只捲動中間的元素與關係；復原、全覽、確認刪除、更多固定，確認按鈕會捲進可見範圍", () => {
  const css = read("pages/model.css"), tsx = readFileSync(new URL("../web/src/Diagram.tsx", import.meta.url), "utf8");
  /** 某個 @media 區塊裡的規則 */
  const media = (q: string) => [...css.matchAll(/@media \(([^)]*)\)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g)].filter((m) => m[1] === q).map((m) => m[2]).join("\n");
  const wide = media("min-width: 861px"), narrow = media("max-width: 860px");
  assert.match(decls(wide, ".diagram > .toolbox"), /display:\s*flex;\s*flex-direction:\s*column/);
  assert.match(decls(wide, ".diagram > .toolbox > *"), /flex:\s*none/, "上下的按鈕不會被壓扁");
  const mid = decls(wide, ".diagram > .toolbox > .tool-scroll");
  assert.match(mid, /flex:\s*0 1 auto/, "只有中段會縮");
  assert.match(mid, /min-height:\s*\d+px/); assert.match(mid, /overflow:\s*hidden auto/, "中段自己捲動");
  assert.match(decls(narrow, ".tool-scroll"), /display:\s*contents/, "窄畫面照原本橫排");
  // 中段只包元素與關係：固定的按鈕都在它外面
  const open = tsx.indexOf('<div className="tool-scroll">'), close = tsx.indexOf("</div>}\n        <div className=\"tool-group\" data-tools=\"basic\">");
  assert.ok(open > 0 && close > open, "中段在「復原、全覽」之前結束");
  const inside = tsx.slice(open, close), after = tsx.slice(close, tsx.indexOf("ref={canvasRef}"));
  assert.ok(inside.includes('data-tools="elements"') && inside.includes('data-tools="links"'));
  for (const t of ['text="復原"', 'text="全覽"', 'text="更多"', 'text="確定刪除"', 'text="確定刪除這張圖"', 'text="取消"']) assert.ok(!inside.includes(t) && after.includes(t), `${t} 不在會捲動的中段裡`);
  // 畫面太矮時，兩種確認都會捲進可見範圍
  assert.equal(tsx.split('className="tool-group tool-ask" ref={askRef}').length - 1, 2);
  assert.match(tsx, /useEffect\(\(\) => \{ if \(confirm\) askRef\.current\?\.scrollIntoView\(\{ block: "nearest", inline: "nearest" \}\); \}, \[confirm\]\)/);
});
