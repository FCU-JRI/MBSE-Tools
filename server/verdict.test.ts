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
import { buildModel, layerVerdicts, viewKeyOfPart } from "../web/src/pages/model/views.ts";
import { VERDICT_TEXT, judgedRequirements, overallVerdict, prerunVerdict, verdictByRequirement, verdictCounts, verdictLookup, verdictOf, worstRow } from "../web/src/verdict.ts";

const lib = fs.readFileSync(path.join(import.meta.dirname, "..", "library", "JRI.sysml"), "utf8");
const run = async (body: string) => {
  const a = await analyze([["JRI.sysml", lib], ["model.sysml", `package Project { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import JRI::*;
    part def '合成機' :> System { attribute m : MassValue = 1 [kg]; } part def '重機' :> System { attribute m : MassValue = 5 [kg]; } part def '空機' :> System { attribute m : MassValue; }
    part good : '合成機'; part heavy : '重機'; part empty : '空機';
    ${body} }`]], []);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const el = (sn: string) => a.elements.find((e) => e.shortName === sn)!;
  return { a, el, of: (sn: string) => verdictLookup(a.satisfaction)(el(sn)) };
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
  const of = verdictLookup(list);
  assert.deepEqual([of(e("c", "SystemRequirement")), of(e("z", "SystemRequirement")), of(e("z", "MOP"))], ["holds", "undecided", ""]);
  assert.equal(VERDICT_TEXT[of(e("b", "SystemRequirement"))], "未判定");
  assert.deepEqual(verdictCounts([e("a", "SystemRequirement"), e("b", "SystemRequirement"), e("c", "SystemRequirement"), e("z", "SystemRequirement"), e("k", "MOP")], list), { holds: 1, fails: 1, undecided: 2 }, "每條需求算一次，沒有滿足者的也算");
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
  assert.deepEqual([ok.pass, ok.detail], [true, "1 項滿足，0 項不滿足，0 項未判定"]);
  assert.deepEqual([open.pass, open.detail, open.missing.map((m) => m.name)], [false, "1 項滿足，0 項不滿足，1 項未判定", ["N-1 沒有條件"]]);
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

test("首頁次系統卡：和模型頁那一層的需求同一組；底下零件滿足的也算，每條算一次，其他層的不算", async () => {
  const { a, el } = await run(`
    part def '輕件' :> Component { attribute m : MassValue = 1 [kg]; } part def '重件' :> Component { attribute m : MassValue = 5 [kg]; }
    part def '空件' :> Component { attribute m : MassValue; } part def '內件' :> Component { attribute m : MassValue = 5 [kg]; }
    part def '組件' :> Component { attribute m : MassValue = 1 [kg]; part i1 : '內件'; }
    part def <'SA'> '次甲' :> Subsystem { attribute m : MassValue = 1 [kg]; part p1 : '輕件'; part p2 : '重件'; part p3 : '組件'; part p4 : '空件'; }
    part def <'SB'> '次乙' :> Subsystem { attribute m : MassValue = 1 [kg]; }
    part def '整機' :> System { attribute m : MassValue = 1 [kg]; part sa : '次甲'; part sb : '次乙'; }
    part top : '整機';
    requirement <'C-1'> '次系統自己滿足' : SubsystemRequirement { ${LIMIT("'次甲'")} } satisfy '次系統自己滿足' by top.sa;
    requirement <'C-2'> '底下零件不成立' : SubsystemRequirement { ${LIMIT("'重件'")} } satisfy '底下零件不成立' by top.sa.p2;
    requirement <'C-3'> '底下零件沒有條件' : SubsystemRequirement { subject s0 : '輕件'; } satisfy '底下零件沒有條件' by top.sa.p1;
    requirement <'C-4'> '零件沒有這個值' : SubsystemRequirement { subject s0 : '空件'; require constraint { s0.m <= 2 [kg] } } satisfy '零件沒有這個值' by top.sa.p4;
    requirement <'C-5'> '沒有滿足者' : SubsystemRequirement { ${LIMIT("'次甲'")} }
    #trace dependency from '沒有滿足者' to '次系統自己滿足';
    requirement <'C-6'> '元件層' : ComponentRequirement { ${LIMIT("'內件'")} } satisfy '元件層' by top.sa.p3.i1;
    requirement <'C-7'> '系統層' : SystemRequirement { ${LIMIT("'整機'")} } satisfy '系統層' by top;
    requirement <'C-8'> '次乙的' : SubsystemRequirement { ${LIMIT("'次乙'")} } satisfy '次乙的' by top.sb;`);
  const M = buildModel({ project: { gates: ["pdr"] }, analysis: a } as any), k = (sn: string) => viewKeyOfPart(el(sn).id);
  const inLayer = (sn: string) => M.inView(k(sn)).filter((u) => u.kind === "req").map((u) => u.sn).sort();
  assert.deepEqual(inLayer("SA"), ["C-1", "C-2", "C-3", "C-4", "C-5"], "元件層、系統層和別的次系統的需求不算");
  assert.deepEqual(layerVerdicts(M, k("SA"), a.satisfaction), { holds: 1, fails: 1, undecided: 3 });
  assert.deepEqual([inLayer("SB"), layerVerdicts(M, k("SB"), a.satisfaction)], [["C-8"], { holds: 1, fails: 0, undecided: 0 }]);
  // 同一條需求再多一個不成立的滿足者：只算一次，而且一定是不成立
  const c1 = el("C-1").qualifiedName, more = [...a.satisfaction, { requirement: c1, subject: "另一個", status: "fails" }, { requirement: c1, subject: "再一個", status: "holds" }];
  assert.deepEqual(layerVerdicts(M, k("SA"), more), { holds: 0, fails: 2, undecided: 3 });
  // 和模型頁的需求狀態一致
  for (const u of M.inView(k("SA")).filter((x) => x.kind === "req")) assert.equal({ holds: "ok", fails: "bad", undecided: "open" }[verdictLookup(a.satisfaction)(u.el) as "holds"], u.st === "ok" || u.st === "bad" ? u.st : "open", u.sn);
});

test("需求範圍：評分準則、參考用的需求、定義和共用庫不算；其他類別有 require constraint 才算", () => {
  const e = (qualifiedName: string, category: string | null, x: object = {}) => ({ qualifiedName, category, kind: "RequirementUsage", ...x });
  const els = [e("有", "SystemRequirement"), e("準則", "MOP"), e("準則二", "MOP"), e("量度", "MOP"), e("未分類", null), e("參考", "SystemRequirement", { kind: "ReferenceUsage" }),
    e("定義", "SystemRequirement", { kind: "RequirementDefinition" }), e("共用", "SystemRequirement", { shared: true })];
  const list = [{ requirement: "量度", subject: "", status: "fails" }, { requirement: "準則二", subject: "", status: "holds", noConstraint: true as const },
    { requirement: "參考", subject: "", status: "fails" }, { requirement: "共用", subject: "", status: "fails" }];
  assert.deepEqual(judgedRequirements(els, list).map((x) => [x.el.qualifiedName, x.verdict]), [["有", "undecided"], ["量度", "fails"]]);
  assert.deepEqual(verdictCounts(els, list), { holds: 0, fails: 1, undecided: 1 });
});

test("整體結果（送審預跑）：FAIL 優先；有未判定或沒有需求是未判定；全部成立才是 PASS", () => {
  const n = (holds: number, fails: number, undecided: number) => overallVerdict({ holds, fails, undecided });
  assert.deepEqual([n(2, 1, 3), n(2, 0, 1), n(0, 0, 1), n(0, 0, 0), n(2, 0, 0)], ["fails", "undecided", "undecided", "undecided", "holds"]);
  const p = (holds: number, fails: number, undecided: number, error?: string) => prerunVerdict({ verdicts: { holds, fails, undecided, ...(error ? { error } : {}) } });
  assert.deepEqual([p(2, 0, 0), p(2, 1, 0), p(2, 0, 1), p(0, 0, 0)], ["holds", "fails", "undecided", "undecided"]);
  assert.deepEqual([p(0, 0, 0, "預跑失敗"), p(3, 0, 0, "預跑失敗"), prerunVerdict(null)], [null, null, null], "出錯或沒有預跑，不能變成 PASS");
});

test("沒有滿足者：首頁、FRR 一致，而且不能通過", async () => {
  const { a } = await run(`${pass} requirement <'Z-1'> '沒有滿足者' : SystemRequirement { ${LIMIT("'合成機'")} }`);
  assert.deepEqual(verdictCounts(a.elements, a.satisfaction), { holds: 1, fails: 0, undecided: 1 });
  const c = evaluateGates(a, ["frr"], {}, 0)[0].checks.find((x) => x.label === "可計算的需求皆已滿足")!;
  assert.deepEqual([c.pass, c.detail, c.missing.map((m) => m.name)], [false, "1 項滿足，0 項不滿足，1 項未判定", ["Z-1 沒有滿足者"]]);
});

test("沒有滿足者：擋框架的「計算」與「是否符合需求」；看得出歸屬就只擋那個對象，看不出就每個都擋", async () => {
  const done = async (extra: string) => {
    const { a } = await run(`
      part def <'SA'> '次甲' :> Subsystem { attribute m : MassValue = 1 [kg]; } part def <'SB'> '次乙' :> Subsystem { attribute m : MassValue = 1 [kg]; }
      part def '整機' :> System { part sa : '次甲'; part sb : '次乙'; } part top : '整機';
      requirement <'C-1'> '甲的' : SubsystemRequirement { ${LIMIT("'次甲'")} } satisfy '甲的' by top.sa;
      requirement <'C-2'> '乙的' : SubsystemRequirement { ${LIMIT("'次乙'")} } satisfy '乙的' by top.sb; ${extra}`);
    const f = loadFramework(), ev = evaluateFramework(f, { a, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" } });
    return Object.fromEntries(ev.layers.find((l) => l.id === "subsystem")!.objects.map((o) => [o.name, ["calc", "meets"].map((id) => o.steps.find((s) => s.id === id)!)]));
  };
  const flags = (x: Awaited<ReturnType<typeof done>>) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v.map((s) => s.done)]));
  assert.deepEqual(flags(await done("")), { 次甲: [true, true], 次乙: [true, true] });
  const related = await done(`requirement <'C-3'> '跟甲有關' : SubsystemRequirement { ${LIMIT("'次甲'")} } #trace dependency from '跟甲有關' to '甲的';`);
  assert.deepEqual(flags(related), { 次甲: [false, false], 次乙: [true, true] });
  assert.ok(related["次甲"][0].issues.some((i) => /跟甲有關.*沒有滿足者/.test(i.text)));
  assert.ok(related["次甲"][1].issues.some((i) => /跟甲有關.*沒有滿足者/.test(i.text)));
  assert.deepEqual(flags(await done("requirement <'C-4'> '沒有歸屬' : SubsystemRequirement { doc /* 合成 */ }")), { 次甲: [false, false], 次乙: [false, false] });
  // 評分準則不是需求，不擋
  assert.deepEqual(flags(await done("requirement <'K-1'> '合成準則' : MOP { doc /* 合成 */ }")), { 次甲: [true, true], 次乙: [true, true] });
});

