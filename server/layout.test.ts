// 版面：模型頁與新表格不把整頁撐寬的樣式要留著。
// 這裡只檢查樣式與標記還在，不能取代在瀏覽器量各種寬度。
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
