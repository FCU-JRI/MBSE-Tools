// 需求判定的共用規則（web/src/verdict.ts）：沒有 require constraint 的 holds 一律未判定，各處一致。合成資料，不啟動伺服器。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { analyze } from "./engine.ts";
import { buildVerdicts } from "./calc.ts";
import { exportWorkbook } from "./export.ts";
import { defaultSettings, evaluateFramework, loadFramework } from "./framework.ts";
import { evaluateGates } from "./gates.ts";
import { buildModel } from "../web/src/pages/model/views.ts";
import { VERDICT_TEXT, verdictByRequirement, verdictCounts, verdictKey, verdictOf, worstRow } from "../web/src/verdict.ts";

const lib = fs.readFileSync(path.join(import.meta.dirname, "..", "library", "JRI.sysml"), "utf8");
const run = async (body: string) => {
  const a = await analyze([["JRI.sysml", lib], ["model.sysml", `package Project { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import JRI::*;
    part def '合成機' :> System { attribute m : MassValue = 1 [kg]; } part def '重機' :> System { attribute m : MassValue = 5 [kg]; } part def '空機' :> System { attribute m : MassValue; }
    part good : '合成機'; part heavy : '重機'; part empty : '空機';
    ${body} }`]], []);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const el = (sn: string) => a.elements.find((e) => e.shortName === sn)!;
  return { a, el, of: (sn: string) => verdictKey(verdictByRequirement(a.satisfaction), el(sn)) };
};
const LIMIT = (subj: string) => `subject s0 : ${subj}; require constraint { s0.m <= 2 [kg] }`;
const none = `requirement <'N-1'> '沒有條件' : SystemRequirement { subject s0 : '合成機'; attribute verifyStatus : String = "ok"; } satisfy '沒有條件' by good;`;
const pass = `requirement <'P-1'> '成立' : SystemRequirement { ${LIMIT("'合成機'")} } satisfy '成立' by good;`;

test("規則：沒有 constraint 是未判定；多個滿足者取最差的；沒有滿足者的需求是未判定，其他類別是空的", () => {
  const row = (requirement: string, status: string, noConstraint?: true, subject = "x") => ({ requirement, subject, status, ...(noConstraint ? { noConstraint } : {}) });
  assert.deepEqual([verdictOf(row("a", "holds")), verdictOf(row("a", "holds", true)), verdictOf(row("a", "fails")), verdictOf(row("a", "別的"))], ["holds", "undecided", "fails", "undecided"]);
  const list = [row("a", "fails", undefined, "壞"), row("a", "holds", undefined, "好"), row("b", "holds", true), row("c", "holds")];
  assert.deepEqual([...verdictByRequirement(list)], [["a", "fails"], ["b", "undecided"], ["c", "holds"]]);
  assert.equal(worstRow(list, (x) => x.requirement === "a")!.subject, "壞", "值也用最差那個滿足者的");
  assert.equal(worstRow(list, (x) => x.requirement === "z"), undefined);
  const e = (qualifiedName: string, category: string | null) => ({ qualifiedName, category, kind: "RequirementUsage" });
  const by = verdictByRequirement(list);
  assert.deepEqual([verdictKey(by, e("c", "SystemRequirement")), verdictKey(by, e("z", "SystemRequirement")), verdictKey(by, e("z", "MOP"))], ["holds", "undecided", ""]);
  assert.equal(VERDICT_TEXT[verdictKey(by, e("b", "SystemRequirement"))], "未判定");
  assert.deepEqual(verdictCounts([e("a", "SystemRequirement"), e("z", "SystemRequirement"), e("k", "MOP")], list), { holds: 1, fails: 1, undecided: 2 }, "每條需求算一次，沒有滿足者的也算");
});

