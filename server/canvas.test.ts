// 層級圖放上畫布的資料（pages/model/canvas.ts，不依賴 React）：框和線、初始位置、區帶、拉線的預設與兩端、匯出。全部是合成資料，用真的解析器。
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, shutdown } from "./engine.ts";
import { CATEGORIES } from "./metamodel.ts";
import { buildModel, viewKeyOfPart } from "../web/src/pages/model/views.ts";
import { specFor } from "../web/src/pages/model/layout.ts";
import { layerDef } from "../web/src/pages/model/canvas.ts";
import { chartsOf, defaultParent, placing, REST, specRest, withExtras } from "../web/src/pages/model/place.ts";
import { patchesOf } from "../web/src/pages/model/useDiagrams.ts";
import { ALL_LINKS, buildGraph, LINK_TOOLS, loopSide } from "../web/src/model.ts";
import { bandBoxes } from "../web/src/shapes.ts";
import { toSvg } from "../web/src/exportSvg.ts";

after(() => shutdown());
const LIB = readFileSync(new URL("../library/JRI.sysml", import.meta.url), "utf8");
async function load(body: string, live: any = null) {
  const a = await analyze([["JRI.sysml", LIB], ["model.sysml", `package Project { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import JRI::*;\n${body}\n}`]]);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const view = { project: { gates: [] }, analysis: a } as any, M = buildModel(view), P = placing(view, M, CATEGORIES.map((c) => c.id));
  const el = (q: string) => { const e = a.elements.find((x) => x.qualifiedName === `Project::${q}`); assert.ok(e, `找不到 ${q}`); return e!; };
  const def = (k: string) => layerDef(view, M, P, k, k === REST ? specRest(M, P) : withExtras(specFor(M, k, live)!, M, P, k), M.V.get(k)?.title ?? k);
  const graph = (k: string) => buildGraph(def(k), a, { packages: new Set(CATEGORIES.map((c) => c.pkg)), shown: new Set() });
  const keys = ["map", REST, ...M.views.map((v) => v.k)];
  return { a, view, M, P, el, def, graph, keys };
}
const BODY = `
package Structure {
  part def <'SYS-901'> A :> System { part b1 : B; part b2 : B; part c : C; part c2 : E; connect b1 to c; satisfy Project::Requirements::R1; }
  part def <'SUB-901'> B :> Subsystem { part d1 : D; }
  part def <'SUB-902'> C :> Subsystem { part d2 : D; }
  part def <'SUB-903'> E :> Subsystem;
  part def <'CMP-901'> D :> Component { part s : S; }
  part def <'CMP-902'> S :> Component;
  part def <'SUB-909'> Loose :> Subsystem;
}
package Requirements {
  requirement <'R-900'> R0 : MissionRequirement; requirement <'R-901'> R1 : SystemRequirement;
  #derivation connection { end #derive ::> R1; end #original ::> R0; }
}
package Stakeholders { part <'STK-901'> Who : Stakeholder; }
package UseCases { use case <'UC-901'> U1 : UseCase; use case <'UC-902'> U2 : UseCase; }
package Behavior {
  action <'PH-900'> P : MissionPhase { action <'PH-901'> P1 : MissionPhase; action <'PH-902'> P2 : MissionPhase; first P1 then P2; }
  action <'FN-901'> F : Function;
  state <'MODE-900'> Md : Mode { state <'MODE-901'> M1 : Mode; state <'MODE-902'> M2 : Mode; transition first M1 then M2; transition first M2 then M1; }
}
package Design {
  variation part def <'ALT-901'> X :> DesignAlternative { variant part x { attribute score_R_901 : TradeScore = 5.0; } variant part y { attribute score_R_901 : TradeScore = 3.0; } }
  item <'DEC-901'> Dec : DesignDecision;
}
package Risks { item <'RISK-901'> K : Risk { :>> fixNote = "合成：改了 b1"; } comment Note1 about K /* 合成註解 */ comment Note2 /* 沒有對象 */ }
#trace dependency from Design::X to Requirements::R1;
#trace dependency from Design::Dec to Design::X::x;
#trace dependency from Risks::K to Structure::A;
#fix dependency from Risks::K to Design::X;`;

