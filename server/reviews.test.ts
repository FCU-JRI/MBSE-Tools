// 送審與預跑（VER-08、ANA-12、VER-04、AI-02）：送審、撤回、留言、核准者、合併紀錄。資料皆為合成。
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PORT = 18977, PUB = 18978;
const I = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let home: string;

async function call(url: string, method = "GET", body?: unknown) {
  const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let data: any = t;
  try { data = JSON.parse(t); } catch { /* 非 JSON */ }
  return { status: r.status, data };
}

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "jri-rev-"));
  process.env.JRI_HOME = home;
  server = spawn(process.execPath, ["server/index.ts"], { env: { ...process.env, PORT: String(PORT), PUBLIC_PORT: String(PUB), JRI_HOME: home }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${I}/api/me`)).ok) return; } catch { /* 尚未啟動 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("伺服器沒有啟動");
});
after(async () => {
  server?.kill();
  await new Promise((r) => setTimeout(r, 800));
  await fs.rm(home, { recursive: true, force: true }).catch(() => {});
});

test("送審：開分支 → 改 → 送審（預跑）→ 留言 → 撤回 → 再送審 → 核准合併留紀錄", async () => {
  await call(`${I}/api/projects`, "POST", { id: "rv", name: "送審測試", kind: "annual", template: "sample" });
  const M = `${I}/api/projects/rv`, B = `${I}/api/projects/rv@feat~a`;
  await call(`${M}/branches/update`, "POST", {}).catch(() => 0);
  // 開分支：建立分支後在分支上改
  const { execFileSync } = await import("node:child_process");
  execFileSync("git", ["branch", "feat/a"], { cwd: path.join(home, "projects", "rv") });
  assert.equal((await call(B)).status, 200);

  assert.equal((await call(`${M}/reviews/one?branch=feat/a`)).data.review.status, "withdrawn", "沒送審＝未送審");
  const e = await call(`${B}/elements`, "POST", { category: "SystemRequirement", name: "合成需求乙", doc: "合成。" });
  assert.equal(e.status, 200, JSON.stringify(e.data).slice(0, 200));

  assert.equal((await call(`${M}/reviews/submit`, "POST", { branch: "feat/a", note: "合成送審說明" })).status, 200);
  let one = (await call(`${M}/reviews/one?branch=feat/a`)).data;
  assert.equal(one.review.status, "submitted");
  assert.equal(one.review.submitted.note, "合成送審說明");
  const p = one.review.prerun;
  assert.ok(p && p.verdicts && p.conflicts && p.framework && p.budget && p.sim, "預跑五項都有");
  assert.equal(p.changes.added >= 1, true);
  // 預跑和首頁、FRR 同一份判定：沒有滿足者的需求（範本的一條和這次新增的）也算未判定
  assert.deepEqual([p.verdicts.ok, p.verdicts.total, p.verdicts.holds, p.verdicts.fails, p.verdicts.undecided], [true, 3, 1, 0, 2]);
  assert.equal(p.sim.ran, false, "測試環境沒有 RocketPy，標未跑");
  assert.match(p.sim.note, /未跑/);
  assert.ok((await call(`${M}/reviews`)).data.some((r: any) => r.branch === "feat/a" && r.status === "submitted"), "main 看得到送審中");
  const file = await fs.readFile(path.join(home, "branches", "rv", "feat~a", "reviews", "feat~a.json"), "utf8");
  assert.match(file, /合成送審說明/, "紀錄存在分支的儲存庫");
  assert.equal((await call(`${M}/reviews/submit`, "POST", { branch: "feat/a" })).status, 400, "重複送審被擋");

  assert.equal((await call(`${M}/reviews/comment`, "POST", { branch: "feat/a", kind: "return", text: "請補驗證" })).status, 200);
  one = (await call(`${M}/reviews/one?branch=feat/a`)).data;
  assert.equal(one.review.status, "returned");
  assert.equal(one.review.comments[0].kind, "return");
  assert.equal((await call(`${M}/reviews/comment`, "POST", { branch: "feat/a", kind: "comment", text: "" })).status, 400, "意見不能空");

  assert.equal((await call(`${M}/reviews/withdraw`, "POST", { branch: "feat/a" })).status, 200);
  assert.equal((await call(`${M}/reviews/one?branch=feat/a`)).data.review.status, "withdrawn");
  assert.equal((await call(`${M}/reviews/submit`, "POST", { branch: "feat/a", note: "第二次" })).status, 200);
  assert.equal((await call(`${M}/reviews/comment`, "POST", { branch: "feat/a", kind: "approve", text: "同意" })).status, 200);

  const m = await call(`${M}/branches/merge`, "POST", { name: "feat/a" });
  assert.equal(m.status, 200, JSON.stringify(m.data).slice(0, 200));
  const after = (await call(`${M}/reviews/one?branch=feat/a`)).data.review;
  assert.equal(after.status, "merged");
  assert.ok(after.merged.by && after.merged.basis, "合併紀錄寫入核准者");
  assert.equal(after.history.filter((h: any) => h.action === "submit").length, 2);
  assert.ok(after.comments.some((c: any) => c.kind === "approve"), "留言隨分支進 main");
  await fs.stat(path.join(home, "projects", "rv", "reviews", "feat~a.json"));
  const { execFileSync: ex } = await import("node:child_process");
  const last = ex("git", ["log", "-1", "--format=%s"], { cwd: path.join(home, "projects", "rv"), encoding: "utf8" });
  assert.match(last, /合併分支 feat\/a/, "合併提交訊息不變");
  const committed = JSON.parse(ex("git", ["show", "HEAD:reviews/feat~a.json"], { cwd: path.join(home, "projects", "rv"), encoding: "utf8" }));
  assert.equal(committed.status, "merged", "合併紀錄在同一個提交裡");
  assert.equal(ex("git", ["status", "--porcelain"], { cwd: path.join(home, "projects", "rv"), encoding: "utf8" }).trim(), "", "工作目錄乾淨");
});

test("核准者：設定負責人後，非負責人被擋、負責人與總工程師可以；沒設定沿用職級門檻", async () => {
  const { approverCheck, saveApprovers } = await import("./reviews.ts");
  const { execFileSync } = await import("node:child_process");
  const M = `${I}/api/projects/rv`, B = `${I}/api/projects/rv@feat~b`;
  execFileSync("git", ["branch", "feat/b"], { cwd: path.join(home, "projects", "rv") });
  await call(B);
  const sub = (await call(`${M}`)).data.analysis.elements.find((x: any) => x.category === "Subsystem");
  assert.ok(sub, "範本有次系統");
  // 新增一條需求，並用 #trace 連到這個次系統：它就屬於這個次系統
  const r = await call(`${B}/elements`, "POST", { category: "SubsystemRequirement", name: "合成次系統需求", doc: "合成。" });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 200));
  const rel = await call(`${B}/relations`, "POST", { kind: "trace", from: r.data.analysis.elements.find((x: any) => x.name === "合成次系統需求").id, to: sub.id });
  assert.equal(rel.status, 200, JSON.stringify(rel.data).slice(0, 200));
  const user = (rank: string, login: string) => ({ kind: "member", login, name: login, rank, subsystems: [], admin: false, project: null }) as any;

  // 沒設定：職級門檻
  assert.equal((await approverCheck("rv", "feat/b", user("O-V", "a@x"), "a")).ok, true);
  assert.equal((await approverCheck("rv", "feat/b", user("O-IV", "b@x"), "b")).ok, false);

  await saveApprovers("rv", { [sub.name]: ["lead@x"] }, "測試");
  const affected = await approverCheck("rv", "feat/b", user("O-V", "other@x"), "other");
  assert.deepEqual(affected.subsystems, [sub.name], "改動被歸到該次系統");
  assert.equal(affected.ok, false, "非負責人被擋");
  assert.match(affected.reason, new RegExp(sub.name));
  assert.equal((await approverCheck("rv", "feat/b", user("O-V", "lead@x"), "lead")).ok, true, "負責人可核准");
  assert.equal((await approverCheck("rv", "feat/b", user("D-VII", "chief@x"), "chief")).ok, true, "總工程師可核准");
  assert.equal((await approverCheck("rv", "feat/b", user("O-IV", "lead@x"), "lead")).ok, false, "負責人也要責任工程師以上");
  assert.equal((await approverCheck("rv", "feat/b", { ...user("O-V", "x@x"), rank: null }, "x")).ok, false, "唯讀身分不能核准");
  assert.deepEqual((await call(`${M}/reviews/approvers`)).data, { [sub.name]: ["lead@x"] });
});

test("預跑的 constraint 判定：PASS、FAIL、未判定、沒有需求，以及模型有錯誤時維持錯誤", async () => {
  const { prerun } = await import("./reviews.ts");
  const { overallVerdict } = await import("../web/src/verdict.ts");
  assert.equal((await call(`${I}/api/projects`, "POST", { id: "pv", name: "預跑測試", kind: "annual", template: "blank" })).status, 200);
  const dir = path.join(home, "projects", "pv", "model"), file = path.join(dir, (await fs.readdir(dir)).find((f) => f.endsWith(".sysml"))!);
  const run = async (body: string) => {
    await fs.writeFile(file, `package Project { private import ISQ::*; private import SI::*; private import JRI::*;
      part def '合成機' :> System { attribute m : MassValue = 1 [kg]; } part inst : '合成機'; ${body} }`);
    return (await prerun("pv", [], "測試")).verdicts;
  };
  const req = (n: number, limit: number) => `requirement <'Q-${n}'> '需求${n}' : SystemRequirement { subject s0 : '合成機'; require constraint { s0.m <= ${limit} [kg] } } satisfy '需求${n}' by inst;`;
  const none = "requirement <'Q-8'> '沒有條件' : SystemRequirement { subject s0 : '合成機'; } satisfy '沒有條件' by inst;";
  const alone = "requirement <'Q-9'> '沒有滿足者' : SystemRequirement { doc /* 合成 */ }";
  const pass = await run(req(1, 2)), open = await run(req(1, 2) + none + alone), fail = await run(req(1, 2) + req(2, 0.5) + none), empty = await run("");
  assert.deepEqual([pass, open, fail, empty].map((v) => [v.total, v.holds, v.fails, v.undecided, overallVerdict(v)]),
    [[1, 1, 0, 0, "holds"], [3, 1, 0, 2, "undecided"], [3, 1, 1, 1, "fails"], [0, 0, 0, 0, "undecided"]]);
  assert.deepEqual(fail.failing.map((x: any) => x.requirement), ["Q-2"]);
  const broken = await run("part x : 不存在的型別;");
  assert.equal(broken.ok, false); assert.match(broken.error!, /模型有錯誤/);
});

test("預跑結果過期：只看會影響預跑的輸入；無法確認時不顯示 PASS；重新送審後恢復", async () => {
  const { execFileSync } = await import("node:child_process");
  const { branchStatus, prerunStatus } = await import("../web/src/prerun.ts");
  const { checkPrerun, currentInputs, INPUT_ZH, sameInputs, sealInputs } = await import("./prerun-inputs.ts");
  assert.equal((await call(`${I}/api/projects`, "POST", { id: "px", name: "過期測試", kind: "small", gates: ["pdr", "frr"], template: "blank" })).status, 200);
  const M = `${I}/api/projects/px`, B = `${I}/api/projects/px@feat~a`, root = path.join(home, "projects", "px"), wt = path.join(home, "branches", "px", "feat~a");
  const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...a], { cwd }).toString().trim();
  const file = (await call(`${M}/files`)).data[0], name = file.name ?? file;
  const model = (extra = "") => `package Project { private import ISQ::*; private import SI::*; private import JRI::*;
  part def '合成機' :> System { attribute m : MassValue = 1 [kg]; } part inst : '合成機';
  requirement <'Q-1'> '合成需求' : SystemRequirement { subject s0 : '合成機'; require constraint { s0.m <= 2 [kg] } } satisfy '合成需求' by inst;
  ${extra}
}\n`;
  const put = async (base: string, content: string) => { const r = await call(`${base}/files/${name}`, "PUT", { content, message: "合成" }); assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 200)); };
  await put(M, model());
  g(root, "branch", "feat/a");
  assert.equal((await call(B)).status, 200);
  const X = "part def '分支新增' :> Component;";
  await put(B, model(X));
  // 兩個畫面拿到的判斷要一樣
  const state = async () => {
    const one = (await call(`${M}/reviews/one?branch=feat/a`)).data.review, list = (await call(`${M}/reviews`)).data.find((r: any) => r.branch === "feat/a");
    assert.deepEqual(one.prerunCheck, list?.prerunCheck ?? null, "分支清單和送審紀錄一致");
    return { status: prerunStatus(one.prerun, one.prerunCheck), list: branchStatus(list), reasons: one.prerunCheck?.reasons ?? [], review: one };
  };
  const post = async (url: string, body: object) => { const r = await call(url, "POST", body); assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300)); };
  const resubmit = async () => {
    if ((await state()).review.status !== "withdrawn") await post(`${M}/reviews/withdraw`, { branch: "feat/a" });
    await post(`${M}/reviews/submit`, { branch: "feat/a", note: "合成" });
    const s = await state();
    assert.deepEqual([s.status, s.list, s.reasons], ["holds", "holds", []], "剛送審（含重新送審）是有效的");
  };
  const expired = async (why: string[], label: string) => { const s = await state(); assert.deepEqual([s.status, s.list, s.reasons], ["expired", "expired", why], label); };

  assert.deepEqual([(await state()).status, branchStatus(undefined)], ["none", "none"], "還沒預跑：可解析");
  await resubmit();
  const sent = JSON.stringify((await state()).review.prerun);

  // 不算過期：留言、退回、會產生提交但不影響預跑的資料
  const head0 = g(wt, "rev-parse", "HEAD");
  await post(`${M}/reviews/comment`, { branch: "feat/a", kind: "comment", text: "合成意見" });
  await post(`${M}/reviews/comment`, { branch: "feat/a", kind: "approve", text: "" });
  await post(`${M}/reviews/comment`, { branch: "feat/a", kind: "return", text: "合成退回" });
  await post(`${B}/manual`, { key: "frr.range", done: true });
  assert.notEqual(g(wt, "rev-parse", "HEAD"), head0, "這些都產生了提交");
  assert.deepEqual([(await state()).status, (await state()).review.status], ["holds", "returned"]);

  // 改模型：網頁編輯，以及直接提交到分支（例如從 GitHub 同步進來）
  await put(B, model(`${X} part def '又新增' :> Component;`));
  await expired([INPUT_ZH.model], "網頁改模型");
  assert.equal(JSON.stringify((await state()).review.prerun), sent, "原始結果保留，沒有改寫");
  await put(B, model(X));
  assert.equal((await state()).status, "holds", "改回一樣的內容，結果仍然有效");
  await fs.writeFile(path.join(wt, "model", name), model(`${X} part def '外部新增' :> Component;`));
  g(wt, "commit", "-qam", "外部提交");
  await expired([INPUT_ZH.model], "外部提交改模型");
  await resubmit();

  // 改會影響預跑的設定
  const edit = async (f: string, change: (j: any) => void) => {
    const at = path.join(wt, f), j = JSON.parse(await fs.readFile(at, "utf8").catch(() => "{}"));
    change(j); await fs.writeFile(at, JSON.stringify(j)); g(wt, "add", "-A"); g(wt, "commit", "-qm", f);
  };
  await edit("project.json", (j) => { j.settings = { ...j.settings, budgetMargin: 0.2, tradeWeights: true }; });
  await edit("pm.json", (j) => { j.tasks = [{ id: "T1", title: "合成" }]; });
  await edit("sim.json", (j) => { j.result = { at: "2027-01-01" }; j.bindings = []; });
  assert.equal((await state()).status, "holds", "預算餘裕、權重、任務、模擬結果與寫回對應都不影響預跑");
  await edit("project.json", (j) => { j.settings.fmeaThreshold = 9; });
  await expired([INPUT_ZH.settings], "FMEA 門檻");
  await resubmit();
  await edit("project.json", (j) => { j.gates = ["frr"]; });
  await expired([INPUT_ZH.settings], "審查節點");
  await resubmit();
  await edit("pm.json", (j) => { j.docs = [{ id: "D1" }]; });
  await expired([INPUT_ZH.docs], "登記了來源文件");
  await resubmit();
  await edit("sim.json", (j) => { j.inputs = { rocket: { mass_kg: 15 } }; });
  await expired([INPUT_ZH.sim], "模擬輸入");
  await resubmit();
  // 共用元件庫是全部專案共用的，改了也算
  await fs.mkdir(path.join(home, "shared"), { recursive: true });
  const shared = path.join(home, "shared", "shared-px.sysml");
  await fs.writeFile(shared, "package SharedPx { private import JRI::*; part def PxPart :> Component; }\n");
  await expired([INPUT_ZH.shared], "共用元件庫");
  await fs.rm(shared);
  assert.equal((await state()).status, "holds");

  // main：預跑是和共同起點比較，main 自己往前走不影響；合併進分支才會改變輸入
  await put(M, model("part def '主線新增' :> Component;"));
  assert.equal((await state()).status, "holds", "只有 main 改變，預跑讀的內容都沒變");
  await put(M, model((await fs.readFile(path.join(wt, "model", name), "utf8")).split("\n").slice(-3)[0].trim()));
  const same = g(root, "rev-parse", "HEAD");
  g(wt, "merge", "-q", "-s", "ours", "-m", "合併 main 的更新", same);
  await expired([INPUT_ZH.base], "合併 main：分支模型一樣，但比較的起點變了");

  // 無法確認：舊紀錄缺資料、提交找不到、紀錄被合併拼湊、預跑途中有修改、找不到分支
  await put(B, model(`${X} part def '最後' :> Component;`));
  await resubmit();
  const pre = (await state()).review.prerun as any;
  const judged = async (p: any, branch = "feat/a") => { const c = await checkPrerun("px", branch, p); return { s: prerunStatus(p, c), why: c?.reasons.join() ?? "" }; };
  assert.equal((await judged(pre)).s, "holds");
  const { inputs, ...old } = pre;
  const bad: [string, any, RegExp, string?][] = [
    ["舊紀錄", old, /舊紀錄/], ["缺一項輸入", { ...pre, inputs: { ...inputs, parts: { ...inputs.parts, base: undefined } } }, /沒有記下/],
    ["拼湊的紀錄", { ...pre, verdicts: { ...pre.verdicts, total: 99, holds: 99 } }, /對不起來/],
    ["預跑途中有修改", { ...old, inputsNote: "預跑途中有修改，結果可能混了新舊內容" }, /途中有修改/], ["找不到分支", pre, /找不到這個分支/, "feat/none"],
  ];
  for (const [label, p, why, branch] of bad) { const r = await judged(p, branch); assert.equal(r.s, "unknown", label); assert.match(r.why, why, label); }
  const lost = { ...old, commit: "0123456789abcdef" }, r = await judged({ ...lost, inputs: sealInputs(lost, inputs.parts) });
  assert.equal(r.s, "unknown"); assert.match(r.why, /找不到預跑當時的提交/);
  const shuffled = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(pre).reverse())));
  assert.equal((await judged(shuffled)).s, "holds", "欄位順序不同不影響");
  assert.equal(prerunStatus(pre, undefined), "unknown", "沒有檢查結果也不能當成有效");
  assert.equal(sameInputs(await currentInputs("px@feat~a"), inputs.parts), true, "工作目錄和提交算出來一樣");

  // 舊紀錄從檔案讀得到、不會被改寫；畫面是無法確認
  const rf = path.join(wt, "reviews", "feat~a.json"), j = JSON.parse(await fs.readFile(rf, "utf8"));
  assert.equal("prerunCheck" in j, false, "檢查結果不寫進紀錄");
  delete j.prerun.inputs; await fs.writeFile(rf, JSON.stringify(j)); g(wt, "commit", "-qam", "改成舊紀錄");
  const s = await state();
  assert.deepEqual([s.status, s.list, s.review.prerun.verdicts.holds], ["unknown", "unknown", 1]);
  assert.equal("inputs" in JSON.parse(await fs.readFile(rf, "utf8")).prerun, false);
  await resubmit();
  // 撤回後，清單回到「可解析」
  await post(`${M}/reviews/withdraw`, { branch: "feat/a" });
  assert.equal((await state()).list, "none");
  // 合併後，當時的結果不再是目前的結果
  await resubmit();
  await post(`${M}/branches/merge`, { name: "feat/a" });
  await expired([INPUT_ZH.merged], "已合併");
  const merged = (await state()).review.prerun, real = await checkPrerun("px", "feat/a", merged);
  assert.equal(real?.state, "expired"); assert.ok(real!.reasons.includes(INPUT_ZH.merged), "直接重算的結果也是已過期");
});

test("執行模擬整理過的輸入和原本的算同一份；預跑狀態的文字", async () => {
  const { cleanInputs, DEFAULT_INPUTS, inputsForCompare } = await import("./sim.ts");
  const stored = { inputs: { rocket: { mass_kg: "15" } } }, full = JSON.parse(JSON.stringify(DEFAULT_INPUTS));
  full.rocket.mass_kg = "15";
  assert.deepEqual(inputsForCompare({ inputs: cleanInputs(full), result: { at: "x" } } as any), inputsForCompare(stored));
  assert.notDeepEqual(inputsForCompare({ inputs: { rocket: { mass_kg: 16 } } }), inputsForCompare(stored));
  assert.notDeepEqual(inputsForCompare({ ...stored, links: { "rocket.mass_kg": { element: "a", attribute: "m" } } }), inputsForCompare(stored));
  const { branchStatus, PRERUN_TEXT, prerunHint, prerunStatus } = await import("../web/src/prerun.ts");
  const pre = (holds: number, fails: number, undecided: number, error?: string) => ({ verdicts: { holds, fails, undecided, ...(error ? { error } : {}) } });
  const ok = { state: "current" as const, reasons: [] };
  const text = (p: any, c: any) => PRERUN_TEXT[prerunStatus(p, c)];
  assert.deepEqual([text(null, null), text(pre(0, 0, 0, "模型有錯誤"), ok), text(pre(1, 0, 0), ok), text(pre(1, 1, 0), ok), text(pre(1, 0, 1), ok)], ["可解析", "未跑", "PASS", "FAIL", "未判定"]);
  for (const p of [pre(1, 0, 0), pre(0, 1, 0), pre(0, 0, 0, "模型有錯誤")]) {
    assert.deepEqual([text(p, { state: "expired", reasons: ["模型"] }), text(p, { state: "unknown", reasons: [] }), text(p, null)], ["已過期", "無法確認", "無法確認"]);
  }
  assert.equal(PRERUN_TEXT[branchStatus({ status: "withdrawn", prerun: pre(1, 0, 0), prerunCheck: ok })], "可解析", "撤回後不顯示舊的 PASS");
  assert.match(prerunHint("expired", { state: "expired", reasons: ["模型"] }), /改過：模型/);
  assert.match(prerunHint("unknown", null), /無法確認/);
});
