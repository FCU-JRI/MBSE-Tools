// 圖上編輯的網頁邏輯（不依賴 React）：每一層的工具列、每個元素都找得到、關係線對得上模型、匯出內容。全部是合成資料，用真的解析器。
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, shutdown } from "./engine.ts";
import { CATEGORIES } from "./metamodel.ts";
import { buildModel, viewKeyOfPart } from "../web/src/pages/model/views.ts";
import type { Model } from "../web/src/pages/model/views.ts";
import { specFor } from "../web/src/pages/model/layout.ts";
import type { Spec } from "../web/src/pages/model/layout.ts";
import { layerTools } from "../web/src/pages/model/framework.ts";
import { toolsFor } from "../web/src/pages/model/tools.ts";
import { drawn, newDefaults, nextDefaults, placing, REST, specRest, withExtras } from "../web/src/pages/model/place.ts";
import { findRelation, modelRelations, withRelations } from "../web/src/pages/model/lines.ts";
import { specSpan, specToSvg } from "../web/src/pages/model/svgString.ts";

after(() => shutdown());
const LIB = readFileSync(new URL("../library/JRI.sysml", import.meta.url), "utf8");
const CATS = CATEGORIES.map((c) => c.id);
async function load(body: string) {
  const a = await analyze([["JRI.sysml", LIB], ["model.sysml", `package Project { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import JRI::*;\n${body}\n}`]]);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const view = { project: { gates: [] }, analysis: a } as any, M = buildModel(view), P = placing(view, M, CATS);
  const el = (name: string, kind?: string) => { const e = a.elements.find((x) => x.name === name && (!kind || x.kind === kind)); assert.ok(e, `找不到 ${name}`); return e!; };
  const spec = (k: string): Spec => (k === REST ? specRest(M, P) : withExtras(specFor(M, k)!, M, P, k));
  return { a, view, M, P, el, spec };
}
const BODY = `
package Structure {
  part def <'SYS-1'> A :> System { part b1 : B; part b2 : B; part c : C; connect b1 to c; satisfy Project::Requirements::R1; }
  part def <'SUB-1'> B :> Subsystem;
  part def <'SUB-2'> C :> Subsystem { part d : D; }
  part def <'CMP-1'> D :> Component;
  part def <'SUB-9'> Loose :> Subsystem;
  part def <'CMP-9'> Spare :> Component;
  part def <'EXT-1'> Out :> ExternalEntity;
}
package Requirements {
  requirement <'R-0'> R0 : MissionRequirement; requirement <'R-1'> R1 : SystemRequirement; requirement <'R-2'> R2 : SubsystemRequirement;
  requirement <'MOP-1'> Mp : MOP;
  #derivation connection { end #derive ::> R1; end #original ::> R0; }
  #refinement dependency from Mp to R1;
}
package UseCases { use case <'UC-901'> U1 : UseCase { include Project::UseCases::U2; } use case <'UC-902'> U2 : UseCase; }
package Behavior {
  action <'PH-0'> P : MissionPhase { action <'PH-1'> P1 : MissionPhase; action <'PH-2'> P2 : MissionPhase; action <'PH-3'> P3 : MissionPhase; first P1 then P2; action <'FN-2'> Inner : Function; }
  action <'FN-1'> F : Function;
  state <'MODE-0'> Md : Mode { state <'MODE-1'> M1 : Mode; state <'MODE-2'> M2 : Mode; transition first M1 then M2; }
}
package Design { variation part def <'ALT-1'> X1 :> DesignAlternative { variant part x; } variation part def <'ALT-2'> X2 :> DesignAlternative { variant part y; } }
package Risks { item <'RISK-1'> K : Risk; item <'SOP-1'> S : SOP; comment Note1 about K /* 合成註解 */ comment Note2 /* 沒有對象 */ }
#trace dependency from Risks::K to Structure::A;
#trace dependency from Design::X1 to Structure::A;
#trace dependency from Design::X2 to Structure::A;
#fix dependency from Risks::K to Structure::D;`;