test("每一張層級圖：框的代號不重複，線的兩端都接在框上，沒有固定座標；元素框的代號就是元素 id", async () => {
  const { a, keys, def, graph } = await load(BODY);
  const ids = new Set(a.elements.map((e) => e.id));
  for (const k of keys) {
    const g = graph(k), on = new Set(g.nodes.map((n) => n.id));
    assert.equal(on.size, g.nodes.length, `${k} 的框代號重複`);
    assert.equal(new Set(g.edges.map((e) => e.id)).size, g.edges.length, `${k} 的線代號重複`);
    for (const e of g.edges) { assert.ok(on.has(e.source) && on.has(e.target), `${k} 的線 ${e.id} 沒有接在框上`); assert.equal("pts" in e, false); }
    for (const n of g.nodes) {
      if (n.el) { assert.equal(n.el.id, n.id); assert.ok(ids.has(n.id)); }
      else assert.match(n.id, /^tool:/);
      assert.ok(Number.isInteger(n.width) && Number.isInteger(n.height) && n.width >= 60 && n.height >= 30);
    }
    // 工具為了說明流程畫的線不能選、不能刪；真的關係才有 remove，而且兩端是模型的元素
    for (const e of g.edges) if (e.rel) for (const x of [e.rel.source, e.rel.target]) assert.ok(ids.has(x), `${k} ${e.id}`); else assert.equal(e.remove, null);
    assert.equal(def(k).kind, "layer");
  }
});

test("兩端都在圖上的關係都畫得出來，方向和模型一樣；組成線刪的是零件", async () => {
  const { a, M, el, graph } = await load(BODY);
  const g = graph(viewKeyOfPart(el("Structure::A").id));
  const has = (kind: string, f: string, t: string) => g.edges.some((e) => e.remove?.type === "relation" && e.remove.kind === kind && e.remove.from === el(f).id && e.remove.to === el(t).id);
  assert.ok(has("connect", "Structure::A::b1", "Structure::A::c"));
  assert.ok(has("fix", "Risks::K", "Design::X"));
  assert.ok(has("trace", "Risks::K", "Structure::A"));
  assert.ok(has("trace", "Design::Dec", "Design::X::x"), "連到候選的關係，畫到設計方案的框");
  assert.ok(g.edges.some((e) => e.kind === "satisfy" && e.source === el("Structure::A").id && e.target === el("Requirements::R1").id), "滿足：從定義到需求");
  const comp = g.edges.filter((e) => e.kind === "compose");
  assert.deepEqual(comp.map((e) => e.remove!.type === "element" && (e.remove as any).id).sort(), ["b1", "b2", "c", "c2"].map((n) => el(`Structure::A::${n}`).id).sort());
  assert.ok(comp.every((e) => e.source === el("Structure::A").id && e.tail === "diamond" && e.rel!.target === (e.remove as any).id));
  const l2 = graph("L2"), ks = (kind: string) => l2.edges.filter((e) => e.remove?.type === "relation" && e.remove.kind === kind);
  assert.equal(ks("succession").length, 1); assert.equal(ks("transition").length, 2);
  assert.deepEqual(new Set(ks("transition").map((e) => e.loop![0])), new Set(["t", "b"]), "往右的從上面繞、往左的從下面繞");
  assert.equal(a.relations.filter((r) => r.kind === "derive").length, 1);
  assert.ok(M.V.size > 3);
});

