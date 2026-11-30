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
  assert.deepEqual(B, ["K10", "K11", "K15", "K16"], "參與介面一和介面三；直屬零件只有葉乙");
  assert.deepEqual(C, ["K11", "K15"], "介面一沒有參與；介面三有");
  assert.deepEqual(fmea("detailDesign", "組件"), ["K04", "K05", "K06", "K07", "K08", "K09", "K14", "K17"], "K14 只在元件層的迴圈算，K17 兩層都算");
  const members = layerMembers(f, ctx).subsystem.Risk.map(sn);
  for (const k of [...A, ...B, ...C]) assert.ok(members.includes(k), `${k} 在 FMEA 裡，也要在分層歸屬裡`);
  assert.ok(!members.includes("K04") && !members.includes("K05") && !members.includes("K14"), "只屬於元件那一層的風險不會歸到次系統層");
});