test("工具列：每一層的類別與關係讀框架檔，再補上這張圖用得到的；只放 metamodel 有的", async () => {
  const { M, el } = await load(BODY + "\npackage More { part def <'CMP-8'> Deep :> Component { part s : Project::Structure::Spare; } part def <'SUB-8'> Host :> Subsystem { part q : Deep; } }");
  const t = (k: string) => toolsFor(M, k, CATEGORIES);
  const layers: [string, string][] = [["L1", "missionDefinition"], ["L2", "missionProfile"], [viewKeyOfPart(el("A").id), "system"], [viewKeyOfPart(el("C").id), "subsystem"], [viewKeyOfPart(el("Deep").id), "detailDesign"]];
  for (const [k, fw] of layers) {
    const want = layerTools(fw);
    for (const c of want.cats.filter((x) => CATS.includes(x))) assert.ok(t(k).cats.includes(c), `${k} 要有框架的 ${c}`);
    for (const l of want.links) assert.ok(t(k).links.includes(l), `${k} 要有框架的 ${l}`);
    assert.ok(t(k).cats.every((c) => CATS.includes(c)), "只放 metamodel 有的（框架檔的計算、比較表等不是模型類別）");
  }
  // 原本各區帶「＋」能新增的，每一層都還在
  const was: Record<string, string[]> = {
    L1: ["Stakeholder", "Expectation", "UseCase", "Need", "Goal", "MOE", "MissionRequirement"],
    L2: ["DesignAlternative", "Risk", "DesignDecision", "MissionPhase", "Mode"],
    [layers[2][0]]: ["SystemRequirement", "DesignAlternative", "Risk", "DesignDecision", "Subsystem"],
    [layers[3][0]]: ["SubsystemRequirement", "DesignAlternative", "Risk", "DesignDecision", "Component"],
    [layers[4][0]]: ["ComponentRequirement", "DesignAlternative", "Risk", "DesignDecision", "Component"],
  };
  for (const [k, cats] of Object.entries(was)) for (const c of cats) assert.ok(t(k).cats.includes(c), `${k} 原本可以新增 ${c}`);
  // 規格另外補上的
  assert.deepEqual([t("map").cats, t("map").links], [["System", "Subsystem"], ["compose", "connect"]]);
  assert.ok(t("L1").links.includes("include"));
  for (const l of ["succession", "transition", "fix"]) assert.ok(t("L2").links.includes(l), l);
  for (const [k] of layers.slice(2)) for (const l of ["compose", "connect", "fix"]) assert.ok(t(k).links.includes(l), `${k} ${l}`);
  assert.ok(t(layers[4][0]).links.includes("derive"));
  assert.deepEqual(toolsFor(M, "map", CATEGORIES, { els: ["SOP", "沒有這個"], links: ["trace", "亂寫"] }), { title: "模型地圖", cats: ["System", "Subsystem", "SOP"], links: ["compose", "connect", "trace"] }, "釘選的每一層都有，不認得的略過");
});

test("每個元素都找得到：在它所在的那張圖、模型地圖最下面，或「還沒歸到任何一層」", async () => {
  const { M, P, el, spec } = await load(BODY);
  const keys = ["map", REST, ...M.views.map((v) => v.k)], on = new Map(keys.map((k) => [k, drawn(spec(k))]));
  for (const e of P.items) assert.ok(keys.some((k) => on.get(k)!.has(e.id)), `${e.qualifiedName} 找不到`);
  for (const c of P.comments) assert.ok(keys.some((k) => spec(k).nodes.some((n) => n.id === c.id)), `註解 ${c.name} 找不到`);
  const sys = viewKeyOfPart(el("A").id);
  assert.ok(on.get(sys)!.has(el("X1").id) && on.get(sys)!.has(el("X2").id), "第二個方案放不進迴圈區帶，列在其他元素");
  assert.ok(spec(sys).zones!.some((z) => z.label === "這一層的其他元素"));
  assert.equal(P.home(el("Mp").id), sys, "只連到一張圖上的元素：跟著它");
  assert.equal(P.home(el("Inner").id), "L2", "寫在階段裡的功能：跟著階段");
  for (const n of ["F", "S", "Out"]) { assert.equal(P.home(el(n).id), REST, n); assert.ok(on.get(REST)!.has(el(n).id), n); }
  assert.ok(on.get("map")!.has(el("Loose").id) && !on.get(REST)!.has(el("Loose").id), "還沒放進系統的次系統在模型地圖，點兩下可以打開");
  assert.ok(on.get(REST)!.has(el("Spare").id));
  assert.equal(P.home(el("Note1").id), P.home(el("K").id), "註解跟著說明的元素");
  assert.equal(P.home(el("Note2").id), REST);
  assert.equal(P.rest, spec(REST).nodes.length, "樹上的數字和內容一致");
});

