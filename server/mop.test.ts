// MOE、MOP、需求、TPM 各自不同（Mars 2026-12-10）：寫法、判定、框架檢查、TPM 門檻與餘裕、舊格式轉換（預覽、待指定、套用、復原）。全部是合成資料。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyze } from "./engine.ts";
import { defaultSettings, evaluateFramework, gateChecks, loadFramework, validateFramework } from "./framework.ts";
import { evaluateGates } from "./gates.ts";
import { CATEGORIES } from "./metamodel.ts";
import { GATES } from "./gates.ts";
import { RANKS } from "./auth.ts";
import { applyConversion, docValues, measureName, planConversion } from "./mopconvert.ts";
import { measureRows } from "./measures.ts";
import { isLegacyMop, isLegacyTpm, isMop, mopGraph, termFor, tpmInfo } from "../web/src/mop.ts";
import { verdictLookup } from "../web/src/verdict.ts";

const ROOT = path.join(import.meta.dirname, "..");
const lib = fs.readFileSync(path.join(ROOT, "library", "JRI.sysml"), "utf8");
const HEAD = `package Project {\n    private import ScalarValues::*;\n    private import ISQ::*;\n    private import SI::*;\n    private import JRI::*;\n`;
const run = (texts: Map<string, string>) => analyze([["JRI.sysml", lib], ...texts]);
const one = (body: string) => run(new Map([["model.sysml", `${HEAD}${body}\n}\n`]]));
const ALL = ["proposal", "mdr", "pdr", "cdr", "trr", "frr"];
const fwOf = (a: Awaited<ReturnType<typeof analyze>>) => { const f = loadFramework(); return evaluateFramework(f, { a, settings: defaultSettings(f), docs: 1, approval: { ok: true, detail: "", source: "branches" } }); };

// 新格式：MOE ← MOP（系統、次系統經過上一層 MOP）← 需求（門檻）；TPM 是 MOP 上的標記
const NEW = `
    package NGOs {
        requirement <'OBJ-801'> '合成目的' : Objective;
        requirement <'MOE-801'> '合成成功' : MOE;
        #refinement dependency from '合成成功' to '合成目的';
    }
    package Structure {
        part def '合成機' :> System {
            #mop attribute range : LengthValue;
            #mop #tpm attribute dryMass : MassValue { @TpmTrend { atMDR = 21.0; atPDR = 19.5; } }
            part '合成回收' : '合成回收組';
        }
        part def '合成回收組' :> Subsystem {
            #mop #tpm attribute '觸水下降率' : SpeedValue { @TpmTrend { atPDR = 11.0; } }
        }
        part craft : '合成機' {
            :>> range = 900 [m];
            :>> dryMass = 19.5 [kg];
            :>> '合成回收' { :>> '觸水下降率' = 13 ['m/s']; }
        }
        #refinement dependency from '合成機'::range to NGOs::'合成成功';
        #refinement dependency from '合成機'::dryMass to NGOs::'合成成功';
        #refinement dependency from '合成回收組'::'觸水下降率' to '合成機'::range;
    }
    package Requirements {
        requirement <'REQ-SYS-801'> '合成乾重' : SystemRequirement {
            subject s : Structure::'合成機';
            require constraint { s.dryMass <= 20 [kg] }
        }
        #derivation connection { end #derive ::> '合成乾重'; end #original ::> NGOs::'合成成功'; }
        satisfy '合成乾重' by Structure::craft;
        #refinement dependency from '合成乾重' to Structure::'合成機'::dryMass;
        requirement <'REQ-SUB-801'> '合成下降率' : SubsystemRequirement {
            subject s : Structure::'合成回收組';
            require constraint { s.'觸水下降率' <= 12 ['m/s'] }
        }
        satisfy '合成下降率' by Structure::craft.'合成回收';
        #refinement dependency from '合成下降率' to Structure::'合成回收組'::'觸水下降率';
        requirement <'REQ-SYS-802'> '合成航程' : SystemRequirement {
            subject s : Structure::'合成機';
            require constraint { s.range >= 800 [m] }
        }
        satisfy '合成航程' by Structure::craft;
    }`;

