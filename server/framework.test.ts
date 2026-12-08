// 框架定義檔 framework/jri.json 的一致性檢查。不啟動伺服器。
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadFramework, stepsOf, validateFramework } from "./framework.ts";
import type { Framework } from "./framework.ts";
import { CATEGORIES } from "./metamodel.ts";
import { GATES } from "./gates.ts";
import { RANKS } from "./auth.ts";

const known = { categories: CATEGORIES.map((c) => c.id), gates: GATES.map((g) => g.id), ranks: [...RANKS] };
const fresh = (): Framework => loadFramework();

test("框架檔：引用的類別、節點、角色、步驟都存在", () => {
  assert.deepEqual(validateFramework(fresh(), known), []);
});

test("框架檔：7 層依序，第 3～5 層是設計迴圈並以 MDR、PDR、CDR 收尾", () => {
  const f = fresh();
  assert.deepEqual(f.layers.map((l) => l.order), [1, 2, 3, 4, 5, 6, 7]);
  const loops = f.layers.filter((l) => l.kind === "loop" && l.gate).map((l) => [l.id, l.gate]);
  assert.deepEqual(loops, [["system", "mdr"], ["subsystem", "pdr"], ["detailDesign", "cdr"]]);
});

test("框架檔：每個迴圈層都走到卡點，且答否都回到方案分析", () => {
  const f = fresh();
  for (const l of f.layers.filter((x) => x.kind === "loop")) assert.ok(stepsOf(f, l).some((s) => s.holdPoint), `${l.id} 沒有卡點`);
  for (const s of f.designLoop.steps.filter((x) => x.decision)) assert.equal(s.onNo, "tradeStudy", s.id);
});

test("框架檔：次系統需求的來源是系統設計迴圈，不是直接從系統需求拆", () => {
  const f = fresh();
  const sub = f.layers.find((l) => l.id === "subsystem")!;
  const reqs = sub.before!.find((s) => s.id === "subsystemReqs")!;
  assert.deepEqual(reqs.derivedFrom, ["SystemRequirement"]);
  assert.equal(reqs.basisFrom, "system");
});

test("檢查會抓到：產生需求卻沒有設計產出來源", () => {
  const f = fresh();
  delete f.layers.find((l) => l.id === "subsystem")!.before!.find((s) => s.id === "subsystemReqs")!.basisFrom;
  assert.ok(validateFramework(f, known).some((p) => p.includes("subsystemReqs") && p.includes("basisFrom")));
});

test("檢查會抓到：設計產出來源指向後面的層", () => {
  const f = fresh();
  f.layers.find((l) => l.id === "system")!.before!.find((s) => s.id === "systemReqs")!.basisFrom = "subsystem";
  assert.ok(validateFramework(f, known).some((p) => p.includes("systemReqs") && p.includes("後面的層")));
});

test("檢查會抓到：不存在的節點、類別、角色、迴圈步驟", () => {
  const f = fresh();
  f.layers.find((l) => l.id === "system")!.gate = "xdr";
  f.elementTypes.push({ id: "NoSuchCategory", status: "existing" });
  f.layers.find((l) => l.id === "subsystem")!.loopOwner = "nobody";
  f.layers.find((l) => l.id === "detailDesign")!.loopSteps!.push("dance");
  const p = validateFramework(f, known);
  assert.ok(p.some((x) => x.includes("xdr")));
  assert.ok(p.some((x) => x.includes("NoSuchCategory")));
  assert.ok(p.some((x) => x.includes("nobody")));
  assert.ok(p.some((x) => x.includes("dance")));
});

test("檢查會抓到：迴圈拿掉卡點", () => {
  const f = fresh();
  const l = f.layers.find((x) => x.id === "system")!;
  l.loopSteps = l.loopSteps!.filter((s) => s !== "outputs");
  assert.ok(validateFramework(f, known).some((x) => x.includes("system") && x.includes("卡點")));
});

