// TAB-20／TAB-21：表格頁的新增。新增元素時一併連上關係，元素與關係同一次寫入、同一個提交；連不上就整筆不存。
// 執行：npm test
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PORT = 19037, PUB = 19038;
const I = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let home: string;

async function call(url: string, method = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* 非 JSON 回應保留原文 */ }
  return { status: r.status, data };
}

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "jri-tabadd-"));
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${I}/api/me`)).ok) break; } catch { /* 尚未啟動 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const r = await call(`${I}/api/projects`, "POST", { id: "ta", name: "表格新增", kind: "annual" });
  assert.equal(r.status, 200);
});

after(async () => {
  server?.kill();
  await new Promise((r) => setTimeout(r, 800));
  await fs.rm(home, { recursive: true, force: true }).catch(() => {});
});

let v: any;
const load = async () => { v = (await call(`${I}/api/projects/ta`)).data; return v; };
const el = (name: string) => v.analysis.elements.find((e: any) => e.name === name);
const has = (kind: string, from: string, to: string) => v.analysis.relations.some((r: any) => r.kind === kind && r.from === el(from)?.id && r.to === el(to)?.id);
const commits = async () => (await call(`${I}/api/projects/ta/history`)).data.length;

test("新增元素並連上關係：一個提交，回傳新元素的 id", async () => {
  await load();
  const n0 = await commits();
  const req = el("遠地點高度");
  // 滿足者：新元件（起點）滿足需求
  const r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Component", name: "高度計", relations: [{ kind: "satisfy", other: req.id, dir: "out" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  v = r.data;
  assert.equal(v.analysis.ok, true);
  assert.ok(has("satisfy", "高度計", "遠地點高度"), "新元件滿足需求");
  assert.equal(v.selected, el("高度計").id, "回傳新元素的 id，表格好選取它");
  assert.equal(await commits(), n0 + 1, "元素和關係只有一個提交");
  const log = (await call(`${I}/api/projects/ta/history`)).data[0].message;
  assert.match(log, /新增元件：高度計（高度計 滿足 遠地點高度）/);
});

test("新元素當終點：既有需求衍生自新的上層需求", async () => {
  const sub = el("總衝量");
  const r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "SystemRequirement", name: "最大推重比", doc: "推重比應不低於 5。", relations: [{ kind: "derive", other: sub.id, dir: "in" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  v = r.data;
  assert.ok(has("derive", "總衝量", "最大推重比"), "總衝量 衍生自 最大推重比");
  assert.ok(has("derive", "總衝量", "遠地點高度"), "原本的衍生還在");
});

test("一次連好幾條", async () => {
  const a = el("遠地點高度"), b = el("最大推重比");
  const r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Subsystem", name: "結構次系統", relations: [{ kind: "satisfy", other: a.id, dir: "out" }, { kind: "satisfy", other: b.id, dir: "out" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  v = r.data;
  assert.ok(has("satisfy", "結構次系統", "遠地點高度") && has("satisfy", "結構次系統", "最大推重比"));
});

test("驗證事件照舊用 verifies 一次寫好", async () => {
  const r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "VerificationEvent", name: "推重比分析", verifies: el("最大推重比").qualifiedName, method: "analyze" });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  v = r.data;
  assert.ok(has("verify", "推重比分析", "最大推重比"));
});

test("連不上的關係整筆不存：不留下沒連上的元素，也沒有提交", async () => {
  await load();
  const n0 = await commits(), count = v.analysis.elements.length;
  // 衍生只能連需求；元件不是需求
  let r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Component", name: "不該存在的元件", relations: [{ kind: "derive", other: el("遠地點高度").id, dir: "out" }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /衍生只能連接需求/);
  // 找不到另一端
  r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Component", name: "不該存在的元件", relations: [{ kind: "satisfy", other: "沒有這個", dir: "out" }] });
  assert.equal(r.status, 400);
  // 不支援的關係與格式
  for (const relations of [[{ kind: "verify", other: el("遠地點高度").id, dir: "out" }], [{ kind: "connect", other: el("遠地點高度").id, dir: "out" }], [{ kind: "satisfy", other: el("遠地點高度").id }], "satisfy"]) {
    r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Component", name: "不該存在的元件", relations });
    assert.equal(r.status, 400, JSON.stringify(relations));
  }
  await load();
  assert.equal(el("不該存在的元件"), undefined);
  assert.equal(v.analysis.elements.length, count);
  assert.equal(await commits(), n0);
});

test("沒帶關係時行為不變", async () => {
  const r = await call(`${I}/api/projects/ta/elements`, "POST", { category: "Risk", name: "尾翼顫振", attrs: { severity: "3", likelihood: "2" } });
  assert.equal(r.status, 200);
  v = r.data;
  assert.equal(el("尾翼顫振").shortName, "RISK-002");
  assert.equal(r.data.selected, undefined);
});