test("同一個定義有好幾個零件：每個框用自己的零件使用，記得以前的代號；只有一個時用定義", async () => {
  const { el, graph, def } = await load(BODY);
  const A = el("Structure::A").id, B = el("Structure::B").id, [b1, b2] = ["b1", "b2"].map((n) => el(`Structure::A::${n}`).id);
  const g = graph(viewKeyOfPart(A)), by = new Map(g.nodes.map((n) => [n.id, n]));
  assert.ok(by.has(b1) && by.has(b2) && !by.has(B));
  assert.deepEqual([by.get(b1)!.was, by.get(b2)!.was], [[B], [B]]);
  assert.ok(by.has(el("Structure::C").id));
  assert.deepEqual(by.get(el("Structure::C").id)!.was, [el("Structure::A::c").id]);
  assert.deepEqual(by.get(b1)!.go?.to, { view: viewKeyOfPart(B) }, "打開下一層仍然是定義的那一層");
  // 地圖上 D 在 B、C 底下都有：每一處一個框；B 用了兩次，它底下的 d1 只畫一個框，兩條線都接過去
  const m = graph("map"), ds = m.nodes.filter((n) => n.name === "D").map((n) => n.id).sort();
  assert.deepEqual(ds, [el("Structure::B::d1").id, el("Structure::C::d2").id].sort());
  assert.deepEqual(m.edges.filter((e) => e.target === el("Structure::B::d1").id && e.kind === "compose").map((e) => e.source).sort(), [b1, b2].sort());
  assert.equal(def("map").layer!.boxOf(B), b1);
});

test("初始位置：靠齊 12px、框不重疊；使用者的套件集中在最下面，不會圈到別的框", async () => {
  const many = Array.from({ length: 9 }, (_, i) => `requirement <'R-95${i}'> Q${i} : SystemRequirement { doc /* 第 ${i} 條合成需求，寫得長一點，讓框有不同的高度。${"補".repeat(i * 6)} */ }`).join("\n");
  const body = BODY.replace("package Risks {", `package '群甲' { part def <'SUB-911'> G1 :> Subsystem; item <'RISK-911'> K2 : Risk; requirement <'R-911'> GR : SystemRequirement; }
#trace dependency from '群甲'::K2 to Structure::A;
package Risks {`).replace("part c2 : E;", `part c2 : E; part g : Project::'群甲'::G1; satisfy Project::'群甲'::GR; ${Array.from({ length: 9 }, (_, i) => `satisfy Project::Requirements::Q${i};`).join(" ")}`)
    .replace("package Stakeholders {", `package Extra { }\npackage Stakeholders {`).replace("#derivation connection", `${many}\n  #derivation connection`);
  const { keys, def, graph, el } = await load(body);
  for (const k of keys) {
    const g = graph(k), spots = def(k).layer!.arrange(g);
    assert.deepEqual(Object.keys(spots).sort(), g.nodes.map((n) => n.id).sort(), `${k} 每個框都有位置`);
    const boxes = g.nodes.map((n) => ({ id: n.id, pkg: n.shape === "package", parent: n.parent, x: spots[n.id].x, y: spots[n.id].y, w: spots[n.id].w ?? n.width, h: spots[n.id].h ?? n.height }));
    for (const b of boxes) assert.ok(b.x % 12 === 0 && b.y % 12 === 0, `${k} ${b.id} 沒有靠齊 12px：${b.x},${b.y}`);
    for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) {
      if (p.parent === q.id || q.parent === p.id) {
        const [kid, box] = p.parent === q.id ? [p, q] : [q, p];
        assert.ok(kid.x >= box.x && kid.y >= box.y + 24 && kid.x + kid.w <= box.x + box.w && kid.y + kid.h <= box.y + box.h, "成員在套件的框裡");
      } else assert.ok(!(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h), `${k} ${p.id} 和 ${q.id} 重疊`);
    }
  }
  const k = viewKeyOfPart(el("Structure::A").id), g = graph(k), pkg = g.nodes.find((n) => n.shape === "package")!;
  assert.equal(pkg.id, el("群甲").id);
  assert.equal(g.nodes.filter((n) => n.parent === pkg.id).length, 3);
  const spots = def(k).layer!.arrange(g), others = g.nodes.filter((n) => n.id !== pkg.id && !n.parent && n.shape !== "comment");
  assert.ok(others.every((n) => spots[n.id].y + n.height < spots[pkg.id].y), "套件在區帶下面");
  // 套件的成員不再算進原本的區帶
  const bands = def(k).layer!.bands(g);
  assert.ok(bands.some((b) => b.label === "套件" && b.ids.includes(pkg.id)));
  assert.ok(bands.every((b) => !b.ids.includes(el("群甲::K2").id)));
});