test("FRR：沒有任何可判定的需求不能通過，並提醒；和預跑同一個規則", async () => {
  const fr = async (body: string, shared: [string, string][] = []) => {
    const a = await analyze([["JRI.sysml", lib], ...shared, ["model.sysml", `package Project { private import ISQ::*; private import SI::*; private import JRI::*; ${body} }`]], shared.map(([n]) => n));
    assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
    const c = evaluateGates(a, ["frr"], {}, 0)[0].checks.find((x) => x.label === "可計算的需求皆已滿足")!;
    assert.equal(c.pass, overallVerdict(verdictCounts(a.elements, a.satisfaction)) === "holds", "和送審預跑一致");
    return [c.pass, c.detail, c.missing.length];
  };
  const none = [false, "沒有可判定的需求", 0];
  assert.deepEqual(await fr(""), none, "完全沒有需求");
  assert.deepEqual(await fr("requirement <'K-1'> '合成準則' : MOP { doc /* 合成 */ }"), none, "只有評分準則");
  assert.deepEqual(await fr("requirement def '合成定義' :> SystemRequirement { doc /* 合成 */ }"), none, "只有定義");
  assert.deepEqual(await fr("private import SharedR::*;", [["shared-r.sysml", "package SharedR { private import JRI::*; requirement <'SR-9'> sharedReq : SystemRequirement { doc /* 合成 */ } }"]]), none, "只有共用庫的需求");
  assert.deepEqual(await fr(`part def '合成機' :> System { attribute m : MassValue = 1 [kg]; } part good : '合成機'; ${pass}`), [true, "1 項滿足，0 項不滿足，0 項未判定", 0], "全部成立");
});
