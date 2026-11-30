// 工作包 C＋D：模型頁的層級圖資料（web/src/pages/model/views.ts、layout.ts）。全部是合成資料，不啟動伺服器。
// 檢查：一層一張圖、元素歸到對的圖、狀態標籤、風險回頭修正的線、介面兩端不一致有標記、模型地圖的統計、TPM 只取專案啟用的節點。
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../web/src/pages/model/views.ts";
import { specArch, specL1, specL2, specMap } from "../web/src/pages/model/layout.ts";

let n = 0;
type Raw = { kind: string; category?: string | null; name: string; sn?: string; pkg: string; owner?: string; attrs?: Record<string, string>; tags?: string[]; typeIds?: string[]; doc?: string };
const els: any[] = [], rels: any[] = [];
const el = (r: Raw) => {
  const id = `e${++n}`;
  els.push({ id, kind: r.kind, category: r.category ?? null, name: r.name, shortName: r.sn ?? null, qualifiedName: `${r.pkg}::${r.name}`, owner: r.owner ?? r.pkg, doc: r.doc ?? "",
    types: [], typeIds: r.typeIds ?? [], file: "model.sysml", shared: false, attrs: { why: "合成", judge: "合成", ...(r.attrs ?? {}) }, tags: r.tags ?? [], line: null });
  return id;
};
const rel = (kind: string, from: string, to: string, form?: string) => rels.push({ kind, from, to, line: null, ...(form ? { form } : {}) });

// 結構：系統 S（次系統 A、B）；A 底下元件 C（C 底下元件 D）
const S = el({ kind: "PartDefinition", category: "System", name: "合成系統", sn: "SYS", pkg: "Project::Sys", attrs: { mass: "7 [kg]", massBudget: "8 [kg]" } });
const A = el({ kind: "PartDefinition", category: "Subsystem", name: "次甲", sn: "SUB-A", pkg: "Project::Sys", attrs: { mass: "3 [kg]", massBudget: "3.5 [kg]" } });
const B = el({ kind: "PartDefinition", category: "Subsystem", name: "次乙", sn: "SUB-B", pkg: "Project::Sys", attrs: { mass: "2 [kg]", massBudget: "2.5 [kg]" } });
const C = el({ kind: "PartDefinition", category: "Component", name: "元丙", sn: "CMP-C", pkg: "SubA", attrs: { mass: "1.2 [kg]", massBudget: "1 [kg]" } });
const D = el({ kind: "PartDefinition", category: "Component", name: "元丁", sn: "CMP-D", pkg: "SubA", attrs: { mass: "0.5 [kg]" } });
el({ kind: "PartUsage", name: "次甲", pkg: "x", owner: S, typeIds: [A] });
el({ kind: "PartUsage", name: "次乙", pkg: "x", owner: S, typeIds: [B] });
el({ kind: "PartUsage", name: "元丙", pkg: "x", owner: A, typeIds: [C] });
el({ kind: "PartUsage", name: "元丁", pkg: "x", owner: C, typeIds: [D] });
// 需求：各層一條，滿足者決定在哪張圖
const MR = el({ kind: "RequirementUsage", category: "MissionRequirement", name: "任務需求", sn: "MR-1", pkg: "Project::M" });
const SR = el({ kind: "RequirementUsage", category: "SystemRequirement", name: "系統需求", sn: "SR-1", pkg: "Project::Sys", attrs: { verifyStatus: "pend" } });
const SSR = el({ kind: "RequirementUsage", category: "SubsystemRequirement", name: "次系統需求", sn: "SSR-1", pkg: "SubA", attrs: { verifyStatus: "ok" } });
const CR = el({ kind: "RequirementUsage", category: "ComponentRequirement", name: "元件需求", sn: "CR-1", pkg: "SubA" });
rel("satisfy", S, SR); rel("satisfy", A, SSR); rel("satisfy", D, CR); rel("derive", SR, MR); rel("derive", SSR, SR);
// 次甲的迴圈：方案（兩個候選）、準則、分數、決策（喊卡）、風險回頭修正
const ALT = el({ kind: "PartDefinition", category: "DesignAlternative", name: "甲方案", sn: "ALT-A", pkg: "SubA", attrs: { layer: "subsystem" } });
const V1 = el({ kind: "PartUsage", name: "甲一", pkg: "x", owner: ALT, attrs: { score_K_1: "4.0", adjusted_K_1: "5.0" } });
el({ kind: "PartUsage", name: "甲二", pkg: "x", owner: ALT, attrs: { score_K_1: "3.0", rejectWhy: "合成否決" } });
const K = el({ kind: "RequirementUsage", category: "MOP", name: "準則", sn: "K-1", pkg: "SubA", attrs: { weight: "2.0" } });
rel("trace", ALT, K); rel("trace", ALT, SSR);
const DEC = el({ kind: "ItemUsage", category: "DesignDecision", name: "甲決策", sn: "DD-A", pkg: "SubA", attrs: { layer: "subsystem", releaseStatus: "hold", holdReason: "合成：待測" } });
rel("trace", DEC, ALT); rel("trace", DEC, V1);
const R1 = el({ kind: "ItemUsage", category: "Risk", name: "甲風險", sn: "R-A", pkg: "SubA", attrs: { layer: "subsystem", likelihood: "3", severity: "4", residualLikelihood: "1", residualSeverity: "4", fixNote: "改了元丙" } });
rel("fix", R1, ALT);
// 系統層介面：兩端由連接埠短名 IF-1-A／IF-1-B 推出，參數不一致
const IF1 = el({ kind: "InterfaceUsage", category: "Interface", name: "合成介面", sn: "IF-1", pkg: "x", owner: S, attrs: { kind: "資料", param1: "頻寬", param1A: "40", param1B: "30", param1Ok: "false" } });
el({ kind: "PortUsage", name: "IF-1", sn: "IF-1-A", pkg: "x", owner: A });
el({ kind: "PortUsage", name: "IF-1", sn: "IF-1-B", pkg: "x", owner: B });
// 掛在系統層介面上、但屬於次甲的風險：同層找不到鄰居時，回到同套件的次甲
const R2 = el({ kind: "ItemUsage", category: "Risk", name: "介面風險", sn: "R-B", pkg: "SubA", attrs: { layer: "subsystem", likelihood: "2", severity: "2" } });
rel("trace", R2, IF1);
// TPM：專案只啟用提案與 PDR，CDR 的值不顯示
const T = el({ kind: "AttributeUsage", name: "質量", sn: "TPM-1", pkg: "x", owner: A, tags: ["TPM"], attrs: { target: "≤ 3.5 kg", atProposal: "3.4", atPDR: "3.1", atCDR: "3.0" } });