test("區帶跟著裡面的框：框拖到很遠的地方，範圍跟著變大；空的區帶不畫", async () => {
  const { def, graph, el } = await load(BODY);
  const k = viewKeyOfPart(el("Structure::A").id), g = graph(k), L = def(k).layer!, spots = L.arrange(g);
  const at = (move: Record<string, { x: number; y: number }> = {}) => bandBoxes(L.bands(g), new Map(g.nodes.map((n) => [n.id, { ...(move[n.id] ?? spots[n.id]), w: n.width, h: n.height }])));
  const arch = at().find((b) => b.label.startsWith("架構"))!, c = el("Structure::C").id;
  const far = at({ [c]: { x: 4800, y: 120 } }).find((b) => b.label.startsWith("架構"))!;
  assert.ok(far.x + far.w > 4800 + 100 && far.y < 120 && far.w > arch.w);
  assert.deepEqual(bandBoxes([{ label: "空", ids: [], pad: 1, head: 1, foot: 1 }], new Map()), []);
});

test("沒選關係就拉線：依兩端沿用對應舊圖的預設；可以拉的關係是全部 10 種", async () => {
  const { def, el } = await load(BODY);
  const go = (k: string, f: string, t: string) => def(k).layer!.defaultLink(el(f).id, el(t).id);
  const A = viewKeyOfPart(el("Structure::A").id);
  assert.equal(go("map", "Structure::A", "Structure::C"), "compose", "上層到它的零件");
  assert.equal(go("map", "Structure::A", "Structure::Loose"), "compose", "到其他定義");
  assert.equal(go(A, "Structure::E", "Structure::C"), "connect", "同一個上層的兩個零件");
  assert.equal(go(A, "Structure::A::b1", "Structure::A::b2"), "connect", "同一個定義的兩個零件");
  assert.equal(go("L2", "Behavior::P::P1", "Behavior::P::P2"), "succession");
  assert.equal(go("L2", "Behavior::Md::M1", "Behavior::Md::M2"), "transition");
  assert.equal(go("L1", "Requirements::R1", "Requirements::R0"), "derive");
  assert.equal(go("L1", "UseCases::U1", "Stakeholders::Who"), "trace");
  assert.equal(go(A, "Risks::K", "Structure::A"), "trace");
  assert.equal(go(A, "Structure::A", "Requirements::R1"), "trace");
  assert.deepEqual(LINK_TOOLS.layer, ALL_LINKS);
  assert.equal(ALL_LINKS.length, 10);
});

test("框代表定義時：連接與分配換成零件，這張圖裡的優先，好幾個就列出來；其他關係用定義", async () => {
  const { def, el } = await load(BODY);
  const id = (q: string) => el(q).id, A = def(viewKeyOfPart(id("Structure::A"))).layer!;
  const pairs = (r: { list: { from: string; to: string }[] }) => r.list.map((x) => [x.from, x.to]);
  assert.deepEqual(pairs(A.ends("connect", id("Structure::E"), id("Structure::C"))), [[id("Structure::A::c2"), id("Structure::A::c")]]);
  assert.deepEqual(pairs(A.ends("connect", id("Structure::A::b2"), id("Structure::C"))), [[id("Structure::A::b2"), id("Structure::A::c")]], "重複的框用它自己的零件");
  const two = def("map").layer!.ends("allocate", id("Behavior::F"), id("Structure::D"));
  assert.deepEqual(new Set(two.list.map((x) => x.to)), new Set([id("Structure::B::d1"), id("Structure::C::d2")]));
  assert.match(two.list.map((x) => x.label).join(), /d1（在 B 裡）/);
  assert.deepEqual(pairs(def(viewKeyOfPart(id("Structure::B"))).layer!.ends("allocate", id("Behavior::F"), id("Structure::D"))), [[id("Behavior::F"), id("Structure::B::d1")]], "在乙那一層，就是乙裡面的零件");
  assert.deepEqual(pairs(A.ends("satisfy", id("Structure::A::b1"), id("Requirements::R1"))), [[id("Structure::B"), id("Requirements::R1")]]);
  assert.deepEqual(pairs(A.ends("compose", id("Structure::A"), id("Structure::A::b1"))), [[id("Structure::A"), id("Structure::B")]]);
  const none = def("map").layer!.ends("connect", id("Structure::Loose"), id("Structure::C"));
  assert.deepEqual(none.list, []); assert.match(none.error!, /還沒有放進任何系統/);
  assert.deepEqual(pairs(A.ends("allocate", id("Behavior::F"), id("Structure::Loose"))), [[id("Behavior::F"), id("Structure::Loose")]], "沒有零件：照樣送出，由伺服器說明原因");
});