test("次系統 FMEA：直屬零件與參與的介面上的風險都算；有迴圈的零件，它自己那一層的不重複算；分層歸屬一致", async () => {
  const fs = await import("node:fs"), path = await import("node:path");
  const { analyze } = await import("./engine.ts");
  const { defaultSettings, evaluateFramework, layerMembers } = await import("./framework.ts");
  const lib = fs.readFileSync(path.join(import.meta.dirname, "..", "library", "JRI.sysml"), "utf8");
  const risk = (id: string, layer: string | null, ...to: string[]) => `item <'${id}'> '風險${id}' : Risk { ${layer ? `@LayerTag { layer = "${layer}"; }` : ""} }\n` + to.map((t) => `#trace dependency from '風險${id}' to ${t};`).join("\n");
  const a = await analyze([["JRI.sysml", lib], ["model.sysml", `package Project {
    private import JRI::*;
    part def '葉甲' :> Component { port pl; } part def '葉乙' :> Component; part def '葉丙' :> Component;
    part def '組件' :> Component { part c1 : '葉丙'; }
    part def '組件二' :> Component { part c2 : '葉丙'; }
    part def '次甲' :> Subsystem { part a1 : '葉甲'; part a2 : '組件'; part a3 : '組件二'; port <'LINK-1-A'> p1; port <'LINK-2-A'> p2; }
    part def '次乙' :> Subsystem { part b1 : '葉乙'; port <'LINK-1-B'> p1; port <'LINK-3-A'> p3; }
    part def '次丙' :> Subsystem { port <'LINK-2-B'> p2; port <'LINK-3-B'> p3; }
    part def '整機' :> System {
      part sa : '次甲'; part sb : '次乙'; part sc : '次丙';
      interface <'LINK-1'> '介面一' : Interface connect sa.p1 to sb.p1;
      interface <'LINK-2'> '介面二' : Interface connect sa.p2 to sc.p2;
      interface <'LINK-3'> '介面三' : Interface connect sb.p3 to sc.p3;
    }
    ${risk("K01", "subsystem", "'葉甲'")}
    ${risk("K02", "component", "'葉甲'")}
    ${risk("K03", null, "'葉甲'::pl")}
    ${risk("K04", "component", "'組件'")}
    ${risk("K05", null, "'組件'")}
    ${risk("K06", "subsystem", "'組件'")}
    ${risk("K07", "subsystem", "'組件'", "'葉甲'")}
    ${risk("K08", "subsystem", "'組件'", "'組件二'")}
    ${risk("K09", "component", "'組件'", "'葉甲'")}
    ${risk("K10", "subsystem", "'整機'::'介面一'")}
    ${risk("K11", "system", "'整機'::'介面三'")}
    ${risk("K12", "subsystem", "'葉丙'")}
    ${risk("K13", "component", "'次甲'")}
    ${risk("K14", "component", "'次甲'::a2")}
    ${risk("K17", "component", "'次甲'::a2", "'次甲'")}
    ${risk("K15", "subsystem")}
    ${risk("K16", "subsystem", "'葉乙'")}
  }`]], []);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 3)));
  const f = fresh(), ctx = { a, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" as const } };
  const sn = (id: string | null) => a.elements.find((e) => e.id === id)?.shortName ?? "";
  // 這些風險都沒填嚴重度，「本層 FMEA」會把算到的逐條列出來（最多 12 條）
  const ev = evaluateFramework(f, ctx);
  const fmea = (layer: string, name: string) => ev.layers.find((l) => l.id === layer)!.objects.find((o) => o.name === name)!.steps.find((s) => s.id === "fmea")!.issues.map((i) => sn(i.id)).filter((x) => x.startsWith("K")).sort();
  const A = fmea("subsystem", "次甲"), B = fmea("subsystem", "次乙"), C = fmea("subsystem", "次丙");
  assert.deepEqual(A, ["K01", "K02", "K03", "K06", "K07", "K08", "K09", "K10", "K13", "K15", "K17"], "K04、K05、K14 只屬於有迴圈的零件自己那一層；K17 同時連到次系統，照樣算；K12 掛在更下層的零件；K11 的介面沒有參與；K13、K15 是原本就算到的");
  assert.deepEqual(B, ["K10", "K15", "K16"], "參與介面一；介面三上的 K11 標成系統層，系統迴圈會算，這裡不重複；直屬零件只有葉乙");
  assert.deepEqual(C, ["K15"], "介面一沒有參與；K11 由系統迴圈算");
  assert.deepEqual(fmea("system", "整機").filter((k) => k === "K11"), ["K11"], "K11 確實有系統迴圈算到");
  assert.deepEqual(fmea("detailDesign", "組件"), ["K04", "K05", "K06", "K07", "K08", "K09", "K14", "K17"], "K14 只在元件層的迴圈算，K17 兩層都算");
  assert.deepEqual(ev.riskLoops[a.elements.find((e) => e.shortName === "K12")!.id], [], "K12 沒有任何迴圈算到，FMEA 表要提醒");
  assert.ok(layerMembers(f, ctx).subsystem.Risk.map(sn).includes("K12"), "MOD-02 仍照標記列在次系統層");
  const members = layerMembers(f, ctx).subsystem.Risk.map(sn);
  for (const k of [...A, ...B, ...C]) assert.ok(members.includes(k), `${k} 在 FMEA 裡，也要在分層歸屬裡`);
  assert.ok(!members.includes("K04") && !members.includes("K05") && !members.includes("K14"), "只屬於元件那一層的風險不會歸到次系統層");
});

