// 刪除前的提醒：說的數量要和真的刪除前後的差一樣。用真的伺服器刪，刪完復原再測下一個。全部是合成資料。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { countKinds, interfaceTargets, removalNote, removedWith } from "../web/src/removal.ts";

const PORT = 18957, PUB = 18958;
const I = `http://127.0.0.1:${PORT}`, B = `${I}/api/projects/rm1`;
let home = "", server: ChildProcess, v: any;
async function call(url: string, method = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { method, headers: { "content-type": "application/json", origin: I }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}
const MODEL = `package Project {
    private import ScalarValues::*;
    private import ISQ::*;
    private import SI::*;
    private import JRI::*;
    package Structure {
        part def <'SYS-901'> '合成系統' :> System {
            part b1 : '合成乙';
            part b2 : '合成乙';
            part c : '合成丙';
            connect b1 to c;
        }
        part def <'SUB-901'> '合成乙' :> Subsystem {
            attribute x : Real;
            part d : '合成丁';
        }
        part def <'SUB-902'> '合成丙' :> Subsystem;
        part def <'CMP-901'> '合成丁' :> Component;
        part def <'CMP-902'> '合成散件' :> Component;
        part def <'CMP-903'> '合成被引用' :> Component;
    }
    part top : Structure::'合成系統';
    part spare : Structure::'合成丁';
    package Requirements {
        requirement <'R-900'> '合成上層需求' : MissionRequirement;
        requirement <'R-901'> '合成需求一' : SystemRequirement;
        requirement <'R-902'> '合成需求二' : SystemRequirement;
        requirement <'R-903'> '合成引用者' : SystemRequirement {
            subject s : Structure::'合成被引用';
        }
        #derivation connection { end #derive ::> '合成需求一'; end #derive ::> '合成需求二'; end #original ::> '合成上層需求'; }
    }
    package Behavior {
        action <'PH-900'> '合成任務' : MissionPhase {
            action <'PH-901'> '合成階段一' : MissionPhase;
            action <'PH-902'> '合成階段二' : MissionPhase;
        }
    }
    package Design {
        variation part def <'ALT-901'> '合成方案' :> DesignAlternative {
            variant part '候選甲';
            variant part '候選乙';
        }
    }
}
`;
const load = async () => { v = (await call(B)).data; assert.equal(v.analysis.ok, true, JSON.stringify(v.analysis.diagnostics?.slice(0, 2))); return v.analysis; };
const at = (q: string) => { const e = v.analysis.elements.find((x: any) => x.qualifiedName === `Project::${q}`); assert.ok(e, `找不到 ${q}`); return e; };
const note = (...q: string[]) => removalNote(q.map(at), v.analysis.elements, v.analysis.relations);

/** 照畫布的做法逐一刪除，回傳真的消失的元素；最後復原到一開始 */
async function really(ids: string[], url = "elements"): Promise<any[]> {
  const was = v.analysis.elements as any[]; let left = was, steps = 0;
  for (const id of ids) {
    if (!left.some((e) => e.id === id)) continue; // 已經跟著前一個一起刪掉
    const r = await call(`${B}/${url}/delete`, "POST", { id });
    assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300)); assert.equal(r.data.analysis.ok, true);
    left = r.data.analysis.elements; steps++;
  }
  const has = new Set(left.map((e) => e.id)), gone = was.filter((e) => !has.has(e.id));
  assert.equal(was.length - left.length, gone.length, "只有消失，沒有多出別的元素");
  for (let i = 0; i < steps; i++) assert.equal((await call(`${B}/undo`, "POST", {})).status, 200);
  assert.equal((await load()).elements.length, was.length);
  return gone;
}
/** 提醒算的元素、各種數量，都要和真的消失的一樣 */
async function same(q: string[]): Promise<void> {
  const els = v.analysis.elements as any[], targets = q.map(at), want = removedWith(targets, els, v.analysis.relations);
  const gone = await really(targets.map((e) => e.id));
  assert.deepEqual([...want].sort(), gone.map((e) => e.id).sort(), q.join("、"));
  assert.deepEqual(countKinds(want, els), countKinds(gone.map((e) => e.id), els));
}

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "jri-removal-"));
  await fs.writeFile(path.join(home, "config.json"), JSON.stringify({ sessionSecret: "synthetic-session-secret-for-tests", publicUrl: `http://127.0.0.1:${PUB}` }));
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home, JRI_GH: "/nonexistent-gh" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${I}/api/me`)).ok) break; } catch { /* 還沒起來 */ } await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await call(`${I}/api/projects`, "POST", { id: "rm1", name: "合成", kind: "annual", template: "blank" })).status, 200);
  const r = await call(`${B}/files/model.sysml`, "PUT", { content: MODEL, message: "合成" });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  await load();
});
after(async () => { server?.kill(); await new Promise((r) => setTimeout(r, 800)); await fs.rm(home, { recursive: true, force: true }).catch(() => {}); });

test("刪一個定義：0 個、1 個、多個零件、有實例，提醒的數量和真的刪掉的一樣", async () => {
  assert.equal(note("Structure::合成散件"), "預計會刪除定義。"); // 沒有零件：0 的不寫
  assert.equal(note("Structure::合成丙"), "預計會刪除定義，以及 1 個零件。");
  assert.match(note("Structure::合成乙")!, /^預計會刪除定義，以及 3 個零件/); // b1、b2，加上自己裡面的 d
  assert.equal(note("Structure::合成丁"), "預計會刪除定義，以及 1 個零件、1 個實例。");
  assert.match(note("Structure::合成系統")!, /^預計會刪除定義，以及 3 個零件、1 個實例/);
  assert.match(note("Design::合成方案")!, /2 個候選/);
  for (const q of ["合成散件", "合成丙", "合成乙", "合成丁", "合成系統"]) await same([`Structure::${q}`]);
  await same(["Design::合成方案"]);
});

test("框代表某一個零件：只拿掉那個零件，定義和另一個零件都還在", async () => {
  assert.equal(note("Structure::合成系統::b2"), "只會拿掉這個零件，定義會留著。");
  assert.equal(note("spare"), "只會拿掉這個實例，定義會留著。");
  assert.equal(note("Structure::合成系統::b1", "Structure::合成系統::b2"), "只會拿掉這 2 個零件，定義會留著。");
  assert.deepEqual((await really([at("Structure::合成系統::b2").id])).map((e) => e.name), ["b2"]);
  await same(["Structure::合成系統::b2"]); await same(["spare"]); await same(["Structure::合成系統::b1", "Structure::合成系統::b2"]);
});

test("多選：一起消失的只算一次；定義和它的零件一起選也不會重複", async () => {
  assert.match(note("Structure::合成系統", "Structure::合成乙")!, /^預計共刪除 2 個定義、4 個零件、1 個實例/); // b1、b2、c、d，不是 3＋3
  assert.equal(note("Structure::合成丙", "Structure::合成系統::c"), "預計共刪除 1 個定義、1 個零件（重複的只算一次）。");
  for (const q of [["合成系統", "合成乙"], ["合成乙", "合成系統"], ["合成乙", "合成丁"], ["合成丙", "合成系統::c"], ["合成系統", "合成乙", "合成丙", "合成丁"]]) await same(q.map((x) => `Structure::${x}`));
  await same(["Structure::合成丙", "Requirements::合成需求一", "Behavior::合成任務"]);
});

test("不是零件的元素：沒有連帶刪除就不提醒；裡面有東西才寫", async () => {
  assert.equal(note("Requirements::合成需求一"), null);
  assert.equal(note("Requirements::合成上層需求"), null, "只拿掉關係，不寫提醒");
  assert.equal(note("Requirements::合成需求一", "Requirements::合成需求二"), null);
  assert.equal(note("Behavior::合成任務"), "預計也會刪除 2 個其他項目。");
  assert.equal(removalNote([], v.analysis.elements, v.analysis.relations), null);
  for (const q of ["Requirements::合成需求一", "Requirements::合成上層需求", "Behavior::合成任務"]) await same([q]);
});

test("註解和空套件：只有自己，不提醒", async () => {
  const c = (await call(`${B}/comments`, "POST", { text: "合成註解", aboutId: at("Structure::合成散件").id })).data.created, p = (await call(`${B}/packages`, "POST", { name: "合成空套件" })).data.created;
  const els = (await load()).elements, get = (id: string) => els.find((e: any) => e.id === id);
  for (const id of [c, p]) { assert.equal(removalNote([get(id)], els, v.analysis.relations), null); assert.deepEqual([...removedWith([get(id)], els, v.analysis.relations)], [id]); assert.deepEqual((await really([id])).map((e) => e.id), [id]); }
  for (let i = 0; i < 2; i++) await call(`${B}/undo`, "POST", {});
  await load();
});

test("從右欄刪介面：兩端的連接埠也會刪，數量和實際一樣；從畫布刪介面是另一條路，也一樣", async () => {
  const sys = at("Structure::合成系統").id, [a, b] = [at("Structure::合成系統::b1").id, at("Structure::合成系統::c").id];
  const r = await call(`${B}/interfaces`, "POST", { system: sys, a, b, name: "合成介面", kind: "機械", params: [{ name: "hole", a: "40", b: "42", unit: "mm" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const els = (await load()).elements, f = els.find((e: any) => e.kind === "InterfaceUsage"), targets = interfaceTargets(f.shortName, f.file, els) as any[];
  assert.equal(targets.length, 3);
  const want = removedWith(targets, els, v.analysis.relations);
  assert.match(removalNote([f], els, v.analysis.relations, targets)!, /^預計也會刪除 2 個連接埠/);
  assert.deepEqual([...want].sort(), (await really([f.id], "interfaces")).map((e) => e.id).sort());
  await same(["Structure::合成系統::合成介面"]);
  // 介面還接著它的零件：刪完解析不了，伺服器照原本拒絕、什麼都不存；提醒仍然只寫「預計」
  assert.match(note("Structure::合成丙")!, /^預計/);
  const n = v.analysis.elements.length;
  assert.equal((await call(`${B}/elements/delete`, "POST", { id: at("Structure::合成丙").id })).status, 422);
  assert.equal((await load()).elements.length, n);
  await call(`${B}/undo`, "POST", {}); await load();
});

test("只提醒、不擋：被引用而不能刪時，提醒照樣是預計，伺服器照原本拒絕，什麼都沒刪", async () => {
  const el = at("Structure::合成被引用"), n = v.analysis.elements.length;
  assert.match(note("Structure::合成被引用")!, /^預計/);
  const r = await call(`${B}/elements/delete`, "POST", { id: el.id });
  assert.equal(r.status, 400); assert.match(r.data.error, /還有 1 處引用它（在 R-903 合成引用者 裡）/);
  assert.equal((await load()).elements.length, n);
});