test("原本的圖不變：沒有放不下的元素和註解時，圖、匯出與審查報告用的內容完全相同", async () => {
  const { M, P } = await load("package Structure { part def <'SYS-1'> A :> System { part b : B; } part def <'SUB-1'> B :> Subsystem; }");
  for (const k of ["map", "L1", "L2", ...M.views.map((v) => v.k)]) {
    const base = specFor(M, k)!;
    assert.equal(specToSvg(withExtras(base, M, P, k)), specToSvg(base), k);
    assert.deepEqual(specSpan(base), { x: 0, w: 1200 });
  }
  const report = readFileSync(new URL("./report.ts", import.meta.url), "utf8");
  assert.match(report, /const spec = specFor\(M, k, live\);\n  return spec && spec\.nodes\.length \? specToSvg\(spec\) : null;/, "審查報告只用原本的層級圖，不含註解、其他元素和關係線");
});

test("框很多時圖跟著變寬，不會畫到圖外被切掉", async () => {
  const names = [...Array(8)].map((_, i) => `S${i}`);
  const { M, spec, el } = await load(`package Structure { part def <'SYS-1'> A :> System { ${names.map((n) => `part u${n} : ${n};`).join(" ")} } ${names.map((n, i) => `part def <'SUB-${i}'> ${n} :> Subsystem;`).join(" ")} }
    package Behavior { ${[...Array(6)].map((_, i) => `state <'MODE-${i}'> Mo${i} : Mode;`).join(" ")} }`);
  for (const k of ["map", "L2", viewKeyOfPart(el("A").id)]) {
    const s = spec(k), { x, w } = specSpan(s);
    for (const n of s.nodes) assert.ok(n.x >= x && n.x + n.w <= x + w, `${k} 的 ${n.name} 在圖外`);
    assert.match(specToSvg(s), new RegExp(`viewBox="${x - 16} -16 ${w + 32} `));
  }
  assert.ok(M.systems.length === 1);
});

test("關係線：真的關係才可以選取；流程示意線不行；其他關係選取相關的框才顯示，匯出只有一直顯示的", async () => {
  const { a, M, el, spec } = await load(BODY);
  const rels = (s: Spec) => s.edges.filter((e) => e.rel).map((e) => `${e.rel!.kind}:${a.elements.find((x) => x.id === e.rel!.source)!.name}→${a.elements.find((x) => x.id === e.rel!.target)!.name}`).sort();
  const sys = spec(viewKeyOfPart(el("A").id)), plain = withRelations(sys, a);
  assert.deepEqual(rels(plain), ["compose:A→B", "compose:A→B", "compose:A→C", "connect:b1→c"], "組成、連接一直顯示；connect 的兩端是零件");
  assert.equal(plain.edges.length, sys.edges.length + 1, "組成線用原本就有的線，不重複畫");
  const r1 = withRelations(sys, a, new Set([el("R1").id]));
  assert.ok(rels(r1).includes("satisfy:A→R1") && rels(r1).includes("refine:Mp→R1"), rels(r1).join());
  assert.ok(withRelations(sys, a, new Set(), modelRelations(a).find((r) => r.kind === "satisfy")!.id).edges.some((e) => e.rel?.kind === "satisfy"), "選取的關係一定畫出來");
  const svg = specToSvg(plain);
  assert.ok(svg.includes("連接") && !svg.includes("滿足"));
  assert.doesNotMatch(svg, /ld-dot|ld-hit|ld-rub|ld-down|is-sel|pz-ring|toolbox/, "匯出沒有只給畫面用的東西");
  // 第 2 層：階段之間的箭頭照順序畫，只有 P1→P2 是真的先後
  const l2 = withRelations(spec("L2"), a);
  assert.deepEqual(rels(l2).filter((x) => /succession|transition/.test(x)), ["succession:P1→P2", "transition:M1→M2"]);
  assert.ok(l2.edges.some((e) => e.k === "flow" && !e.rel), "其他箭頭只是說明流程");
  assert.ok(l2.edges.filter((e) => e.k === "rel" || e.k === "derive").every((e) => !e.rel));
  assert.ok(rels(withRelations(spec("L1"), a)).includes("include:U1→U2"));
  const usage = a.elements.find((e) => e.name === "c" && e.kind === "PartUsage")!, comp = modelRelations(a).find((r) => r.id === `compose:${usage.id}`)!;
  assert.deepEqual([comp.source, comp.target, comp.remove], [el("A").id, el("C").id, { type: "element", id: usage.id }]);
  assert.equal(findRelation(a, "include", el("U1").id, el("U2").id)?.kind, "include");
  // 同一個定義有兩個零件：兩個框的代號不同
  assert.equal(new Set(sys.nodes.map((n) => n.id)).size, sys.nodes.length);
  assert.ok(M.U.size > 0);
});