test("寫法：#mop 屬性歸成 MOP、舊格式寫成需求的也是 MOP 但分得出來；#mop #tpm 可並用；框架檔前後一致", async () => {
  const a = await one(NEW + `\n    package Old { requirement <'MOP-801'> '舊量度應小於 5' : MOP; part def '舊機' :> System { #tpm attribute oldTpm : MassValue; } }`);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const by = (n: string) => a.elements.find((e) => e.name === n)!;
  assert.equal(by("range").category, "MOP"); assert.ok(isMop(by("range")));
  assert.ok(isMop(by("觸水下降率")) && by("觸水下降率").tags.includes("TPM"));
  assert.ok(isLegacyMop(by("舊量度應小於 5")) && !isMop(by("舊量度應小於 5")));
  assert.ok(isLegacyTpm(by("oldTpm")));
  assert.equal(by("合成乾重").constrained, true);
  assert.equal(by("合成乾重").cond, "s.dryMass <= 20 [kg]");
  const f = loadFramework();
  assert.deepEqual(validateFramework(f, { categories: CATEGORIES.map((c) => c.id), gates: GATES.map((g) => g.id), ranks: [...RANKS] }), []);
});

test("鏈：MOE ← MOP（直接或經過上一層 MOP）← 需求；判定自動 PASS／FAIL；TPM 門檻與餘裕取自需求", async () => {
  const a = await one(NEW);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const g = mopGraph(a.elements, a.relations), by = (n: string) => a.elements.find((e) => e.name === n)!;
  assert.deepEqual(g.moesOf(by("觸水下降率")).map((x) => x.name), ["合成成功"], "經過系統層的 MOP 追到 MOE");
  assert.deepEqual(g.mopsOf(by("合成成功")).map((x) => x.name).sort(), ["dryMass", "range", "觸水下降率"]);
  const v = verdictLookup(a.satisfaction);
  assert.equal(v(by("合成乾重")), "holds"); assert.equal(v(by("合成下降率")), "fails"); assert.equal(v(by("合成航程")), "holds");
  assert.equal(v(by("dryMass")), "", "MOP 不是需求，沒有判定");
  assert.deepEqual(termFor(by("合成下降率").cond, "觸水下降率"), { op: "<=", value: 12, unit: "m/s", text: "s.'觸水下降率' <= 12 ['m/s']" });
  const t = tpmInfo(by("dryMass"), g, ALL);
  assert.equal(t.thr, 20); assert.equal(t.dir, "le"); assert.equal(t.last, 19.5); assert.equal(t.margin, 0.5); assert.equal(t.req?.name, "合成乾重"); assert.equal(t.source, "req");
  const d = tpmInfo(by("觸水下降率"), g, ALL);
  assert.equal(d.margin, 1, "門檻 12、PDR 11.0"); assert.equal(d.lastGate, "pdr");
  // 報告與 Excel 的列：需求表不再有 MOP，MOP 與 TPM 各自一份
  const m = measureRows(a, ALL);
  assert.equal(m.mops.length, 3); assert.equal(m.tpms.length, 2);
  assert.ok(m.tpms.find((x) => x.el.name === "dryMass")!.thr.startsWith("≤ 20 kg（REQ-SYS-801"));
});

