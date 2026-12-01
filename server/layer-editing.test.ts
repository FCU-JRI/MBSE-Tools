// 圖上編輯（MOD-07～09、21、40）的伺服器端：關係規則前後端一致、使用與定義、刪除預覽與限制、整批刪除與一次復原、
// 新增時放進上層與標層級、新套件和搬移一次存好、唯讀不能寫。全部是合成資料；每次寫入都重新解析，並看寫出的 SysML。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { REL_KINDS, relationChoices, relationError } from "../web/src/relations.ts";

const PORT = 18967, PUB = 18968;
const I = `http://127.0.0.1:${PORT}`;
let home = "", server: ChildProcess, v: any;

async function call(url: string, method = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { method, headers: { "content-type": "application/json", origin: I }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}
const B = `${I}/api/projects/le1`;
async function send(p: string, body: unknown, want = 200, method = "POST"): Promise<any> {
  const r = await call(`${B}${p}`, method, body);
  assert.equal(r.status, want, `${p} ${JSON.stringify(body).slice(0, 200)} → ${JSON.stringify(r.data).slice(0, 300)}`);
  if (r.data?.analysis) { v = r.data; assert.equal(v.analysis.ok, true); }
  return r.data;
}
const text = async () => (await call(`${B}/files/model.sysml`)).data.content as string;
const commits = async () => Number(execFileSync("git", ["-C", path.join(home, "projects", "le1"), "rev-list", "--count", "HEAD"], { encoding: "utf8" })); // /history 最多只給 100 筆
const at = (q: string) => { const e = v.analysis.elements.find((x: any) => x.qualifiedName === `Project::${q}`); assert.ok(e, `找不到 ${q}`); return e; };
const has = (q: string) => v.analysis.elements.some((x: any) => x.qualifiedName === `Project::${q}`);

const MODEL = `package Project {
    private import ScalarValues::*;
    private import ISQ::*;
    private import SI::*;
    private import JRI::*;
    package Stakeholders {
        part <'STK-1'> '合成關係人' : Stakeholder;
        requirement <'EXP-1'> '合成期望' : Expectation;
    }
    package Structure {
        part def <'SYS-1'> '合成系統' :> System {
            part b1 : '合成乙';
            part b2 : '合成乙';
            part c : '合成丙';
        }
        part def <'SUB-1'> '合成乙' :> Subsystem;
        part def <'SUB-2'> '合成丙' :> Subsystem {
            part d : '合成丁';
        }
        part def <'CMP-1'> '合成丁' :> Component;
        part def <'CMP-2'> '合成散件' :> Component;
    }
    package Behavior {
        action <'PH-0'> '合成任務' : MissionPhase {
            action <'PH-1'> '合成階段一' : MissionPhase;
            action <'PH-2'> '合成階段二' : MissionPhase;
        }
        action <'FN-1'> '合成功能' : Function;
        state <'MODE-0'> '合成總模式' : Mode {
            state <'MODE-1'> '合成模式一' : Mode;
            state <'MODE-2'> '合成模式二' : Mode;
        }
    }
    package UseCases {
        use case <'UC-901'> '合成案例一' : UseCase;
        use case <'UC-902'> '合成案例二' : UseCase;
    }
    package Requirements {
        requirement <'REQ-1'> '合成系統需求' : SystemRequirement;
        requirement <'REQ-2'> '合成次系統需求' : SubsystemRequirement;
    }
    package Risks {
        item <'RISK-1'> '合成風險' : Risk;
    }
    package Decisions {
        item <'DEC-1'> '合成決策' : DesignDecision;
    }
}
`;
const reset = async () => { await send("/files/model.sysml", { content: MODEL, message: "合成：還原" }, 200, "PUT"); v = (await call(B)).data; assert.equal(v.analysis.ok, true); };

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "jri-layer-edit-"));
  await fs.writeFile(path.join(home, "config.json"), JSON.stringify({ sessionSecret: "synthetic-session-secret-for-tests", publicUrl: `http://127.0.0.1:${PUB}` }));
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home, JRI_GH: "/nonexistent-gh" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${I}/api/me`)).ok) break; } catch { /* 還沒起來 */ } await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await call(`${I}/api/projects`, "POST", { id: "le1", name: "合成", kind: "annual", template: "blank" })).status, 200);
  await reset();
});
after(async () => { server?.kill(); await new Promise((r) => setTimeout(r, 800)); await fs.rm(home, { recursive: true, force: true }).catch(() => {}); });

// 每種關係的允許與拒絕：[起點, 終點, 寫出的文字] 與 [起點, 終點, 原因]
const CASES: Record<string, { ok: [string, string, RegExp]; no: [string, string, RegExp] }> = {
  compose: { ok: ["Structure::合成丙", "Structure::合成散件", /part '合成散件' : Project::Structure::'合成散件';/], no: ["Structure::合成丁", "Structure::合成系統", /已經在「合成丁」的下層|已經在「合成系統」的下層/] },
  connect: { ok: ["Structure::合成系統::b1", "Structure::合成系統::c", /connect b1 to c;/], no: ["Structure::合成乙", "Structure::合成丙", /必須是零件的使用/] },
  satisfy: { ok: ["Structure::合成乙", "Requirements::合成次系統需求", /satisfy Project::Requirements::'合成次系統需求';/], no: ["Structure::合成乙", "Risks::合成風險", /對象必須是需求/] },
  allocate: { ok: ["Behavior::合成功能", "Structure::合成丁", /allocate Project::Behavior::'合成功能' to d;/], no: ["Behavior::合成功能", "Structure::合成乙", /有 2 個使用/] },
  derive: { ok: ["Requirements::合成次系統需求", "Requirements::合成系統需求", /end #derive ::> Project::Requirements::'合成次系統需求'; end #original ::> Project::Requirements::'合成系統需求';/], no: ["Requirements::合成系統需求", "Risks::合成風險", /衍生只能連接需求類/] },
  basis: { ok: ["Requirements::合成次系統需求", "Decisions::合成決策", /#basis dependency from Project::Requirements::'合成次系統需求' to Project::Decisions::'合成決策';/], no: ["Decisions::合成決策", "Requirements::合成系統需求", /起點必須是需求/] },
  succession: { ok: ["Behavior::合成任務::合成階段一", "Behavior::合成任務::合成階段二", /first '合成階段一' then '合成階段二';/], no: ["Behavior::合成功能", "Behavior::合成任務", /同一個任務或活動之內/] },
  transition: { ok: ["Behavior::合成總模式::合成模式一", "Behavior::合成總模式::合成模式二", /transition first '合成模式一' then '合成模式二';/], no: ["Behavior::合成任務::合成階段一", "Behavior::合成任務::合成階段二", /同一個模式之內/] },
  include: { ok: ["UseCases::合成案例一", "UseCases::合成案例二", /include Project::UseCases::'合成案例二';/], no: ["UseCases::合成案例一", "Requirements::合成系統需求", /只能連接兩個使用案例/] },
  fix: { ok: ["Risks::合成風險", "Structure::合成丁", /#fix dependency from Project::Risks::'合成風險' to Project::Structure::'合成丁';/], no: ["Decisions::合成決策", "Structure::合成丁", /起點必須是風險/] },
  refine: { ok: ["Requirements::合成系統需求", "Stakeholders::合成期望", /#refinement dependency from Project::Requirements::'合成系統需求' to Project::Stakeholders::'合成期望';/], no: ["Requirements::合成系統需求", "Requirements::合成系統需求", /不能把元素連到自己/] },
  trace: { ok: ["UseCases::合成案例一", "Stakeholders::合成關係人", /actor :> Project::Stakeholders::'合成關係人';/], no: ["Risks::合成風險", "Risks::合成風險", /不能把元素連到自己/] },
};

test("12 種關係：允許的寫出正確的 SysML，再建一次會說已經存在；不允許的說明原因，而且不寫入", async () => {
  assert.deepEqual(Object.keys(CASES).sort(), REL_KINDS.map((k) => k.kind).sort(), "每一種關係都有測到");
  for (const [kind, c] of Object.entries(CASES)) {
    await reset();
    const head = await commits();
    const no = [at(c.no[0]), at(c.no[1])];
    assert.match(relationError(v.analysis, kind, no[0], no[1]) ?? "", c.no[2], `${kind} 前端的原因`);
    assert.match((await send("/relations", { kind, from: no[0].id, to: no[1].id }, 400)).error, c.no[2], `${kind} 伺服器的原因`);
    assert.equal(await commits(), head, `${kind} 被拒絕就不寫入`);
    const [a, b] = [at(c.ok[0]), at(c.ok[1])];
    assert.equal(relationError(v.analysis, kind, a, b), null, kind);
    await send("/relations", { kind, from: a.id, to: b.id });
    assert.match(await text(), c.ok[2], `${kind} 寫出的文字`);
    assert.equal(await commits(), head + 1, `${kind} 一次操作一個提交`);
    if (kind === "compose") continue; // 組成可以有第二個零件，另外測
    const to = kind === "allocate" ? at("Structure::合成丙::d") : at(c.ok[1]);
    assert.ok(v.analysis.relations.some((r: any) => r.kind === kind && r.from === at(c.ok[0]).id && r.to === to.id), `${kind} 解析得回來`);
    assert.equal(relationError(v.analysis, kind, at(c.ok[0]), to), "這條關係已經存在。");
    assert.match((await send("/relations", { kind, from: at(c.ok[0]).id, to: to.id }, 400)).error, /已經存在/);
  }
});

test("前後端判斷一致：各種元素兩兩比對，前端不行的伺服器用同樣的原因拒絕，前端可以的寫得進去", async () => {
  await reset();
  // 同一種關係、同樣的元素種類與結果只取一組，免得重複；兩邊都從同一份模型開始
  const els = v.analysis.elements.filter((e: any) => /(Usage|Definition)$/.test(e.kind) && e.category);
  const seen = new Set<string>();
  let yes = 0, no = 0;
  for (const { kind } of REL_KINDS) for (const a of els) for (const b of els) {
    const err = relationError(v.analysis, kind, a, b);
    const key = `${kind}|${a.kind}|${b.kind}|${err ? err.replace(/「[^」]*」/g, "") : "ok"}${["connect", "succession", "transition"].includes(kind) ? `|${a.owner === b.owner}` : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = await call(`${B}/relations`, "POST", { kind, from: a.id, to: b.id });
    if (err) { no++; assert.equal(r.status, 400, `${key}：${JSON.stringify(r.data).slice(0, 160)}`); assert.equal(r.data.error, err, key); continue; }
    yes++;
    assert.equal(r.status, 200, `前端說可以，伺服器或解析器拒絕：${kind} ${a.qualifiedName} → ${b.qualifiedName}：${r.data.error ?? r.data.diagnostics?.[0]?.message}`);
    assert.equal(r.data.analysis.ok, true);
    assert.equal((await call(`${B}/undo`, "POST", {})).status, 200);
  }
  assert.ok(yes > 30 && no > 60, `測到 ${yes} 組允許、${no} 組拒絕`);
  assert.equal(await text(), MODEL, "全部復原後內容不變");
});