test("解析：只有 assume constraint 的需求是未判定；繼承來的 require constraint 照樣判定", async () => {
  const { of } = await run(`
    requirement <'A-1'> '只有前提' : SystemRequirement { subject s0 : '合成機'; assume constraint { s0.m <= 2 [kg] } } satisfy '只有前提' by good;
    requirement def '定義甲' :> SystemRequirement { ${LIMIT("'合成機'")} } requirement def '定義乙' :> '定義甲';
    requirement <'A-2'> '繼承兩層' : '定義乙'; satisfy '繼承兩層' by good;
    requirement <'A-3'> '沒有值' : SystemRequirement { ${LIMIT("'空機'")} } satisfy '沒有值' by empty;
    requirement <'A-4'> '不成立' : SystemRequirement { ${LIMIT("'重機'")} } satisfy '不成立' by heavy;
    ${none} ${pass}`);
  assert.deepEqual(["A-1", "A-2", "A-3", "A-4", "N-1", "P-1"].map(of), ["undecided", "holds", "undecided", "fails", "undecided", "holds"]);
});

test("節點檢查「可計算的需求皆已滿足」：有未判定就不通過；全部判定且滿足才通過", async () => {
  const check = async (body: string) => { const { a } = await run(body); return evaluateGates(a, ["frr"], {}, 0)[0].checks.find((c) => c.label === "可計算的需求皆已滿足")!; };
  const ok = await check(pass), open = await check(pass + none);
  assert.deepEqual([ok.pass, ok.detail], [true, "有滿足者的需求：1 項滿足，0 項不滿足，0 項未判定"]);
  assert.deepEqual([open.pass, open.detail, open.missing.map((m) => m.name)], [false, "有滿足者的需求：1 項滿足，0 項不滿足，1 項未判定", ["N-1 沒有條件"]]);
});

test("框架進度：沒有 constraint 的需求不能讓「計算」與「是否符合需求」完成", async () => {
  const steps = async (body: string) => {
    const { a } = await run(body), f = loadFramework();
    const ev = evaluateFramework(f, { a, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" } });
    const o = ev.layers.find((l) => l.id === "system")!.objects.find((x) => x.name === "合成機")!;
    return ["calc", "meets"].map((id) => o.steps.find((s) => s.id === id)!);
  };
  assert.deepEqual((await steps(pass)).map((s) => s.done), [true, true]);
  const mixed = await steps(pass + none);
  assert.deepEqual(mixed.map((s) => s.done), [false, false]);
  assert.ok(mixed[0].issues.some((i) => i.text.includes("沒有條件") && i.text.includes("沒有 require constraint")));
  assert.match((await steps(none))[0].issues[0].text, /還沒有任何可計算的數值條件/);
});

test("Excel 驗證矩陣、模型頁與判定總覽的結果一致", async () => {
  const { a, el } = await run(`${none} ${pass} requirement <'Z-1'> '沒有滿足者' : SystemRequirement { ${LIMIT("'合成機'")} }`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await exportWorkbook({ id: "syn", name: "合成", kind: "annual", createdAt: "", gates: ["pdr"], manual: {}, signoffs: [] } as any, a, []) as any);
  const rows: string[][] = []; wb.getWorksheet("驗證矩陣")!.eachRow((r) => rows.push((r.values as any[]).slice(1).map((x) => String(x ?? ""))));
  const col = rows[0].indexOf("判定"), cell = (sn: string) => rows.find((r) => r[0].startsWith(`${sn} `))![col];
  assert.deepEqual(["N-1", "P-1", "Z-1"].map(cell), ["未判定", "PASS", "未判定"]);
  const M = buildModel({ project: { gates: ["pdr"] }, analysis: a } as any);
  assert.deepEqual(["N-1", "P-1", "Z-1"].map((sn) => M.U.get(el(sn).id)!.st), [null, "ok", null]);
  // 判定總覽：就算讀得到條件文字，解析結果沒有 constraint 就是未判定；有多個滿足者時用最差的
  const p = el("P-1"), verdicts = (satisfaction: any[]) => buildVerdicts([], { elements: [p] as any, satisfaction, readCondition: async () => ({ param: "s0", expr: "複雜條件" }), bindings: [], simAt: null });
  const r = (status: string, noConstraint?: true) => ({ requirement: p.qualifiedName, subject: "", status, ...(noConstraint ? { noConstraint } : {}) });
  assert.equal((await verdicts([r("holds", true)]))[0].status, "undecided");
  assert.equal((await verdicts([r("holds"), r("fails")]))[0].status, "fails");
  assert.equal((await verdicts([r("holds")]))[0].status, "holds");
});