/** 合成模型：回傳每條風險由哪些迴圈算到，以及歸在哪些層（MOD-02） */
async function riskMap(body: string, shared: [string, string][] = []) {
  const fs = await import("node:fs"), path = await import("node:path");
  const { analyze } = await import("./engine.ts");
  const { defaultSettings, evaluateFramework, layerMembers } = await import("./framework.ts");
  const lib = fs.readFileSync(path.join(import.meta.dirname, "..", "library", "JRI.sysml"), "utf8");
  const a = await analyze([["JRI.sysml", lib], ...shared, ["model.sysml", `package Project { private import JRI::*; ${body} }`]], shared.map(([n]) => n));
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 3)));
  const f = fresh(), settings = defaultSettings(f), approval = { ok: true, detail: "", source: "branches" as const };
  const ev = evaluateFramework(f, { a, settings, docs: 0, approval }), members = layerMembers(f, { a, settings, docs: 0, approval });
  const risk = (sn: string) => a.elements.find((e) => e.shortName === sn && e.category === "Risk")!;
  // 提醒用的 riskLoops 要和迴圈實際檢查的一樣：一次只留一條風險沒填分數，看哪些迴圈的「本層 FMEA」列出它
  for (const r of a.elements.filter((e) => e.category === "Risk" && /Usage$/.test(e.kind))) {
    const one = a.elements.map((e) => (e.category === "Risk" ? { ...e, attrs: { ...e.attrs, severity: e.id === r.id ? "" : "1", likelihood: e.id === r.id ? "" : "1" } } : e));
    const listed = evaluateFramework(f, { a: { ...a, elements: one }, settings, docs: 0, approval }).layers
      .flatMap((l) => l.objects.filter((o) => o.steps.find((x) => x.id === "fmea")?.issues.some((i) => i.id === r.id)).map((o) => `${l.id}/${o.name}`));
    assert.deepEqual(listed, ev.riskLoops[r.id].map((x) => `${x.layer}/${x.name}`), `${r.shortName} 的提醒和迴圈檢查一致`);
    for (const x of ev.riskLoops[r.id]) assert.ok(members[x.layer].Risk.includes(r.id), `${r.shortName} 有迴圈算到的層，MOD-02 也要有`);
  }
  return {
    ev, a,
    loops: (sn: string) => ev.riskLoops[risk(sn).id].map((x) => x.name),
    layers: (sn: string) => Object.entries(members).filter(([, m]) => m.Risk?.includes(risk(sn).id)).map(([k]) => k),
  };
}
const riskText = (id: string, layer: string | null, ...to: string[]) => `item <'${id}'> '風險${id}' : Risk { ${layer ? `@LayerTag { layer = "${layer}"; }` : ""} }\n` + to.map((t) => `#trace dependency from '風險${id}' to ${t};`).join("\n");

test("元件迴圈：算直屬零件定義上標成元件層或沒標的風險；標成其他層的不算；有自己迴圈的直屬零件由它自己算", async () => {
  const { ev, a, loops, layers } = await riskMap(`
    part def '葉' :> Component { port pl; } part def '底' :> Component;
    part def '內組' :> Component { part i1 : '底'; }
    part def '外組' :> Component { part o1 : '葉'; part o2 : '內組'; }
    part def '次' :> Subsystem { part s1 : '外組'; } part def '整' :> System { part x1 : '次'; }
    ${riskText("C01", "component", "'葉'")} ${riskText("C02", null, "'葉'::pl")} ${riskText("C03", "subsystem", "'葉'")} ${riskText("C04", "system", "'葉'")}
    ${riskText("C05", "component", "'內組'")} ${riskText("C06", null, "'內組'")} ${riskText("C07", "component", "'底'")} ${riskText("C08", "subsystem", "'葉'", "'外組'")}`);
  assert.deepEqual([loops("C01"), loops("C02")], [["外組"], ["外組"]], "標成元件層、沒標層級");
  assert.deepEqual([loops("C03"), loops("C04")], [[], []], "標成其他層、只掛在這個零件上：沒有迴圈算到，要提醒（K12 那類）");
  assert.deepEqual([layers("C03"), layers("C04")], [["subsystem"], ["system"]], "MOD-02 仍照標記列出");
  assert.deepEqual([loops("C05"), loops("C06")], [["內組"], ["內組"]], "有自己迴圈的直屬零件由它自己算，上一層不重複");
  assert.deepEqual(loops("C07"), ["內組"], "只算直屬零件，不往下兩層");
  assert.deepEqual(loops("C08"), ["次", "外組"], "原本就算到的連結不看標記（次系統層的風險掛在有迴圈的零件上，兩層都算）");
  // 只提醒，不擋：拿掉沒有迴圈算到的風險，進度一樣
  const { defaultSettings, evaluateFramework } = await import("./framework.ts"), f = fresh();
  const without = evaluateFramework(f, { a: { ...a, elements: a.elements.filter((e) => e.shortName !== "C03") }, settings: defaultSettings(f), docs: 0, approval: { ok: true, detail: "", source: "branches" } });
  const steps = (x: typeof ev) => x.layers.map((l) => [l.passed, l.objects.map((o) => o.steps.map((q) => q.state))]);
  assert.deepEqual(steps(ev), steps(without));
});