test("註解：折角框畫在對象所在的圖上，用虛線連到對象；匯出也有", async () => {
  const { P, el, spec } = await load(BODY);
  const s = spec(P.home(el("K").id)), n = s.nodes.find((x) => x.id === el("Note1").id)!;
  assert.ok(n.note && n.lines.join("") === "合成註解");
  assert.ok(s.edges.some((e) => e.f === n.id && e.dash && e.mark === "none" && e.under && !e.rel), "虛線不是模型裡的關係，不能選取");
  assert.match(specToSvg(s), /«comment»/);
  assert.ok(!spec(REST).edges.some((e) => e.f === el("Note2").id), "沒有對象就不畫線");
});

test("新增的預設：放進目前的層、沿用唯一的上層活動或模式、需要時才標層級；「＋下一個」放在同一個上層", async () => {
  const { view, M, el } = await load(BODY);
  const k = (n: string) => viewKeyOfPart(el(n).id), d = (v: string, c: string) => newDefaults(view, M, v, c), none = { parentId: null, compose: null, layer: "" };
  assert.deepEqual(d(k("A"), "Subsystem"), { ...none, compose: el("A").id });
  assert.deepEqual(d(k("C"), "Component"), { ...none, compose: el("C").id });
  assert.deepEqual(d("map", "Subsystem"), { ...none, compose: el("A").id }, "只有一個系統才預設");
  assert.deepEqual(d(k("C"), "Subsystem"), none, "次系統不會預設放進次系統");
  assert.deepEqual(d("L2", "MissionPhase"), { ...none, parentId: el("P").id });
  assert.deepEqual(d("L2", "Mode"), { ...none, parentId: el("Md").id });
  assert.equal(d("L2", "Risk").layer, "mission"); assert.equal(d(k("A"), "Risk").layer, "", "系統層是沒標時的預設，不寫標記"); assert.equal(d(k("C"), "DesignDecision").layer, "subsystem");
  for (const c of ["SystemRequirement", "DesignAlternative", "UseCase", "MOP"]) assert.equal(d(k("C"), c).layer, "", `${c} 不標層級`);
  assert.equal(nextDefaults(view, M, k("A"), el("C")).compose, el("A").id);
  assert.equal(nextDefaults(view, M, "L2", el("P1")).parentId, el("P").id);
  assert.deepEqual(nextDefaults(view, M, "map", el("Loose")), none);
});

test("唯讀：編輯用的按鈕、圓點、快速鍵和彈出視窗都要看 edit", () => {
  const read = (p: string) => readFileSync(new URL(`../web/src/pages/model/${p}`, import.meta.url), "utf8");
  const ed = read("LayerEditor.tsx");
  assert.match(ed, /const edit = !p\.readOnly && a\.ok;/);
  assert.match(ed, /if \(!edit \|\| busyRef\.current\) return/, "所有寫入都經過 run，唯讀或還在寫入時不送");
  assert.equal([...ed.matchAll(/\bapi\(/g)].length, [...ed.matchAll(/run\(\(\) => (?:\([^;]*?)?api\(/g)].length + 1, "api 只在 run 裡呼叫（刪除關係與刪除元素是同一個 run 的兩種寫法）");
  for (const s of ["{pop && edit &&", "&& here && edit &&", "e.shiftKey && edit", "&& edit && !pop"]) assert.ok(ed.includes(s), s);
  assert.match(read("LayerDiagram.tsx"), /\{h\.edit && can && \(/);
  assert.match(read("Toolbox.tsx"), /\{edit && tools\.cats\.length > 0/);
});