test("提醒（Mars 2026-12-10：全部只提醒、不擋）：MOE 沒有或只有一個 MOP、MOP 沒追溯到 MOE、有數值的需求沒指到 MOP、條件沒用到、舊格式", async () => {
  const a = await one(NEW);
  const ev = fwOf(a);
  assert.deepEqual(ev.mopNotes.map((n) => [n.kind, n.name]), [["unmeasured", "REQ-SYS-802 合成航程"]], "只有合成航程有數值卻沒指到 MOP");
  // 不在任何層的步驟裡，也不出現在節點的框架檢查
  const all = ev.layers.flatMap((l) => [...l.steps, ...l.before, ...l.after].map((x) => x.check ?? ""));
  assert.ok(!all.some((c) => /mop/i.test(c)), "沒有 MOP 的檢查步驟");
  for (const gid of ["mdr", "pdr"]) assert.ok(!gateChecks(ev, gid, (id) => id).some((c) => /Mop/.test(c.id)), `${gid} 沒有 MOP 檢查`);

  const b = await one(`
    package NGOs { requirement <'MOE-811'> '甲' : MOE; requirement <'MOE-812'> '乙' : MOE; }
    package Structure { part def '機' :> System { #mop attribute x : LengthValue; #mop attribute y : LengthValue; } }
    #trace dependency from Structure::'機'::x to NGOs::'甲';
    requirement <'REQ-SYS-811'> '甲需求' : SystemRequirement { subject s : Structure::'機'; require constraint { s.y <= 1 [m] } }
    #refinement dependency from '甲需求' to Structure::'機'::x;
    package Old { requirement <'MOP-811'> '舊的' : MOP; }`);
  const eb = fwOf(b), txt = eb.mopNotes.map((n) => n.text).join("\n");
  assert.deepEqual([...new Set(eb.mopNotes.map((n) => n.kind))].sort(), ["condition", "legacyMop", "noMop", "oneMop", "untraced"]);
  assert.match(txt, /MOE-812 乙 還沒有任何性能量度/); assert.match(txt, /「機．y」還沒有追溯到效能量度/); assert.doesNotMatch(txt, /「機．x」還沒有追溯/);
  // 提醒不影響設計迴圈的進度與卡點：沒有 MOP 的同一個模型，進度與卡點一樣
  const c = await one(`package NGOs { requirement <'MOE-811'> '甲' : MOE; requirement <'MOE-812'> '乙' : MOE; }
    package Structure { part def '機' :> System; }
    requirement <'REQ-SYS-811'> '甲需求' : SystemRequirement;
    package Old { requirement <'MOP-811'> '舊的' : MOP; }`);
  const ec = fwOf(c);
  assert.deepEqual(eb.layers.map((l) => [l.id, l.passed, l.steps.map((x) => x.state), l.before.map((x) => x.state)]), ec.layers.map((l) => [l.id, l.passed, l.steps.map((x) => x.state), l.before.map((x) => x.state)]));
  assert.deepEqual(eb.holdPoints, ec.holdPoints);
});

test("節點檢查：TPM 舊格式照樣算（不退步）；系統需求的來源只接受任務需求、MOE、目的", async () => {
  const old = await one(`package S { part def '機' :> System { #tpm attribute m : MassValue; } }`);
  const tpm = (a: typeof old) => evaluateGates(a, ["pdr"], {}).find((g) => g.id === "pdr")!.checks.find((c) => c.id === "pdr.tpm")!;
  assert.equal(tpm(old).pass, true); assert.match(tpm(old).detail, /1 項是舊格式/);
  const a = await one(NEW);
  assert.equal(tpm(a).pass, true); assert.match(tpm(a).detail, /都是 MOP/);
  const src = (x: typeof a) => evaluateGates(x, ["mdr"], {}).find((g) => g.id === "mdr")!.checks.find((c) => c.id === "mdr.sys-req-derive")!;
  // 收緊（Mars 2026-12-10）：只有任務需求、MOE、目的算來源。合成乾重衍生自 MOE（算）；合成航程什麼都沒有；只細化 MOP、或只追溯到目標的不算
  const only = await one(`package S { part def '機' :> System { #mop attribute x : LengthValue; } } requirement <'REQ-SYS-821'> '只量' : SystemRequirement;
    #refinement dependency from '只量' to S::'機'::x;`);
  assert.equal(src(only).pass, false, "只細化 MOP，沒有上層來源");
  const goal = await one(`package N { requirement <'GOAL-821'> '目標' : Goal; } requirement <'REQ-SYS-822'> '從目標來' : SystemRequirement;
    #derivation connection { end #derive ::> '從目標來'; end #original ::> N::'目標'; }`);
  assert.equal(src(goal).pass, false, "衍生自目標不算（只接受任務需求、MOE、目的）");
  assert.deepEqual(src(a).missing.map((m) => m.name), ["REQ-SYS-802 合成航程"]);
});