test("任務迴圈：算任務階段上標成任務層或沒標的風險；標成其他層的不算", async () => {
  const { loops, layers } = await riskMap(`
    action '剖面' { action <'PH1'> '階段一' : MissionPhase; }
    ${riskText("M01", "mission", "'剖面'::'階段一'")} ${riskText("M02", null, "'剖面'::'階段一'")} ${riskText("M03", "system", "'剖面'::'階段一'")}`);
  assert.deepEqual([loops("M01"), loops("M02"), loops("M03")], [["任務"], ["任務"], []]);
  assert.ok(layers("M01").includes("missionProfile") && layers("M02").includes("missionProfile"));
  assert.deepEqual(layers("M03"), ["system"], "沒有迴圈算到的，MOD-02 仍照標記列出");
});

test("共用庫裡有組成零件的元件不跑迴圈：掛在它上面的風險由次系統算，不能漏掉", async () => {
  const { loops } = await riskMap(`private import SharedX::*;
    part def '次' :> Subsystem { part s1 : SharedBox; } part def '整' :> System { part x1 : '次'; }
    ${riskText("S01", "component", "SharedX::SharedBox")} ${riskText("S02", "component", "'次'::s1")}`,
  [["shared-x.sysml", "package SharedX { private import JRI::*; part def SharedLeaf :> Component; part def SharedBox :> Component { part b1 : SharedLeaf; } }"]]);
  assert.deepEqual([loops("S01"), loops("S02")], [["次"], ["次"]]);
});

test("介面上的風險：標記的那一層真的有迴圈算到，次系統才不重複算；介面宣告在套件裡、標成元件層等算不到的，次系統照算", async () => {
  const { loops } = await riskMap(`
    part def '葉甲' :> Component; part def '內件' :> Component; part def '組件' :> Component { part c1 : '內件'; }
    part def '次甲' :> Subsystem { part a1 : '葉甲'; part a2 : '組件'; port <'LINK-1-A'> p1; port <'LINK-4-A'> p4; }
    part def '次乙' :> Subsystem { port <'LINK-1-B'> p1; port <'LINK-4-B'> p4; }
    part def '整機' :> System { part sa : '次甲'; part sb : '次乙'; interface <'LINK-1'> '系統介面' : Interface connect sa.p1 to sb.p1; }
    part top : '整機';
    interface <'LINK-4'> '套件介面' : Interface connect top.sa.p4 to top.sb.p4;
    action '剖面' { action <'PH1'> '階段一' : MissionPhase; }
    ${riskText("E01", "component", "'葉甲'")} ${riskText("E02", "system", "'葉甲'")} ${riskText("E03", "component", "'組件'", "'葉甲'")}
    ${riskText("E04", "system", "'整機'::'系統介面'")} ${riskText("E05", "component", "'整機'::'系統介面'")} ${riskText("E06", "mission", "'整機'::'系統介面'")}
    ${riskText("E07", "system", "'套件介面'")} ${riskText("E08", "component", "'套件介面'")} ${riskText("E09", "component", "'組件'", "'套件介面'")}
    ${riskText("E10", "subsystem", "'套件介面'")} ${riskText("E11", null, "'套件介面'")}
    ${riskText("E12", "component", "'內件'", "'套件介面'")} ${riskText("E13", "mission", "'剖面'::'階段一'", "'套件介面'")}`);
  assert.deepEqual([loops("E01"), loops("E02"), loops("E03")], [["次甲"], ["次甲"], ["次甲", "組件"]], "沒有自己迴圈的直屬零件不看標記");
  assert.deepEqual(loops("E04"), ["整機"], "系統迴圈算得到，次系統不重複");
  assert.deepEqual([loops("E05"), loops("E06")], [["整機", "次甲", "次乙"], ["整機", "次甲", "次乙"]], "標成元件層或任務層，但那一層算不到，次系統照算");
  assert.deepEqual([loops("E07"), loops("E08")], [["次甲", "次乙"], ["次甲", "次乙"]], "介面宣告在套件裡：系統層、元件層都算不到，次系統照算");
  assert.deepEqual(loops("E09"), ["組件"], "元件迴圈算得到，次系統不重複");
  assert.deepEqual([loops("E10"), loops("E11")], [["次甲", "次乙"], ["次甲", "次乙"]], "標成次系統層或沒標層級");
  assert.deepEqual([loops("E12"), loops("E13")], [["組件"], ["任務"]], "判斷會用新增的元件、任務規則實際算");
});