test("定義與使用：connect 換成零件的使用，有多個使用時全部列出來讓人選；allocate 也是", async () => {
  await reset();
  const b = at("Structure::合成乙").id, c = at("Structure::合成丙").id, u = (n: string) => at(`Structure::合成系統::${n}`).id;
  assert.deepEqual(relationChoices(v.analysis, "connect", b, c), [{ from: u("b1"), to: u("c") }, { from: u("b2"), to: u("c") }]);
  assert.deepEqual(relationChoices(v.analysis, "connect", c, at("Structure::合成丁").id), [], "不在同一個上層");
  assert.deepEqual(relationChoices(v.analysis, "allocate", at("Behavior::合成功能").id, b), [{ from: at("Behavior::合成功能").id, to: u("b1") }, { from: at("Behavior::合成功能").id, to: u("b2") }]);
  assert.deepEqual(relationChoices(v.analysis, "satisfy", b, at("Requirements::合成次系統需求").id), [{ from: b, to: at("Requirements::合成次系統需求").id }], "satisfy 用定義本身");
  // 選了第二個使用，就真的寫第二個
  const pick = relationChoices(v.analysis, "connect", b, c)[1];
  await send("/relations", { kind: "connect", ...pick });
  assert.match(await text(), /connect b2 to c;/);
  assert.doesNotMatch(await text(), /connect b1 to c;/);
  await send("/relations", { kind: "allocate", from: at("Behavior::合成功能").id, to: u("b2") });
  assert.match(await text(), /allocate Project::Behavior::'合成功能' to b2;/);
});