// 舊格式：照真實專案的樣子，MOP 寫成需求句並衍生自需求、有一個 #tpm 屬性、有 MOE 和目的
const LEGACY = `
    package NGOs {
        requirement <'OBJ-001'> '合成目的' : Objective { doc /* 合成載具安全回收。 */ }
        requirement <'MOE-001'> '合成回收成功' : MOE { doc /* 載具完整回收。 */ }
        #refinement dependency from '合成回收成功' to '合成目的';
    }
    package Structure {
        part def '合成載具' :> System {
            attribute apogee : LengthValue;
            #tpm attribute dryMass : MassValue { @TpmTrend { atMDR = 19.0; } }
            part '合成回收' : '合成回收組';
        }
        part def '合成回收組' :> Subsystem;
        part craft : '合成載具' {
            :>> apogee = 2900 [m];
        }
    }
    package Requirements {
        requirement <'REQ-SYS-001'> '合成回收需求' : SystemRequirement {
            doc /* 載具應以安全速度觸水。 */
        }
        #derivation connection { end #derive ::> '合成回收需求'; end #original ::> NGOs::'合成回收成功'; }
        requirement <'REQ-SUB-001'> '合成下降需求' : SubsystemRequirement {
            doc /* 合成回收組應使觸水下降率小於 12 m/s。 */
        }
        #derivation connection { end #derive ::> '合成下降需求'; end #original ::> '合成回收需求'; }
        satisfy '合成下降需求' by Structure::craft.'合成回收';
        requirement <'MOP-001'> '觸水下降率應小於 12 m/s' : MOP {
            doc /* 合成回收組的觸水下降率。MDR：13.5；目前值：11.8 */
        }
        #derivation connection { end #derive ::> '觸水下降率應小於 12 m/s'; end #original ::> '合成下降需求'; }
        requirement <'MOP-002'> '遠地點高度應大於 2800 m' : MOP {
            doc /* 載具遠地點。 */
            subject s : Structure::'合成載具';
            require constraint { s.apogee >= 2800 [m] }
        }
        #derivation connection { end #derive ::> '遠地點高度應大於 2800 m'; end #original ::> '合成回收需求'; }
        requirement <'MOP-003'> '綜合性能應達標' : MOP {
            doc /* 看不出屬於哪個結構。 */
        }
    }
    package Verification {
        verification <'VER-001'> '合成落水試驗' : VerificationEvent {
            objective { verify Requirements::'觸水下降率應小於 12 m/s'; }
        }
    }`;

test("轉換的小規則：名稱去掉應與門檻、說明裡的目前值、判斷不出節點的不猜", () => {
  assert.equal(measureName("觸水下降率應小於 12 m/s"), "觸水下降率");
  assert.equal(measureName("乾重不超過 20 kg"), "乾重");
  assert.equal(measureName("遠地點高度"), "遠地點高度");
  assert.deepEqual(docValues("MDR：13.5；PDR 目前值 12.1；目前值：11.8").map((v) => [v.gate, v.value]), [["mdr", "13.5"], ["pdr", "12.1"], [null, "11.8"]]);
});

