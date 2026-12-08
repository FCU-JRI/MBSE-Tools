// 畫布的存檔：每張圖各存各的、搬移與改名後位置和標註跟著換、舊圖的資料原樣保留、超過上限要說明原因。全部是合成資料。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PORT = 18967, PUB = 18968;
const I = `http://127.0.0.1:${PORT}`;
let home = "", server: ChildProcess;
async function call(url: string, method = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { method, headers: { "content-type": "application/json", origin: I }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}
const MODEL = `package Project {
    private import ScalarValues::*;
    private import JRI::*;
    package Structure {
        part def <'SYS-901'> '合成系統' :> System {
            part b : '合成乙';
        }
        part def <'SUB-901'> '合成乙' :> Subsystem {
            part c : '合成丙';
        }
        part def <'CMP-901'> '合成丙' :> Component;
    }
    package Design {
        variation part def <'ALT-901'> '合成方案' :> DesignAlternative;
    }
    package Risks {
        item <'RISK-901'> '合成風險' : Risk;
    }
}
`;
/** 舊六種圖的位置與標註，以及自訂圖：除了搬移元素時換代號，一律不能變 */
const OLD = { bdd: { old1: { x: 1, y: 2 } }, req: { old2: { x: 3, y: 4 } }, uc: { old3: { x: 5, y: 6, w: 300, h: 200 } }, "ibd:Project::Other::X": { p: { x: 7, y: 8 } }, "stm:Project::Other::M#x": { m: { x: 9, y: 9 } }, "act:Project::Other::A": { a: { x: 1, y: 1 } } };
const note = (id: string, text = "合成") => ({ id: `note:${id}`, type: "note", x: 12, y: 24, w: 192, h: 72, text });
const OLDNOTES = { bdd: [note("o1")], "ibd:Project::Other::X": [note("o2")], "act:Project::Other::A": [note("o3")] };
const CUSTOM = { id: "custom:keep", title: "合成總覽", members: ["m1", "m2"] };
const dir = (pid: string) => path.join(home, "projects", pid);
const file = async (pid: string, f: string) => JSON.parse(await fs.readFile(path.join(dir(pid), f), "utf8"));

async function project(pid: string) {
  const B = `${I}/api/projects/${pid}`;
  assert.equal((await call(`${I}/api/projects`, "POST", { id: pid, name: "合成", kind: "annual", template: "blank" })).status, 200);
  const send = async (p: string, body: unknown, method = "POST", want = 200) => { const r = await call(`${B}${p}`, method, body); assert.equal(r.status, want, `${method} ${p} → ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
  await send("/files/model.sysml", { content: MODEL, message: "合成" }, "PUT");
  await send("/layout", { layout: OLD }, "PUT");
  await send("/diagrams", { diagrams: { custom: [CUSTOM], notes: OLDNOTES } }, "PUT");
  const els = async () => (await call(B)).data.analysis.elements as any[];
  const id = async (name: string) => { const e = (await els()).find((x) => x.name === name); assert.ok(e, `找不到 ${name}`); return e.id as string; };
  const layout = async () => (await call(`${B}/layout`)).data, diagrams = async () => (await call(`${B}/diagrams`)).data;
  const place = (diagram: string, nodes: unknown) => send("/layout", { diagram, nodes }, "PATCH");
  const notes = (diagram: string, list: unknown, want = 200) => send("/diagrams", { notes: { diagram, list } }, "PATCH", want);
  const oldKept = async () => {
    const l = await layout(), d = await diagrams();
    for (const [k, v] of Object.entries(OLD)) assert.deepEqual(l[k], v, `舊圖 ${k} 的位置變了`);
    for (const [k, v] of Object.entries(OLDNOTES)) assert.deepEqual(d.notes[k], v, `舊圖 ${k} 的標註變了`);
    assert.deepEqual(d.custom.find((c: any) => c.id === CUSTOM.id), CUSTOM);
  };
  return { B, send, els, id, layout, diagrams, place, notes, oldKept };
}

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "jri-canvas-"));
  await fs.writeFile(path.join(home, "config.json"), JSON.stringify({ sessionSecret: "synthetic-session-secret-for-tests", publicUrl: `http://127.0.0.1:${PUB}` }));
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home, JRI_GH: "/nonexistent-gh" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${I}/api/me`)).ok) break; } catch { /* 還沒起來 */ } await new Promise((r) => setTimeout(r, 100)); }
});
after(async () => { server?.kill(); await new Promise((r) => setTimeout(r, 800)); await fs.rm(home, { recursive: true, force: true }).catch(() => {}); });

test("拖曳、存標註、改自訂圖：只動那一張，舊六種圖的資料原樣還在", async () => {
  const p = await project("cs1"), sys = await p.id("合成系統"), K = "p:Project::Structure::合成系統";
  for (const k of ["map", "L1", "L2", "rest", K]) await p.place(k, { [sys]: { x: 24, y: 48 } });
  await p.place(K, { [sys]: { x: 600, y: 120 }, "tool:calc": { x: 12, y: 12 } });
  await p.notes("L1", [note("a", "第一層")]);
  await p.notes(K, [note("b", "系統")]);
  await p.send("/diagrams", { custom: { id: "custom:new", title: "新的", members: [sys] } }, "PATCH");
  await p.send("/diagrams", { custom: { id: "custom:new", title: "改名", members: [] } }, "PATCH");
  const l = await p.layout(), d = await p.diagrams();
  assert.deepEqual([l.map, l.L2, l[K]], [{ [sys]: { x: 24, y: 48 } }, { [sys]: { x: 24, y: 48 } }, { [sys]: { x: 600, y: 120 }, "tool:calc": { x: 12, y: 12 } }]);
  assert.deepEqual([d.notes.L1[0].text, d.notes[K][0].text], ["第一層", "系統"]);
  assert.deepEqual(d.custom.map((c: any) => c.title), ["合成總覽", "改名"]);
  await p.oldKept();
  // 自動排列＝清掉這張圖的位置；刪自訂圖、清掉標註也只影響那一張
  await p.place("L2", null);
  await p.notes("L1", []);
  await p.send("/diagrams", { custom: { id: "custom:new", remove: true } }, "PATCH");
  assert.equal("L2" in (await p.layout()), false);
  assert.deepEqual([Object.hasOwn((await p.diagrams()).notes, "L1"), (await p.diagrams()).notes[K].length, (await p.diagrams()).custom.length], [false, 1, 1]);
  await p.oldKept();
});

test("很多人同時改不同的圖：位置、標註、自訂圖都不會互相蓋掉", async () => {
  const p = await project("cs2"), n = [...Array(20).keys()];
  await Promise.all(n.flatMap((i) => [p.place(`k${i}`, { a: { x: i, y: i } }), p.notes(`k${i}`, [note(`n${i}`)]), p.send("/diagrams", { custom: { id: `custom:c${i}`, title: `圖 ${i}`, members: [] } }, "PATCH"), call(`${p.B}/layout`)]));
  const l = await p.layout(), d = await p.diagrams();
  for (const i of n) { assert.deepEqual(l[`k${i}`], { a: { x: i, y: i } }); assert.equal(d.notes[`k${i}`]?.length, 1); assert.ok(d.custom.some((c: any) => c.id === `custom:c${i}`)); }
  await p.oldKept();
});

test("搬進、搬出套件：層級圖的位置與標註、工具框的代號都跟著換，下層元素也換；舊圖不變", async () => {
  const p = await project("cs3"), [sub, cmp, alt, risk] = [await p.id("合成乙"), await p.id("合成丙"), await p.id("合成方案"), await p.id("合成風險")];
  const K = "p:Project::Structure::合成乙", use = (await p.els()).find((e) => e.name === "c").id;
  const spots = (a: string, b: string, u: string, t: string, r: string) => ({ [a]: { x: 12, y: 24 }, [b]: { x: 36, y: 48 }, [u]: { x: 60, y: 72 }, [`tool:trade:${t}`]: { x: 84, y: 96 }, [`tool:it:${r}`]: { x: 108, y: 120 }, "tool:it:abc1234": { x: 1, y: 1 }, "tool:calc": { x: 2, y: 2 } });
  await p.place(K, spots(sub, cmp, use, alt, risk));
  await p.notes(K, [note("a", "乙的標註")]);
  // 一個套件只能放同一個地方的項目，所以各放進自己的套件
  const move = async (id: string, name: string | null) => { const pkg = name ? (await p.send("/packages", { name })).created : null; r = await p.send("/elements/move", { ids: [id], packageId: pkg }); return r.moved[id] as string; };
  let r: any;
  const sub2 = await move(sub, "合成群"), alt2 = await move(alt, "方案群"), risk2 = await move(risk, "風險群"), use2 = use.replace(sub, sub2), K2 = "p:Project::Structure::合成群::合成乙";
  assert.ok(sub2 && sub2 !== sub && use2 !== use && alt2 !== alt);
  assert.deepEqual(r.layout[K2], spots(sub2, cmp, use2, alt2, risk2));
  assert.equal(K in r.layout, false);
  assert.deepEqual([r.diagrams.notes[K2]?.[0].text, K in r.diagrams.notes], ["乙的標註", false]);
  await p.oldKept();
  const sub3 = await move(sub2, null), alt3 = await move(alt2, null), risk3 = await move(risk2, null), q = r.analysis.elements.find((e: any) => e.id === sub3).qualifiedName;
  assert.deepEqual(r.layout[`p:${q}`], spots(sub3, cmp, use2.replace(sub2, sub3), alt3, risk3));
  assert.equal(r.diagrams.notes[`p:${q}`][0].text, "乙的標註");
  await p.oldKept();
});

test("改名：這一層的位置與標註跟著換；名稱開頭相同的別張圖不受影響", async () => {
  const p = await project("cs4"), sub = await p.id("合成乙");
  await p.place("p:Project::Structure::合成乙", { [sub]: { x: 12, y: 24 } });
  await p.place("p:Project::Structure::合成乙二", { z: { x: 5, y: 5 } });
  await p.notes("p:Project::Structure::合成乙", [note("a")]);
  const r = await p.send("/elements", { id: sub, name: "合成改名" }, "PATCH");
  const l = await p.layout(), d = await p.diagrams();
  assert.deepEqual(l["p:Project::Structure::合成改名"], { [r.selected]: { x: 12, y: 24 } });
  assert.deepEqual(l["p:Project::Structure::合成乙二"], { z: { x: 5, y: 5 } });
  assert.equal(d.notes["p:Project::Structure::合成改名"].length, 1);
  assert.equal("p:Project::Structure::合成乙" in l || "p:Project::Structure::合成乙" in d.notes, false);
  await p.oldKept();
});

test("刪除後復原、重做：位置回到原處，標註與舊圖都在", async () => {
  const p = await project("cs5"), cmp = await p.id("合成丙"), risk = await p.id("合成風險"), K = "p:Project::Structure::合成乙";
  await p.place(K, { [cmp]: { x: 120, y: 240 }, [risk]: { x: 480, y: 12 }, "tool:calc": { x: 600, y: 600 } });
  await p.notes(K, [note("a")]);
  await p.send("/diagrams", { custom: { id: "custom:u", title: "合成", members: [risk] } }, "PATCH");
  // 畫布存位置時會留著已經刪掉的框，復原後直接用得到
  await p.send("/elements/delete", { id: risk });
  await p.place(K, { ...(await p.layout())[K], [cmp]: { x: 144, y: 240 } });
  let r = await p.send("/undo", {});
  assert.deepEqual(r.layout[K], { [cmp]: { x: 144, y: 240 }, [risk]: { x: 480, y: 12 }, "tool:calc": { x: 600, y: 600 } });
  // 位置已經不在了（例如有人按過自動排列）：用那一步存進版本紀錄的位置補回來
  await p.send("/elements", { category: "Risk", name: "合成另一個風險" }); // 改一次模型，位置跟著存進那一步
  await p.send("/elements/delete", { id: risk });
  await p.place(K, { [cmp]: { x: 132, y: 240 } });
  r = await p.send("/undo", {});
  assert.deepEqual(r.layout[K], { [cmp]: { x: 132, y: 240 }, [risk]: { x: 480, y: 12 }, "tool:calc": { x: 600, y: 600 } }, "救回來的框回到原位，之後移動過的不變");
  assert.equal(r.diagrams.notes[K].length, 1);
  assert.deepEqual(r.diagrams.custom.find((c: any) => c.id === "custom:u").members, [risk]);
  r = await p.send("/redo", {});
  assert.equal(r.analysis.elements.some((e: any) => e.id === risk), false);
  assert.deepEqual(r.layout[K][cmp], { x: 132, y: 240 });
  assert.equal(r.diagrams.notes[K].length, 1);
  await p.oldKept();
});

test("切換分支：分支上的位置、標註不影響 main，各自保留", async () => {
  const p = await project("cs6"), K = "p:Project::Structure::合成系統";
  await p.place(K, { a: { x: 12, y: 12 } });
  await p.notes(K, [note("a", "main")]);
  execFileSync("git", ["-C", dir("cs6"), "add", "-A"]);
  execFileSync("git", ["-C", dir("cs6"), "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "合成"]);
  execFileSync("git", ["-C", dir("cs6"), "branch", "feature/canvas"]);
  const B = `${I}/api/projects/cs6@feature~canvas`;
  assert.equal((await call(B)).status, 200);
  assert.equal((await call(`${B}/layout`, "PATCH", { diagram: K, nodes: { a: { x: 600, y: 600 } } })).status, 200);
  assert.equal((await call(`${B}/diagrams`, "PATCH", { notes: { diagram: K, list: [note("a", "分支")] } })).status, 200);
  assert.deepEqual([(await p.layout())[K], (await p.diagrams()).notes[K][0].text], [{ a: { x: 12, y: 12 } }, "main"]);
  assert.deepEqual([(await call(`${B}/layout`)).data[K], (await call(`${B}/diagrams`)).data.notes[K][0].text], [{ a: { x: 600, y: 600 } }, "分支"]);
  await p.oldKept();
});

test("PATCH /diagrams：超過上限或格式不對就拒絕並說明原因，什麼都不改", async () => {
  const p = await project("cs7"), raw = async () => fs.readFile(path.join(dir("cs7"), "diagrams.json"), "utf8"), was = await raw();
  const no = async (body: unknown, why: RegExp) => { const r = await call(`${p.B}/diagrams`, "PATCH", body); assert.equal(r.status, 400, JSON.stringify(body).slice(0, 120)); assert.match(r.data.error, why); assert.equal(await raw(), was); };
  const many = (n: number) => Array.from({ length: n }, (_, i) => note(`n${i}`));
  await no({}, /一次只能存/);
  await no({ notes: { diagram: "L1", list: [] }, custom: { id: "custom:x", title: "", members: [] } }, /一次只能存/);
  await no({ notes: { diagram: "p:" + "長".repeat(400), list: [note("a")] } }, /超過 400 個字/);
  await no({ notes: { list: [note("a")] } }, /沒有指定/);
  await no({ notes: { diagram: "L1", list: many(201) } }, /最多 200 則/);
  await no({ notes: { diagram: "L1", list: [note("a"), note("a")] } }, /代號重複/);
  await no({ notes: { diagram: "L1", list: [{ ...note("a"), type: "其他" }] } }, /格式不正確/);
  await no({ notes: { diagram: "L1", list: [note("a", "字".repeat(501))] } }, /最多 500 個字/);
  await no({ notes: { diagram: "L1", list: [{ ...note("a"), w: 5000 }] } }, /太大/);
  await no({ custom: { id: "x", title: "合成", members: [] } }, /代號不正確/);
  await no({ custom: { id: "custom:x", title: "字".repeat(61), members: [] } }, /最多 60 個字/);
  await no({ custom: { id: "custom:x", title: "合成", members: Array.from({ length: 501 }, (_, i) => `m${i}`) } }, /最多 500 個項目/);
  await no({ custom: { id: "custom:x", title: "合成", members: ["長".repeat(401)] } }, /太長/);
  assert.equal((await call(`${p.B}/layout`, "PATCH", { diagram: "p:" + "長".repeat(400), nodes: {} })).status, 400);
  await p.oldKept();
  for (let i = Object.keys(OLDNOTES).length; i < 200; i++) await p.notes(`k${i}`, [note("a")]);
  assert.match((await p.notes("再一張", [note("a")], 400)).error, /最多只能有 200 張圖/);
  await p.notes("k150", [note("a"), note("b")]); // 已經有的照樣可以改
  for (let i = 1; i < 50; i++) await p.send("/diagrams", { custom: { id: `custom:c${i}`, title: `圖 ${i}`, members: [] } }, "PATCH");
  assert.match((await p.send("/diagrams", { custom: { id: "custom:more", title: "合成", members: [] } }, "PATCH", 400)).error, /最多 50 張/);
  await p.oldKept();
});

test("檔案裡已經超過上限或不認得的內容：存別張圖、搬移、復原之後都還在；讀不懂就不寫", async () => {
  const p = await project("cs8"), f = path.join(dir("cs8"), "diagrams.json"), sub = await p.id("合成乙");
  const extra = { custom: [CUSTOM, ...Array.from({ length: 60 }, (_, i) => ({ id: `custom:x${i}`, title: `圖 ${i}`, members: [sub], 其他: i }))], notes: { ...OLDNOTES, ["長".repeat(450)]: [note("a")], ...Object.fromEntries(Array.from({ length: 210 }, (_, i) => [`k${i}`, [note("a")]])) }, 未來的欄位: 1 };
  await fs.writeFile(f, JSON.stringify(extra));
  await p.notes("k3", [note("b")]);
  const next = await file("cs8", "diagrams.json");
  assert.deepEqual(next, { ...extra, notes: { ...extra.notes, k3: [note("b")] } });
  const pkg = (await p.send("/packages", { name: "合成群" })).created;
  const moved = (await p.send("/elements/move", { ids: [sub], packageId: pkg })).moved[sub];
  const after_ = await file("cs8", "diagrams.json");
  assert.deepEqual(after_, { ...next, custom: next.custom.map((c: any) => ({ ...c, members: c.members.map((m: string) => (m === sub ? moved : m)) })) });
  await p.send("/undo", {});
  const undone = await file("cs8", "diagrams.json");
  assert.deepEqual([undone.custom.length, Object.keys(undone.notes).length, undone.未來的欄位, undone.custom[5].其他], [61, Object.keys(next.notes).length, 1, 4]);
  await fs.writeFile(f, "{ 壞掉的內容");
  assert.match((await p.notes("L1", [note("a")], 400)).error, /讀不懂/);
  assert.equal(await fs.readFile(f, "utf8"), "{ 壞掉的內容");
});

test("直接呼叫 API 的關係規則和原本一樣：分配自動用第一個零件、可以組成一圈；每次都能重新解析", async () => {
  const p = await project("cs9");
  await p.send("/relations", { kind: "compose", from: await p.id("合成丙"), to: await p.id("合成系統") });
  let v = (await call(p.B)).data;
  assert.equal(v.analysis.ok, true);
  await p.send("/elements", { category: "Function", name: "合成功能" });
  await p.send("/relations", { kind: "allocate", from: await p.id("合成功能"), to: await p.id("合成乙") });
  v = (await call(p.B)).data;
  const b = v.analysis.elements.find((e: any) => e.name === "b").id, fn = v.analysis.elements.find((e: any) => e.name === "合成功能").id;
  assert.ok(v.analysis.relations.some((r: any) => r.kind === "allocate" && r.from === fn && r.to === b));
});