test("新增的預設上層：任務剖面的同類元素只有一個上層時才帶，其他圖不帶", async () => {
  const one = await load("package Behavior { action <'PH-900'> P : MissionPhase { action <'PH-901'> P1 : MissionPhase; } state <'MODE-900'> Md : Mode { state <'MODE-901'> M1 : Mode; } }");
  assert.equal(defaultParent(one.view, "L1", "MissionPhase"), null);
  assert.equal(defaultParent(one.view, "L2", "MissionPhase"), null, "有一個在外面、一個在裡面：不猜");
  const flat = await load("package Behavior { action Host { action <'PH-901'> P1 : MissionPhase; action <'PH-902'> P2 : MissionPhase; } }");
  assert.equal(defaultParent(flat.view, "L2", "MissionPhase"), flat.el("Behavior::Host").id);
  assert.equal(defaultParent(flat.view, "L2", "Risk"), null);
});

test("工具框的代號用內容，不用順序；跳轉和原本一樣", async () => {
  const { el, graph } = await load(BODY);
  const g = graph(viewKeyOfPart(el("Structure::A").id)), tool = (id: string) => g.nodes.find((n) => n.id === `tool:${id}`);
  assert.deepEqual(tool(`trade:${el("Design::X").id}`)?.go?.to, { table: "trade" });
  assert.deepEqual(tool("calc")?.go?.to, { table: "formula" });
  assert.deepEqual(tool("in")?.go?.to, { view: "L2" });
  assert.ok(tool("it:first") && tool(`it:${el("Risks::K").id}`));
  assert.deepEqual(g.nodes.find((n) => n.id === el("Risks::K").id)?.go?.to, { table: "fmea" }, "風險框可以選取，另外有按鈕跳到 FMEA 表");
  // 有版本紀錄時用提交代號：少一版，其他版的代號不變
  const it = (commit: string) => ({ commit, date: "2026-01-01", author: "合成", message: "設計：合成", touched: ["A"], cad: [], marked: true });
  const ids = async (list: string[]) => { const m = await load(BODY, { budget: [], verdicts: [], fmeaThreshold: 4, iterations: list.map(it) }); return m.graph(viewKeyOfPart(el("Structure::A").id)).nodes.filter((n) => n.id.startsWith("tool:it:")).map((n) => n.id); };
  assert.deepEqual(await ids(["aaa1111", "bbb2222"]), ["tool:it:aaa1111", "tool:it:bbb2222"]);
  assert.deepEqual(await ids(["bbb2222"]), ["tool:it:bbb2222"]);
});

test("組成繞回自己：每一張圖都算得出來，最上層是系統", async () => {
  for (const body of [
    "package S { part def <'SYS-901'> A :> System { part b : B; } part def <'SUB-901'> B :> Subsystem { part a : A; } }",
    "package S { part def <'SUB-901'> B :> Subsystem { part a : A; } part def <'SYS-901'> A :> System { part b : B; } }",
    "package S { part def <'SYS-901'> A :> System { part a : A; part b : B; } part def <'SUB-901'> B :> Subsystem { part c : C; } part def <'CMP-901'> C :> Component { part b : B; } }",
  ]) {
    const { M, el, keys, graph, def } = await load(body);
    assert.deepEqual(M.systems.map((s) => s.name), ["A"], body);
    assert.equal(M.U.get(el("S::B").id)!.parent, el("S::A").id);
    for (const v of M.views) { const seen = new Set<string>(); for (let x: typeof v | undefined = v; x; x = x.parent ? M.V.get(x.parent) : undefined) { assert.ok(!seen.has(x.k)); seen.add(x.k); } }
    for (const k of keys) { const g = graph(k); assert.equal(new Set(g.nodes.map((n) => n.id)).size, g.nodes.length); def(k).layer!.arrange(g); }
  }
});