test("轉換預覽與套用（不經伺服器）：逐條對照、待指定、轉換後能解析、判定正確、MOP 追到 MOE", async () => {
  const texts = new Map([["model.sysml", `${HEAD}${LEGACY}\n}\n`]]);
  const a = await run(texts);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const plan = planConversion(a, texts), it = (k: string) => plan.find((p) => p.key.endsWith(k))!;
  assert.equal(plan.length, 4);
  const m1 = it("觸水下降率應小於 12 m/s");
  assert.equal(m1.newName, "觸水下降率"); assert.equal(m1.owner?.label, "合成回收組"); assert.equal(m1.type, "SpeedValue");
  assert.deepEqual(m1.up.map((u) => u.label), ["MOE-001 合成回收成功"], "從原本衍生自的需求往上找到 MOE");
  assert.deepEqual(m1.reqs.map((r) => r.label), ["REQ-SUB-001 合成下降需求"]);
  assert.equal(m1.verifyMoves[0].to[0].label, "REQ-SUB-001 合成下降需求");
  assert.deepEqual(m1.pending, ["說明裡「目前值：11.8」是哪個節點的值"], "判斷不出節點的不猜");
  assert.equal(it("遠地點高度應大於 2800 m").reuse, true, "條件量的是既有屬性：直接標成 MOP");
  const m3 = it("綜合性能應達標");
  assert.equal(m3.owner, null); assert.deepEqual(m3.pending, ["所屬結構", "往上連到哪個 MOE"]);
  assert.deepEqual(it("dryMass").pending, ["往上連到哪個 MOE"]);

  const moe = a.elements.find((e) => e.shortName === "MOE-001")!.id;
  const ov = { [m1.key]: { gates: { "1": "pdr" } }, [it("dryMass").key]: { up: [moe] } };
  const r = await applyConversion(texts, run, ov);
  assert.deepEqual(r.skipped.map((s) => s.why), ["所屬結構待指定"], "所屬結構沒定的不轉");
  const b = await run(new Map([...texts, ...r.texts]));
  assert.ok(b.ok, JSON.stringify(b.diagnostics.slice(0, 2)));
  const g = mopGraph(b.elements, b.relations), by = (n: string) => b.elements.find((e) => e.name === n)!;
  for (const n of ["觸水下降率", "apogee", "dryMass"]) { assert.ok(isMop(by(n)), `${n} 是 MOP`); assert.deepEqual(g.moesOf(by(n)).map((x) => x.shortName), ["MOE-001"], `${n} 追到 MOE`); }
  assert.deepEqual(by("觸水下降率").attrs.atMDR, "13.5"); assert.equal(by("觸水下降率").attrs.atPDR, "11.8", "人指定的節點才寫入");
  assert.deepEqual(g.reqsOf(by("觸水下降率")).map((x) => x.shortName), ["REQ-SUB-001"]);
  assert.ok(isLegacyMop(by("綜合性能應達標")), "待指定的那一條原樣留著");
  assert.ok(b.relations.some((x) => x.kind === "verify" && x.to === by("合成下降需求").id), "驗證改成驗證量它的需求");
  const text = r.texts.get("model.sysml")!;
  assert.match(text, /原本寫成需求：MOP-001 觸水下降率應小於 12 m\/s。/, "原本的需求句與編號留在說明");
  assert.match(text, /原條件：s\.apogee >= 2800 \[m\]/, "原本的門檻留在註解");
  // 轉換後 MOE 有三個 MOP；舊格式的提醒只剩一條
  assert.equal(fwOf(b).mopNotes.filter((n) => n.kind === "legacyMop")[0].text.startsWith("有 1 個"), true);
});