test("組成：同一個定義放進同一個上層第二次，零件名稱不重複；改組成線也不能繞回自己", async () => {
  await reset();
  const c = () => at("Structure::合成丙").id, x = () => at("Structure::合成散件").id;
  await send("/relations", { kind: "compose", from: c(), to: x() });
  await send("/relations", { kind: "compose", from: c(), to: x() });
  assert.ok(has("Structure::合成丙::合成散件") && has("Structure::合成丙::合成散件2"));
  const r = await send("/relations/change", { kind: "compose", usage: at("Structure::合成系統::c").id, newFrom: at("Structure::合成丁").id, newTo: at("Structure::合成丙").id }, 400);
  assert.match(r.error, /已經在「合成丙」的下層/);
  // 上層已經有用短名稱寫型別的零件（b1 : 合成乙）：再放一次不能蓋住它
  await send("/relations", { kind: "compose", from: at("Structure::合成系統").id, to: at("Structure::合成乙").id });
  assert.ok(at("Structure::合成系統::合成乙2").typeIds.includes(at("Structure::合成乙").id) && at("Structure::合成系統::b1").typeIds.includes(at("Structure::合成乙").id));
});

test("刪除預覽：列出會一起刪掉的元素、關係和註解，而且和真的刪除結果相同", async () => {
  await reset();
  await send("/relations", { kind: "fix", from: at("Risks::合成風險").id, to: at("Structure::合成乙").id });
  await send("/relations", { kind: "connect", from: at("Structure::合成系統::b1").id, to: at("Structure::合成系統::c").id });
  await send("/comments", { aboutId: at("Structure::合成乙").id, text: "合成說明甲" });
  await send("/files/model.sysml", { content: (await text()).replace("    package Risks {", "    comment Both about Structure::'合成乙', Structure::'合成丁' /* 兩個對象 */\n    package Risks {"), message: "合成：兩個對象的註解" }, 200, "PUT");
  v = (await call(B)).data;
  const id = at("Structure::合成乙").id, head = await commits(), before = await text();
  const p = await send("/elements/delete/preview", { ids: [id] });
  assert.deepEqual(p.targets.map((t: any) => t.name), ["SUB-1 合成乙"]);
  assert.deepEqual(p.elements.map((e: any) => [e.name, e.in]).sort(), [["b1", "合成系統"], ["b2", "合成系統"]], "以它為型別的零件");
  assert.deepEqual(p.relations.map((r: any) => `${r.kind} ${r.from}→${r.to}`).sort(), ["connect b1→c", "fix RISK-1 合成風險→SUB-1 合成乙"]);
  assert.deepEqual(p.comments, ["合成說明甲"]);
  assert.deepEqual(p.trimmed, ["兩個對象"]);
  assert.equal(await commits(), head, "預覽不儲存");
  assert.equal(await text(), before);
  await send("/elements/delete", { id });
  for (const q of ["Structure::合成乙", "Structure::合成系統::b1", "Structure::合成系統::b2"]) assert.ok(!has(q), q);
  const after = await text();
  assert.doesNotMatch(after, /合成說明甲|合成乙|connect b1/);
  assert.match(after, /comment Both about Structure::'合成丁' \/\* 兩個對象 \*\//, "還有別的對象就留下註解");
  assert.ok(has("Structure::合成系統::c") && has("Risks::合成風險"), "其他的都還在");
  await send("/undo", {});
  assert.equal(await text(), before, "復原一次就全部回來");
});

test("刪除限制：下一層還有元素、共用元件庫和工具建立的套件都不能刪；沒有下一層的照樣能刪", async () => {
  await reset();
  const no = async (q: string, why: RegExp) => {
    const head = await commits();
    for (const p of ["/elements/delete/preview", "/elements/delete"]) assert.match((await send(p, { id: at(q).id }, 400)).error, why, `${p} ${q}`);
    assert.equal(await commits(), head);
  };
  await no("Structure::合成系統", /「SYS-1 合成系統」的下一層還有 3 個元素（合成乙、合成乙、合成丙）/);
  await no("Structure::合成丙", /「SUB-2 合成丙」的下一層還有 1 個元素（合成丁）/);
  await no("Structure", /工具依類別建立的套件/);
  // 原本能刪的都不受影響：沒有零件的定義、零件使用、裡面有階段或模式的任務與總模式、需求、風險、決策、關係人、使用案例
  for (const q of ["Structure::合成散件", "Structure::合成丁", "Structure::合成系統::b1", "Behavior::合成任務", "Behavior::合成總模式", "Requirements::合成系統需求", "Risks::合成風險", "Decisions::合成決策", "Stakeholders::合成關係人", "UseCases::合成案例一"]) {
    await reset();
    await send("/elements/delete", { id: at(q).id });
    assert.ok(!has(q), q);
  }
});

test("多選刪除：全部成功才儲存，一次復原；下一層的元素一起選就能刪", async () => {
  await reset();
  const head = await commits(), start = await text();
  const ids = () => ["Risks::合成風險", "Structure::合成系統"].map((q) => at(q).id);
  assert.match((await send("/elements/delete", { ids: ids() }, 400)).error, /下一層/);
  assert.equal(await commits(), head); assert.ok(has("Risks::合成風險"), "其中一個不能刪，就全部不刪");
  assert.match((await send("/elements/delete", { ids: [at("Risks::合成風險").id, "不存在"] }, 400)).error, /找不到/);
  assert.equal(await text(), start);
  await send("/elements/delete", { ids: ["Structure::合成丙", "Structure::合成丁", "Risks::合成風險"].map((q) => at(q).id) });
  for (const q of ["Structure::合成丙", "Structure::合成丁", "Structure::合成系統::c", "Risks::合成風險"]) assert.ok(!has(q), q);
  assert.equal(await commits(), head + 1, "只有一個提交");
  await send("/undo", {});
  assert.equal(await text(), start);
  await send("/redo", {});
  assert.ok(!has("Structure::合成丙"));
});

test("刪除提醒：推算歸在這一層的需求和風險只提醒、不擋，也不會一起刪掉；一起選取的不列", async () => {
  await reset();
  await send("/relations", { kind: "satisfy", from: at("Structure::合成乙").id, to: at("Requirements::合成次系統需求").id });
  await send("/elements", { category: "Risk", name: "合成次系統風險", layer: "subsystem" });
  await send("/relations", { kind: "trace", from: at("Risks::合成次系統風險").id, to: at("Structure::合成乙").id });
  const ids = (...q: string[]) => q.map((x) => at(x).id), stays = async (list: string[]) => (await send("/elements/delete/preview", { ids: list })).stays;
  const one = await stays(ids("Structure::合成乙"));
  assert.equal(one.length, 1);
  assert.equal(one[0].layer, "SUB-1 合成乙");
  assert.deepEqual(one[0].items.map((x: string) => x.split(" ").pop()).sort(), ["合成次系統需求", "合成次系統風險"].sort());
  assert.deepEqual((await stays(ids("Structure::合成乙", "Risks::合成次系統風險")))[0].items, ["REQ-2 合成次系統需求"], "一起刪的不列");
  assert.deepEqual(await stays(ids("Structure::合成乙", "Risks::合成次系統風險", "Requirements::合成次系統需求")), []);
  assert.deepEqual(await stays(ids("Structure::合成散件")), [], "沒有自己層級圖的元件");
  assert.deepEqual(await stays(ids("Risks::合成次系統風險")), [], "不是系統、次系統或元件");
  const start = await text(), head = await commits();
  await send("/elements/delete", { id: at("Structure::合成乙").id });
  assert.ok(!has("Structure::合成乙") && has("Requirements::合成次系統需求") && has("Risks::合成次系統風險"), "照樣可以刪，需求和風險留著");
  assert.equal(await commits(), head + 1);
  await send("/undo", {});
  assert.equal(await text(), start);
  // 還有零件組成的下一層時仍然擋下
  assert.match((await send("/elements/delete/preview", { id: at("Structure::合成丙").id }, 400)).error, /下一層還有 1 個元素/);
});

test("介面：整批刪除時連同兩端的連接埠", async () => {
  await reset();
  await send("/interfaces", { system: at("Structure::合成系統").id, a: at("Structure::合成系統::b1").id, b: at("Structure::合成系統::c").id, name: "合成介面", kind: "電", params: [] });
  const f = v.analysis.elements.find((e: any) => e.kind === "InterfaceUsage");
  assert.match(await text(), new RegExp(`port <'${f.shortName}-A'>`));
  await send("/elements/delete", { ids: [f.id, at("Risks::合成風險").id] });
  assert.doesNotMatch(await text(), new RegExp(f.shortName));
});

test("新增：放進上層和標層級都在同一個提交，只有允許的類別能標層級", async () => {
  await reset();
  const head = await commits(), start = await text();
  const r = await send("/elements", { category: "Component", name: "合成新元件", composeInto: at("Structure::合成乙").id });
  assert.equal(r.created, at("Structure::合成新元件").id);
  assert.ok(at("Structure::合成乙::合成新元件").typeIds.includes(r.created), "上層多了以它為型別的零件");
  assert.equal(await commits(), head + 1);
  await send("/undo", {});
  assert.equal(await text(), start, "定義和零件一次復原");
  await send("/elements", { category: "Risk", name: "合成新風險", layer: "subsystem" });
  assert.equal(at("Risks::合成新風險").attrs.layer, "subsystem");
  assert.match(await text(), /@LayerTag \{ layer = "subsystem"; \}/);
  assert.match((await send("/elements", { category: "UseCase", name: "合成亂標", layer: "system" }, 400)).error, /不能標層級/);
  assert.match((await send("/elements", { category: "Risk", name: "合成亂標", layer: "別的" }, 400)).error, /層級只能是/);
  assert.match((await send("/elements", { category: "Risk", name: "合成放錯", composeInto: at("Structure::合成乙").id }, 400)).error, /只能連接兩個定義/);
  assert.ok(!has("UseCases::合成亂標") && !has("Risks::合成亂標") && !has("Risks::合成放錯"), "失敗就什麼都不寫");
});

test("套件：建立新套件並搬進去只有一個提交，搬出後可以刪掉空套件；註解可以新增、修改、刪除", async () => {
  await reset();
  const head = await commits(), start = await text();
  const r = await send("/elements/move", { ids: [at("UseCases::合成案例一").id, at("UseCases::合成案例二").id], newPackage: "合成套件" });
  assert.ok(has("UseCases::合成套件::合成案例一") && has("UseCases::合成套件::合成案例二"));
  assert.equal(r.packageId, at("UseCases::合成套件").id);
  assert.equal(await commits(), head + 1);
  assert.match((await send("/elements/move", { ids: [at("Risks::合成風險").id], newPackage: "合成套件" }, 400)).error, /已經有叫/);
  await send("/undo", {});
  assert.equal(await text(), start);
  await send("/redo", {});
  assert.match((await send("/elements/delete", { id: at("UseCases::合成套件").id }, 400)).error, /裡面還有項目/);
  await send("/elements/move", { ids: ["合成案例一", "合成案例二"].map((n) => at(`UseCases::合成套件::${n}`).id), packageId: null });
  await send("/elements/delete", { id: at("UseCases::合成套件").id });
  assert.ok(!has("UseCases::合成套件") && has("UseCases::合成案例一"));
  const c = await send("/comments", { aboutId: at("Risks::合成風險").id, text: "合成註解" });
  await send("/comments", { id: c.created, text: "合成註解改" }, 200, "PATCH");
  assert.match(await text(), /comment Note1 about '合成風險' \/\* 合成註解改 \*\//);
  await send("/elements/delete", { ids: [c.created] });
  assert.doesNotMatch(await text(), /合成註解/);
});

test("權限：沒登入的公開連線不能刪除、預覽刪除、建立關係或新增", async () => {
  const post = async (p: string, body: unknown) => (await fetch(`http://127.0.0.1:${PUB}/api/projects/le1${p}`, { method: "POST", headers: { "content-type": "application/json", origin: `http://127.0.0.1:${PUB}` }, body: JSON.stringify(body) })).status;
  const head = await commits();
  for (const [p, b] of [["/elements/delete", { ids: [at("Risks::合成風險").id] }], ["/elements/delete/preview", { ids: [at("Risks::合成風險").id] }], ["/relations", { kind: "trace" }], ["/elements", { category: "Risk", name: "x" }], ["/elements/move", { ids: [] }]] as const) {
    const s = await post(p, b);
    assert.ok(s === 401 || s === 403, `${p} → ${s}`);
  }
  assert.equal(await commits(), head);
});