const view: any = { project: { gates: ["proposal", "pdr"] }, analysis: { elements: els, relations: rels, satisfaction: [], diagnostics: [], ok: true } };
const M = buildModel(view);
const key = (id: string) => `p:${id}`;

test("一層一張圖：任務定義、任務剖面、系統、次系統、有組成零件的元件", () => {
  assert.deepEqual(M.views.map((v) => v.k).slice(0, 3), ["L1", "L2", key(S)]);
  assert.deepEqual(M.views.map((v) => v.k).slice(3).sort(), [key(A), key(B), key(C)].sort());
  assert.equal(M.V.get(key(C))!.layer, 5);
  assert.equal(M.V.get(key(C))!.parent, key(A), "元件圖的上一層是次系統圖");
  assert.equal(M.V.get(key(S))!.parent, "L2");
});

test("元素歸到對的圖：需求看滿足者、方案與決策順著關係、TPM 與介面看所在定義", () => {
  assert.equal(M.viewOf.get(MR), "L1");
  assert.equal(M.viewOf.get(SR), key(S));
  assert.equal(M.viewOf.get(SSR), key(A));
  assert.equal(M.viewOf.get(CR), key(C), "元件需求由更下層的元丁滿足，歸到元丙的圖");
  for (const x of [ALT, DEC, R1, `trade:${ALT}`, T]) assert.equal(M.viewOf.get(x), key(A), M.U.get(x)?.sn ?? x);
  assert.equal(M.viewOf.get(IF1), key(S));
  assert.equal(M.viewOf.get(R2), key(A), "系統層介面上的次系統風險回到同套件的次甲");
});