test("轉換：舊 MOP 自己的門檻沒有需求量它，會新增一條需求接住門檻（Mars 2026-12-10），滿足與驗證跟著過去", async () => {
  const texts = new Map([["model.sysml", `${HEAD}
    package NGOs { requirement <'MOE-001'> '合成成功' : MOE; }
    package Structure {
        part def '合成機' :> System { attribute range : LengthValue; }
        part craft : '合成機' { :>> range = 900 [m]; }
    }
    package Requirements {
        requirement <'REQ-SYS-001'> '合成既有' : SystemRequirement;
        requirement <'MOP-009'> '航程應大於 800 m' : MOP {
            doc /* 合成航程。 */
            subject s : Structure::'合成機';
            require constraint { s.range >= 800 [m] }
        }
        satisfy '航程應大於 800 m' by Structure::craft;
        #trace dependency from '航程應大於 800 m' to NGOs::'合成成功';
    }
    package Verification {
        verification <'VER-009'> '合成量測' : VerificationEvent { objective { verify Requirements::'航程應大於 800 m'; } }
    }
}
`]]);
  const a = await run(texts);
  assert.ok(a.ok, JSON.stringify(a.diagnostics.slice(0, 2)));
  const [it] = planConversion(a, texts);
  assert.equal(it.newReq?.shortName, "REQ-SYS-002", "接在現有最大號後面");
  assert.equal(it.newReq?.category, "SystemRequirement");
  assert.equal(it.newReq?.expr, "s.range >= 800 [m]");
  assert.match(it.notes.join("\n"), /會新增需求 REQ-SYS-002/);
  const r = await applyConversion(texts, run, {}, [it.key]);
  const b = await run(new Map([...texts, ...r.texts]));
  assert.ok(b.ok, JSON.stringify(b.diagnostics.slice(0, 2)));
  const g = mopGraph(b.elements, b.relations), req = b.elements.find((e) => e.shortName === "REQ-SYS-002")!, m = b.elements.find((e) => e.name === "range")!;
  assert.equal(req.name, "航程應大於 800 m");
  assert.deepEqual(g.reqsOf(m).map((x) => x.shortName), ["REQ-SYS-002"], "新需求細化這個 MOP");
  assert.deepEqual(g.moesOf(m).map((x) => x.shortName), ["MOE-001"]);
  assert.equal(verdictLookup(b.satisfaction)(req), "holds", "原本的滿足者滿足新需求，判得出 PASS");
  assert.ok(b.relations.some((x) => x.kind === "verify" && x.to === req.id), "驗證事件改驗證新需求");
  assert.ok(b.relations.some((x) => x.kind === "trace" && x.from === m.id), "MOP 往上用追溯");
});