test("註解：畫在說明對象所在的圖；沒有對象的在「還沒歸到任何一層」", async () => {
  const { el, graph } = await load(BODY);
  const A = graph(viewKeyOfPart(el("Structure::A").id)), n1 = el("Risks::Note1").id, n2 = el("Risks::Note2").id;
  assert.ok(A.edges.some((e) => e.kind === "annotate" && e.source === n1 && e.target === el("Risks::K").id && e.dashed && e.head === "none"));
  assert.equal(A.nodes.some((n) => n.id === n2), false);
  assert.ok(graph(REST).nodes.some((n) => n.id === n2 && n.shape === "comment"));
});

test("匯出用目前的位置：線跟著框走、繞行的線在框外、區帶和草稿標註都在圖裡", async () => {
  const { el, graph, def } = await load(BODY);
  const g = graph("L2"), L = def("L2").layer!, spots = L.arrange(g), m1 = el("Behavior::Md::M1").id, m2 = el("Behavior::Md::M2").id;
  const svg = (move: Record<string, { x: number; y: number }>, notes: any[] = []) => {
    const placed = g.nodes.map((n) => ({ g: n, ...(move[n.id] ?? spots[n.id]) }));
    return toSvg("«view» 任務剖面 : GeneralView", placed, g.edges, true, false, notes, bandBoxes(L.bands(g), new Map(placed.map((p) => [p.g.id, { x: p.x, y: p.y, w: p.g.width, h: p.g.height }]))));
  };
  const before = svg({}), after_ = svg({ [m2]: { x: spots[m2].x + 600, y: spots[m2].y } });
  assert.notEqual(before, after_);
  for (const s of [before, after_]) { assert.match(s, /«view» 任務剖面/); assert.match(s, /class="ld"/); assert.doesNotMatch(s, /NaN|undefined|var\(--/); assert.match(s, />模式1?<|模式/); }
  assert.match(svg({}, [{ id: "note:a", type: "note", x: 0, y: 0, w: 200, h: 80, text: "合成便箋" }]), /合成便箋/);
  assert.doesNotMatch(before, /合成便箋/);
  const t = g.edges.find((e) => e.remove?.type === "relation" && e.remove.kind === "transition" && e.source === m1 && e.target === m2)!;
  const box = (x: number, y: number) => ({ x, y, w: 100, h: 50 });
  assert.deepEqual(loopSide(t, box(0, 0), box(300, 10))?.side, "t");
  assert.equal(loopSide(t, box(0, 0), box(0, 300)), null, "不並排時照一般的連接點規則");
});

test("標註與自訂圖：只送改過的那一張", () => {
  const c = (id: string, members: string[] = []) => ({ id: `custom:${id}`, title: id, members }), n = (text: string) => [{ id: "note:a", type: "note" as const, x: 0, y: 0, w: 100, h: 50, text }];
  const from = { custom: [c("a"), c("b")], notes: { bdd: n("舊圖"), L1: n("一") } };
  assert.deepEqual(patchesOf(from, from), []);
  assert.deepEqual(patchesOf(from, { ...from, notes: { ...from.notes, L1: n("二") } }), [{ notes: { diagram: "L1", list: n("二") } }]);
  assert.deepEqual(patchesOf(from, { custom: [c("a", ["x"]), c("d")], notes: { bdd: n("舊圖") } }), [{ custom: c("a", ["x"]) }, { custom: c("d") }, { custom: { id: "custom:b", remove: true } }, { notes: { diagram: "L1", list: [] } }]);
});

test("可以打開的圖：模型地圖、每一層、還沒歸到任何一層、自訂圖各一次，沒有舊的六種圖", async () => {
  const { M } = await load(BODY), list = chartsOf(M, [{ id: "custom:a", title: "合成自訂", members: [] }]);
  assert.deepEqual(list.map((c) => c.id), ["map", ...M.views.map((v) => v.k), REST, "custom:a"]);
  assert.equal(new Set(list.map((c) => c.id)).size, list.length);
  assert.ok(list.every((c) => c.kind === "layer" || c.kind === "custom") && list.every((c) => c.title));
});