test("方案、比較表、決策：選定的候選、調整分數、喊卡", () => {
  const alt = M.U.get(ALT)!;
  assert.deepEqual(alt.variants.map((v) => [v.name, v.picked, v.rejectWhy]), [["甲一", true, ""], ["甲二", false, "合成否決"]]);
  const trade = M.U.get(`trade:${ALT}`)!;
  // 準則＝連到方案的需求（工具的既有規則）：合成的 MOP 準則，加上方案追溯到的次系統需求（沒有權重時算 1）
  assert.deepEqual(trade.crit.map((c) => [c.name, c.w]), [["準則", 2], ["次系統需求", 1]]);
  assert.equal(M.U.get(DEC)!.gate, "hold");
  assert.equal(M.U.get(DEC)!.chosen, "甲一");
});

test("次系統圖：狀態標籤、回頭修正線、計算框帶入模型值", () => {
  const s = specArch(M, key(A));
  const node = (id: string) => s.nodes.find((x) => x.id === id)!;
  assert.deepEqual(node(SSR).badge, ["待驗證", "pend"], "手動標 ok、沒有 constraint 的需求不算通過");
  assert.deepEqual(node(DEC).badge, ["喊卡中", "hold"]);
  assert.ok(s.edges.some((e) => e.k === "fb"), "風險回頭修正有回到方案的線");
  assert.ok(s.nodes.some((x) => x.id === "it1" && x.name.includes("R-A")), "回頭修正多一版設計示意");
  const calc = node("calc").lines.join("\n");
  assert.match(calc, /質量 m\(次甲\) = Σ 子零件 ≤ 配額/);
  assert.match(calc, /2×5 \+ 1×0 = 10/, "加權總分用調整後分數");
  assert.match(calc, /3×4 = 12 → 1×4 = 4/);
  assert.equal(s.zones!.length, 3);
  assert.deepEqual(s.zones![0].add, [{ label: "需求", category: "SubsystemRequirement" }]);
});

test("系統圖：介面兩端不一致有標記；TPM 只取專案啟用的節點", () => {
  const s = specArch(M, key(S));
  const e = s.edges.find((x) => x.k === "iface")!;
  assert.equal(e.bad, true);
  assert.match(e.label!, /IF-1 合成介面 ⚠/);
  assert.deepEqual(M.U.get(T)!.vals.map((v) => [v.gate, v.v]), [["proposal", 3.4], ["pdr", 3.1]]);
});

test("模型地圖：一層一列，框上需求數、待驗證數、決策狀態、質量配額", () => {
  const s = specMap(M);
  const sys = s.nodes.find((x) => x.id === `s:${S}`)!;
  assert.ok(sys.lines.includes("需求 1 條（待驗證 1）"));
  assert.ok(sys.lines.some((l) => l.includes("質量 7／配額 8 kg")));
  assert.deepEqual(s.nodes.find((x) => x.id === `b:${A}`)!.badge, ["喊卡中", "hold"]);
  assert.ok(s.nodes.some((x) => x.id === `c:${C}`), "元件列出現元丙");
  assert.ok(s.edges.some((x) => x.f === `s:${S}` && x.t === `b:${A}` && x.k === "comp"));
  assert.equal(specL1(M).nodes.length, 1);
  assert.equal(specL2(M).nodes.filter((x) => x.id === "in").length, 1, "第 2 層有上一層的任務需求框");
});

test("審查報告與匯出：用同一套層級圖產生 SVG（G 包）", async () => {
  const { specToSvg } = await import("../web/src/pages/model/svgString.ts");
  const svg = specToSvg(specMap(M), { xml: true });
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*aria-label="模型地圖"/);
  assert.match(svg, /class="n n-out"/);
  assert.match(svg, />喊卡中</);
  assert.doesNotMatch(svg, /ld-add|pz-ring/, "匯出不含新增按鈕與協作標示");
  const { buildReport } = await import("./report.ts");
  const r = buildReport({ id: "syn", name: "合成", kind: "annual", createdAt: "", gates: ["proposal", "pdr"], manual: {}, signoffs: [] } as any, view.analysis, [], { tasks: [], costs: [], people: [], docs: [], milestones: {} } as any, { bindings: [], result: null } as any, "pdr", "abc1234");
  const figs = r.sections.filter((s) => s.svg).map((s) => s.heading);
  assert.ok(figs.includes("3.1　結構分解"), "結構分解的圖是模型地圖");
  assert.ok(figs.some((h) => h.startsWith("第 4 層")), "附錄列出各層層級圖");
  assert.ok(r.sections.find((s) => s.heading === "3.1　結構分解")!.svg!.includes('aria-label="模型地圖"'));
  // 報告和畫面讀同一份計算結果與門檻：每一張層級圖都和畫面那一張相同，計算框的標籤才不會互相矛盾
  const { specFor } = await import("../web/src/pages/model/layout.ts");
  const live = { budget: [], verdicts: [], iterations: [], fmeaThreshold: 1 };
  const r2 = buildReport({ id: "syn", name: "合成", kind: "annual", createdAt: "", gates: ["proposal", "pdr"], manual: {}, signoffs: [] } as any, view.analysis, [], { tasks: [], costs: [], people: [], docs: [], milestones: {} } as any, { bindings: [], result: null } as any, "pdr", "abc1234", live);
  for (const v of M.views.filter((x) => x.layer >= 3)) {
    const heading = v.title.replace(/\s+/g, " ");
    const svgOf = (x: typeof r) => x.sections.find((q) => q.heading === heading)!.svg;
    assert.equal(svgOf(r2), specToSvg(specFor(M, v.k, live)!));
  }
  assert.ok(r2.sections.some((q) => q.svg?.includes("門檻 ≤ 1") && !q.svg.includes("全部符合")), "用專案設定的門檻");
});