// ───────── 經過伺服器：新增 MOP、標 TPM、轉換預覽與套用、復原 ─────────
const PORT = 19027, PUB = 19028;
const I = `http://127.0.0.1:${PORT}`, B = `${I}/api/projects/mop1`;
let home = "", server: ChildProcess;
async function call(url: string, method = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { method, headers: { "content-type": "application/json", origin: I }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}
before(async () => {
  home = await fsp.mkdtemp(path.join(os.tmpdir(), "jri-mop-"));
  await fsp.writeFile(path.join(home, "config.json"), JSON.stringify({ sessionSecret: "synthetic-session-secret-for-tests", publicUrl: `http://127.0.0.1:${PUB}` }));
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home, JRI_GH: "/nonexistent-gh" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${I}/api/me`)).ok) break; } catch { /* 還沒起來 */ } await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await call(`${I}/api/projects`, "POST", { id: "mop1", name: "合成", kind: "annual", template: "blank" })).status, 200);
  const r = await call(`${B}/files/model.sysml`, "PUT", { content: `${HEAD}${LEGACY}\n}\n`, message: "合成舊格式" });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
});
after(async () => { server?.kill(); await new Promise((r) => setTimeout(r, 800)); await fsp.rm(home, { recursive: true, force: true }).catch(() => {}); });

test("API：轉換預覽不寫入；套用一次提交；復原整個回去；開專案不會自動轉換", async () => {
  const v0 = (await call(B)).data, text0 = (await call(`${B}/files/model.sysml`)).data.content;
  assert.ok(v0.analysis.elements.some((e: any) => e.category === "MOP" && e.kind === "RequirementUsage"), "打開專案不會自動轉換");
  const p = await call(`${B}/mops/convert/preview`, "POST", {});
  assert.equal(p.status, 200, JSON.stringify(p.data).slice(0, 300));
  assert.equal(p.data.items.length, 4);
  assert.deepEqual(p.data.only.length, 1, "預設只勾不用指定的那一條");
  assert.equal(p.data.trial.ok, true); assert.ok(p.data.trial.diff[0].lines.some((l: any) => l.op === "+" && l.text.includes("#mop")));
  assert.equal((await call(`${B}/files/model.sysml`)).data.content, text0, "預覽沒有寫入");
  const moe = v0.analysis.elements.find((e: any) => e.shortName === "MOE-001").id;
  const keys = p.data.items.filter((x: any) => x.owner).map((x: any) => x.key);
  const tpmKey = p.data.items.find((x: any) => x.kind === "legacyTpm").key;
  const r = await call(`${B}/mops/convert`, "POST", { only: keys, overrides: { [tpmKey]: { up: [moe] } } });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  assert.equal(r.data.done.length, 3);
  assert.equal(r.data.analysis.elements.filter((e: any) => e.category === "MOP" && e.kind === "AttributeUsage").length, 3);
  const hist = (await call(`${B}/history`)).data;
  assert.match(hist[0].message, /性能量度舊格式轉換：3 項/, "一次提交");
  assert.equal((await call(`${B}/undo`, "POST", {})).status, 200);
  assert.equal((await call(`${B}/files/model.sysml`)).data.content, text0, "復原一步就整個回去");
  assert.equal((await call(`${B}/mops/convert`, "POST", { only: [] })).status, 400, "沒勾選不轉");
});

test("API：新增 MOP（拒絕寫「應」與門檻）、往上連到 MOE、標成 TPM、需求指到它", async () => {
  const v = (await call(B)).data;
  const sys = v.analysis.elements.find((e: any) => e.name === "合成載具").id, moe = v.analysis.elements.find((e: any) => e.shortName === "MOE-001").id;
  assert.equal((await call(`${B}/mops`, "POST", { owner: sys, name: "航程應大於 5 km", type: "LengthValue" })).status, 400);
  const r = await call(`${B}/mops`, "POST", { owner: sys, name: "航程", type: "LengthValue", up: moe });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const m = r.data.analysis.elements.find((e: any) => e.id === r.data.selected);
  assert.equal(m.category, "MOP"); assert.equal(m.name, "航程");
  assert.ok(r.data.analysis.relations.some((x: any) => x.kind === "trace" && x.from === m.id && x.to === moe));
  const t = await call(`${B}/mops/tpm`, "POST", { id: m.id, on: true });
  assert.equal(t.status, 200); assert.ok(t.data.analysis.elements.find((e: any) => e.id === t.data.selected).tags.includes("TPM"));
  const req = t.data.analysis.elements.find((e: any) => e.shortName === "REQ-SYS-001").id;
  const l = await call(`${B}/relations`, "POST", { kind: "refine", from: req, to: t.data.selected });
  assert.equal(l.status, 200);
  const c = await call(`${B}/elements/condition`, "POST", { id: req, subject: sys, attribute: "航程", op: ">=", value: "5", unit: "km" });
  assert.equal(c.status, 200, JSON.stringify(c.data).slice(0, 300));
  const after = c.data.analysis.elements.find((e: any) => e.shortName === "REQ-SYS-001");
  assert.equal(after.cond, "s.'航程' >= 5.0 [km]");
  const off = await call(`${B}/mops/tpm`, "POST", { id: c.data.analysis.elements.find((e: any) => e.name === "航程").id, on: false });
  assert.equal(off.status, 200); assert.ok(!off.data.analysis.elements.find((e: any) => e.name === "航程").tags.includes("TPM"));
});