test("框架：元件層只有有組成零件的元件才當迴圈對象（Mars 2026-11-27）", async () => {
  const { evaluateFramework, loadFramework, defaultSettings } = await import("./framework.ts");
  const f = loadFramework();
  const ev = evaluateFramework(f, { a: view.analysis, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" } });
  const comp = ev.layers.find((l: any) => l.subject === "Component" || l.id === "detailDesign")!;
  assert.deepEqual(comp.objects!.map((o: any) => o.name), ["元丙"], "元丙有組成零件（元丁），元丁沒有，不算");
});

test("喊卡範圍：只列同一棵子樹（所在層與上層鏈）的喊卡決策", async () => {
  const { holdScope } = await import("../web/src/pages/model/views.ts");
  assert.deepEqual(holdScope(M, SSR), [DEC], "次甲的需求看得到次甲的喊卡");
  assert.deepEqual(holdScope(M, CR), [DEC], "元丙（次甲的下層）也看得到");
  assert.deepEqual(holdScope(M, SR), [], "系統層不在次甲之下");
  assert.deepEqual(holdScope(M, B), [], "次乙不在同一棵子樹");
  assert.deepEqual(holdScope(M, C), [DEC], "元丙本身的圖在次甲之下");
});

test("框架：設計方案經由方案比較表（套件）連到本層需求，也算有設計提案（Mars 2026-11-27）", async () => {
  const { evaluateFramework, loadFramework, defaultSettings } = await import("./framework.ts");
  const xs: any[] = [], rs: any[] = [];
  const mk = (kind: string, category: string | null, name: string, owner: string | null = null, typeIds: string[] = []) => { const id = `x${xs.length + 1}`; xs.push({ id, kind, category, name, shortName: name, qualifiedName: `P::${name}`, owner, doc: "", types: [], typeIds, file: "m.sysml", shared: false, attrs: {}, tags: [], line: null }); return id; };
  const sys = mk("PartDefinition", "System", "S"), sub = mk("PartDefinition", "Subsystem", "B");
  mk("PartUsage", null, "b", sys, [sub]);
  const req = mk("RequirementUsage", "SubsystemRequirement", "SSR-B");
  rs.push({ kind: "satisfy", from: sub, to: req });
  const alt = mk("PartDefinition", "DesignAlternative", "ALT-B"); mk("PartUsage", null, "甲", alt); mk("PartUsage", null, "乙", alt);
  const crit = mk("RequirementUsage", "MOP", "TS-B-1");
  rs.push({ kind: "trace", from: alt, to: crit });
  const f = loadFramework();
  const run = () => evaluateFramework(f, { a: { ok: true, diagnostics: [], elements: xs, relations: rs, satisfaction: [] } as any, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" } });
  const proposal = () => run().layers.find((l: any) => l.id === "subsystem")!.objects![0].steps.find((s: any) => s.id === "proposal")!.done;
  assert.equal(proposal(), false, "方案只連到評分準則時，還不算");
  const pkg = mk("Package", null, "TS-B");
  rs.push({ kind: "trace", from: pkg, to: alt }, { kind: "trace", from: pkg, to: req });
  assert.equal(proposal(), true, "比較表套件連到方案與本層需求，算有設計提案");
});

test("層級圖的畫法：黑白、角色用線型分，彩色只用在狀態；匯出是白底黑線", async () => {
  const { diagramCss, nodeSvg, SCREEN, specToSvg } = await import("../web/src/pages/model/svgString.ts");
  assert.doesNotMatch(diagramCss(SCREEN), /#[0-9a-f]{3,8}\b/i, "畫面只用網站的 token");
  const box = (tone: any, def = false) => nodeSvg({ id: "n", x: 0, y: 0, w: 100, name: "<名稱>&", lines: [], tone, def });
  assert.match(box("in"), /class="n n-in"/); assert.match(box("table"), /class="n n-table"/);
  assert.match(box("out"), /class="n-inner"/, "往下交是雙線框");
  assert.doesNotMatch(box("build"), /n-inner/);
  assert.match(box("build"), /rx="10"/, "使用是圓角"); assert.match(box("build", true), /rx="0"/, "定義是直角");
  assert.match(box("build"), /&lt;名稱&gt;&amp;/, "文字有跳脫");
  const svg = specToSvg(specArch(M, key(S)), { xml: true });
  const colors = new Set(svg.match(/#[0-9a-f]{6}\b/gi)!.map((c) => c.toLowerCase()));
  assert.deepEqual([...colors].sort(), ["#000000", "#111111", "#555555", "#ff3355", "#ffb000", "#ffffff"], "白底黑線加兩個狀態色");
  assert.doesNotMatch(svg, /var\(--/, "匯出不依賴網站的 CSS");
  assert.match(svg, /tg-bad[^>]*>.*不一致/, "不一致用狀態標籤");
  assert.doesNotMatch(svg, /ld-add|pz-ring/, "匯出不含新增按鈕與協作標示");
});

test("計算框的標籤：有不符合、N 項未判定、全部符合三種；每一列都寫出結果", async () => {
  const { calcBadge, calcLines } = await import("../web/src/pages/model/layout.ts");
  const row = (ok?: boolean) => ({ t: "合成條件", s: "合成值", ok });
  assert.deepEqual(calcBadge([row(true), row(undefined), row(false)]), ["有不符合", "bad"], "有不符合優先");
  assert.deepEqual(calcBadge([row(true), row(undefined), row(undefined)]), ["2 項未判定", "pend"], "未判定不算通過");
  assert.deepEqual(calcBadge([row(true), row(true)]), ["全部符合", "ok"]);
  assert.equal(calcBadge([]), null, "沒有任何項目就不給標籤");
  const lines = calcLines([row(true), row(false), row(undefined), { t: "很長的條件".repeat(30), s: "" }], 300);
  assert.deepEqual(lines.filter((l) => l.startsWith("合成條件")), ["合成條件　✓", "合成條件　✗", "合成條件　未判定"]);
  assert.match(lines[lines.length - 1], /…　未判定$/, "條件太長時截短條件，不截掉結果");
});

test("本層需求沒有進計算框：待驗證與沒有狀態算未判定，不通過算不符合，已通過不重複列", async () => {
  const { calcBadge, calcRows, openReqRows, viewStats } = await import("../web/src/pages/model/layout.ts");
  const req = (id: string, st: any): any => ({ id, kind: "req", sn: id, name: "合成需求", st });
  const rows = openReqRows([req("A", "pend"), req("B", null), req("C", "ok"), req("D", "pend")], new Set(["D"]));
  assert.deepEqual(rows.map((r) => [r.t, r.ok]), [["A 合成需求", undefined], ["B 合成需求", undefined]], "已經在計算框裡的 D 不重複算");
  assert.deepEqual(calcBadge([{ ok: true }, ...rows]), ["2 項未判定", "pend"]);
  assert.deepEqual(calcBadge(openReqRows([req("E", "bad"), req("F", "pend")], new Set())), ["有不符合", "bad"]);
  // 系統層只有一條待驗證的需求：計算列裡看得到，模型地圖也算進待驗證
  assert.ok(calcRows(M, M.inView(key(S)), { owner: S }).some((r) => r.t === "SR-1 系統需求" && r.ok === undefined));
  assert.equal(viewStats(M, key(C)).pend, 1, "沒有狀態的需求也是待驗證");
});

test("質量與 TPM：缺資料是未判定，不是通過", async () => {
  const { calcRows, massRow } = await import("../web/src/pages/model/layout.ts");
  const u = (mass: number | null, alloc: number | null = null): any => ({ name: "合成", mass, alloc });
  assert.equal(massRow(u(null, 3), [u(1), u(1)])[0].ok, true);
  assert.equal(massRow(u(null, 3), [u(2), u(2)])[0].ok, false);
  assert.equal(massRow(u(null, 3), [u(1), u(null)])[0].ok, undefined, "還有零件沒有質量");
  assert.equal(massRow(u(null, 3), [u(4), u(null)])[0].ok, false, "已知的加總已經超過");
  assert.equal(massRow(u(null, null), [u(1)])[0].ok, undefined, "沒有配額");
  const tpm: any = { kind: "tpm", sn: "TPM-X", name: "合成", vals: [], thr: 3, dir: "le", unit: "kg" };
  assert.equal(calcRows(M, [tpm], {})[0].ok, undefined, "還沒有值的 TPM 也要列出來");
});

test("需求狀態以 constraint 為準：沒有 constraint 的 holds 不算通過，標示不能蓋過判定", async () => {
  const fs = await import("node:fs"), path = await import("node:path");
  const { analyze } = await import("./engine.ts");
  const { reqStatus } = await import("../web/src/pages/model/views.ts");
  const lib = fs.readFileSync(path.join(import.meta.dirname, "..", "library", "JRI.sysml"), "utf8");
  const a = await analyze([["JRI.sysml", lib], ["model.sysml", `package Project {
    private import ScalarValues::*; private import ISQ::*; private import SI::*; private import JRI::*;
    part def '合成機' :> System { attribute m : MassValue = 1 [kg]; attribute n : MassValue; }
    requirement def '合成定義' :> SystemRequirement { subject x0 : '合成機'; require constraint { x0.m <= 2 [kg] } }
    requirement <'Q-1'> '沒有條件' : SystemRequirement { subject x0 : '合成機'; }
    requirement <'Q-2'> '成立' : SystemRequirement { subject x0 : '合成機'; require constraint { x0.m <= 2 [kg] } }
    requirement <'Q-3'> '繼承條件' : '合成定義';
    requirement <'Q-4'> '不成立' : SystemRequirement { subject x0 : '合成機'; attribute verifyStatus : String = "ok"; require constraint { x0.m >= 2 [kg] } }
    requirement <'Q-5'> '沒有值' : SystemRequirement { subject x0 : '合成機'; attribute verifyStatus : String = "ok"; require constraint { x0.n <= 2 [kg] } }
    requirement <'Q-6'> '手動標通過' : SystemRequirement { subject x0 : '合成機'; attribute verifyStatus : String = "ok"; }
    requirement <'Q-7'> '手動標不通過' : SystemRequirement { subject x0 : '合成機'; attribute verifyStatus : String = "bad"; }
    requirement <'Q-8'> '手動標而且沒有滿足者' : SystemRequirement { subject x0 : '合成機'; attribute verifyStatus : String = "ok"; }
    part inst : '合成機';
    satisfy '手動標通過' by inst; satisfy '手動標不通過' by inst;
    satisfy '沒有條件' by inst; satisfy '成立' by inst; satisfy '繼承條件' by inst; satisfy '不成立' by inst; satisfy '沒有值' by inst;
  }`]], []);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const el = (sn: string) => a.elements.find((e: any) => e.shortName === sn)! as any;
  const sat = (sn: string) => a.satisfaction.find((x) => x.requirement === el(sn).qualifiedName)!;
  assert.deepEqual([sat("Q-1").status, sat("Q-1").noConstraint], ["holds", true], "解析器對沒有條件的需求仍回報 holds");
  assert.equal(sat("Q-3").noConstraint, undefined, "從定義繼承的條件也算");
  assert.deepEqual(["Q-1", "Q-2", "Q-3", "Q-4", "Q-5"].map((sn) => reqStatus(el(sn), a.satisfaction)), [null, "ok", "ok", "bad", "pend"]);
  // 手動標的 ok／bad：沒有 constraint 就是未判定；值留在模型裡。圖、計算框、報告、Excel 一致
  const manual = ["Q-6", "Q-7", "Q-8"];
  assert.deepEqual(manual.map((sn) => reqStatus(el(sn), a.satisfaction)), [null, null, null]);
  assert.deepEqual(manual.map((sn) => el(sn).attrs.verifyStatus), ["ok", "bad", "ok"], "標示留著當紀錄");
  const { calcBadge, openReqRows, stBadge } = await import("../web/src/pages/model/layout.ts");
  const MM = buildModel({ project: { gates: ["pdr"] }, analysis: a } as any), units = manual.map((sn) => MM.U.get(el(sn).id)!);
  assert.deepEqual(units.map((u) => stBadge(u.st)), Array(3).fill(["待驗證", "pend"]));
  assert.deepEqual(calcBadge(openReqRows(units, new Set())), ["3 項未判定", "pend"]);
  // 報告的需求表與 Excel 用同一個規則：沒有條件的需求是未判定，不能寫成滿足
  const { verdictByRequirement } = await import("../web/src/verdict.ts");
  const v = verdictByRequirement(a.satisfaction);
  assert.deepEqual(["Q-1", "Q-2", "Q-4", "Q-5"].map((sn) => v.get(el(sn).qualifiedName)), ["undecided", "holds", "fails", "undecided"]);
  const many = (...st: string[]) => verdictByRequirement(st.map((status) => ({ requirement: "R", subject: "", status }))).get("R");
  assert.deepEqual([many("fails", "holds"), many("undecided", "holds"), many("holds", "holds")], ["fails", "undecided", "holds"], "多個滿足者取最差的");
  const { buildReport } = await import("./report.ts"), { exportWorkbook } = await import("./export.ts"), ExcelJS = (await import("exceljs")).default;
  const project: any = { id: "syn", name: "合成", kind: "annual", createdAt: "", gates: ["pdr"], manual: {}, signoffs: [] };
  const rep = buildReport(project, a, [], { tasks: [], costs: [], people: [], docs: [], milestones: {} } as any, { bindings: [], result: null } as any, "pdr", "");
  const table = rep.sections.find((q) => q.heading.startsWith("4.1"))!.table!;
  assert.equal(table.rows.find((r) => r[0] === "Q-1")!.at(-1), "未判定"); assert.equal(table.rows.find((r) => r[0] === "Q-2")!.at(-1), "滿足");
  for (const sn of manual) assert.equal(table.rows.find((r) => r[0] === sn)!.at(-1), "未判定", sn);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await exportWorkbook(project, a, []) as any);
  const cells: string[][] = []; wb.eachSheet((ws) => ws.eachRow((r) => cells.push((r.values as any[]).slice(1).map((x) => String(x ?? "")))));
  const q1 = cells.filter((r) => r[0] === "Q-1" || r[0] === "Q-1 沒有條件");
  assert.ok(q1.some((r) => r.includes("未判定")) && !q1.some((r) => r.includes("滿足") || r.includes("PASS")));
  for (const sn of manual) { const rows = cells.filter((r) => r[0] === sn || r[0]?.startsWith(`${sn} `)); assert.ok(rows.some((r) => r.includes("未判定")) && !rows.some((r) => r.includes("滿足") || r.includes("不滿足") || r.includes("PASS") || r.includes("FAIL")), sn); }
  assert.equal("constrained" in a, false, "內部資料不放進 API");
});

test("折行與標籤：數值和短括號不拆開、標點不放行首；連線標籤放得進兩個框之間", async () => {
  const { textW, wrap } = await import("../web/src/pages/model/layout.ts");
  for (let w = 120; w <= 420; w += 10) {
    const lines = wrap("1.10 + 0.70 + 0.30 = 2.10 kg ≤ 3.00 kg（餘裕 0.90），已完成「合成」確認。", w);
    assert.ok(lines.some((l) => l.includes("（餘裕 0.90）")), `寬 ${w}：短括號不拆開`);
    assert.ok(lines.every((l) => !/^[），。；：、」]/.test(l) && !/[（「]$/.test(l)), `寬 ${w}：標點位置`);
    assert.ok(lines.every((l) => textW(l, 10.5) <= w - 16 + 0.01), `寬 ${w}：不超出框`);
    assert.equal(lines.join("").replace(/\s/g, ""), "1.10 + 0.70 + 0.30 = 2.10 kg ≤ 3.00 kg（餘裕 0.90），已完成「合成」確認。".replace(/\s/g, ""), "內容不漏");
  }
  for (let w = 130; w <= 420; w += 10) {
    const flat = wrap("反應時間應 ≤ 1.5 s，間距 ≤ 3 cm/px；x = 1.2 kg（<= 2.0 [kg]，餘裕 0.8）；場地 30×30 m", w);
    for (const q of ["≤ 1.5 s", "≤ 3 cm/px", "= 1.2 kg", "<= 2.0 [kg]", "餘裕 0.8）", "30×30 m"]) assert.ok(flat.some((l) => l.includes(q)), `寬 ${w}：「${q}」不拆開（${flat.join("｜")}）`);
  }
  const s = specArch(M, key(A));
  for (const name of ["«derive»", "評分", "R-A", "帶入"]) {
    const e = s.edges.find((x) => x.label === name)!;
    assert.ok(e?.pts, `${name} 用直線`);
    assert.equal(e.pts![0][1], e.pts![1][1], `${name} 是水平線`);
    assert.ok(Math.abs(e.pts![1][0] - e.pts![0][0]) >= textW(name, 10) + 12, `${name} 放得進框與框之間`);
  }
});

test("比較表：有候選還沒評分時是未判定，不是不符合", async () => {
  const { calcRows } = await import("../web/src/pages/model/layout.ts");
  const v = (name: string, picked: boolean, score?: number): any => ({ id: name, name, picked, scores: score == null ? {} : { k: score }, adj: {} });
  const ok = (...variants: any[]) => calcRows(M, [{ kind: "trade", sn: "T", name: "合成", crit: [{ id: "k", w: 1 }], variants } as any], {})[0].ok;
  assert.equal(ok(v("甲", true), v("乙", false)), undefined);
  assert.equal(ok(v("甲", true, 3), v("乙", false)), undefined);
  const part: any = { kind: "trade", sn: "T", name: "合成", crit: [{ id: "k", w: 1 }, { id: "j", w: 1 }], variants: [v("甲", true, 3), v("乙", false, 2)] };
  assert.equal(calcRows(M, [part], {})[0].ok, undefined, "只評了一部分準則也是未判定，缺的不能當 0 分");
  assert.equal(ok(v("甲", true, 3), v("乙", false, 2)), true);
  assert.equal(ok(v("甲", true, 2), v("乙", false, 3)), false);
});

test("第 2 層：上一層給的任務需求還沒通過時，計算框不能顯示全部符合", async () => {
  const { calcBadge, calcRows } = await import("../web/src/pages/model/layout.ts");
  const mr = (st: any): any => ({ id: "m1", kind: "req", sn: "M-1", name: "合成任務需求", st });
  assert.deepEqual(calcBadge(calcRows(M, [], { reqs: [mr("pend")] })), ["1 項未判定", "pend"]);
  assert.deepEqual(calcBadge(calcRows(M, [], { reqs: [mr("bad")] })), ["有不符合", "bad"]);
  // 第 2 層有方案時才有計算框：實際畫出來的框也要列出任務需求
  const M2 = { ...M, inView: () => M.list.filter((u) => u.kind === "alt").slice(0, 1) };
  const calc = specL2(M2).nodes.find((x) => x.id === "calc");
  assert.ok(calc?.lines.some((l) => l.startsWith("MR-1") && l.endsWith("未判定")));
  assert.notDeepEqual(calc!.badge, ["全部符合", "ok"]);
});

test("走通道的連線：端點不重疊，同一對框之間的線不交叉", async () => {
  const { portXs } = await import("../web/src/pages/model/layout.ts");
  const n = (x: number): any => ({ id: `n${x}`, x, y: 0, w: 200, name: "", lines: [], tone: "build" });
  const [a, b, c] = [n(0), n(300), n(600)];
  const links = [{ a, b }, { a: b, b: a }, { a, b: c }, { a: c, b }, { a, b }], xs = portXs(links);
  const all = xs.flatMap((x) => [x.xa, x.xb]);
  assert.equal(new Set(all).size, all.length, "每個端點位置都不同");
  links.forEach((l, i) => { for (const [box, x] of [[l.a, xs[i].xa], [l.b, xs[i].xb]] as const) assert.ok(x >= box.x + 12 && x <= box.x + box.w - 12, "端點在框邊上"); });
  // 同一對框：一條完全包在另一條裡面，不會交錯
  const span = [0, 1, 4].map((i) => [Math.min(xs[i].xa, xs[i].xb), Math.max(xs[i].xa, xs[i].xb)]).sort((p, q) => (p[1] - p[0]) - (q[1] - q[0]));
  for (let i = 1; i < span.length; i++) assert.ok(span[i][0] < span[i - 1][0] && span[i][1] > span[i - 1][1]);
});
