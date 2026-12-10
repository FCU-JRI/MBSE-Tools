import type { Express } from "express";
import { CATEGORY } from "../metamodel.ts";
import * as store from "../projects.ts";
import { insertInside, insertInto, relationSnippet } from "../edits.ts";
import { ROOT_PACKAGE } from "../engine.ts";
import { applyConversion, lineDiff, planConversion } from "../mopconvert.ts";
import type { Override } from "../mopconvert.ts";
import { attrRef, isMoe, isMop } from "../../web/src/mop.ts";
import { wrap, author, pid, view, editable, rootFile, inFile } from "./common.ts";
import type { An } from "./common.ts";

/** MOP 的型別：量綱（ISQ）。沒有單位的用 Real */
export const MOP_TYPES: [string, string][] = [
  ["LengthValue", "長度"], ["MassValue", "質量"], ["SpeedValue", "速度"], ["AccelerationValue", "加速度"], ["DurationValue", "時間"], ["ForceValue", "力"],
  ["ImpulseValue", "衝量"], ["PressureValue", "壓力"], ["PowerValue", "功率"], ["EnergyValue", "能量"], ["ThermodynamicTemperatureValue", "溫度"],
  ["AngularMeasureValue", "角度"], ["AreaValue", "面積"], ["VolumeValue", "體積"], ["FrequencyValue", "頻率"], ["DensityValue", "密度"], ["MassFlowRateValue", "質量流率"],
  ["Real", "無單位（比例、次數）"], ["Integer", "整數"],
];
const TYPES = new Set(MOP_TYPES.map(([t]) => t));
const STRUCT = new Set(["System", "Subsystem", "Component"]);

/** 性能量度（MOP）：新增、標成 TPM、舊格式轉換（預覽、套用）。權限照一般編輯（唯讀連結不能用）。 */
export function mount(app: Express): void {
  const ready = async (id: string): Promise<An> => {
    const a = await store.analyzeProject(id);
    if (!a.ok) throw new store.UserError("模型目前有錯誤，請先到模型頁的「原始碼」修正。");
    return a;
  };

  // 新增 MOP：掛在所屬結構上，可同時往上連到 MOE 或上一層 MOP、標成 TPM。一次提交
  app.post("/api/projects/:id/mops", wrap(async (req, res) => {
    const id = pid(req);
    const a = await ready(id);
    const b = req.body ?? {};
    const owner = a.elements.find((e) => e.id === b.owner);
    if (!owner || owner.kind !== "PartDefinition" || !STRUCT.has(owner.category ?? "")) throw new store.UserError("性能量度要掛在系統、次系統或元件上。");
    editable(owner);
    const name = String(b.name ?? "").trim();
    if (!name) throw new store.UserError("請填名稱，例如 觸水下降率。");
    if (/['\n\r{};]/.test(name) || name.length > 60) throw new store.UserError("名稱不能有引號、大括號或分號，最長 60 字。");
    if (/應|須|必須|不得/.test(name) || /[<>≤≥]/.test(name)) throw new store.UserError("性能量度只寫量什麼（例如「觸水下降率」），不寫「應」也不寫門檻；門檻寫在需求裡。");
    if (a.elements.some((e) => e.owner === owner.id && e.name === name)) throw new store.UserError(`「${owner.name}」裡已經有「${name}」。`);
    const type = String(b.type ?? "Real");
    if (!TYPES.has(type)) throw new store.UserError("型別不在清單裡。");
    const up = b.up ? a.elements.find((e) => e.id === b.up) : undefined;
    if (b.up && (!up || !(isMoe(up) || isMop(up)))) throw new store.UserError("往上只能連到效能量度（MOE）或上一層的性能量度（MOP）。");
    const doc = String(b.doc ?? "").trim().replace(/\*\//g, "* /");
    const changes = new Map<string, string>();
    changes.set(owner.file, insertInside(await store.readFile(id, owner.file), owner, (ind) =>
      `${ind}#mop${b.tpm ? " #tpm" : ""} attribute ${attrRef(name)} : ${type}${doc ? ` {\n${ind}    doc /* ${doc} */\n${ind}}` : ";"}\n`));
    if (up) {
      const file = rootFile(a);
      const base = changes.get(file) ?? await store.readFile(id, file);
      changes.set(file, insertInto(base, inFile(a, file), ROOT_PACKAGE, null, (ind) => relationSnippet({ kind: "refine", from: `${owner.qualifiedName}::${name}`, to: up.qualifiedName }, ind)));
    }
    const r = await store.saveFiles(id, changes, author(req), `新增性能量度：${owner.name}．${name}`);
    if (!r.saved) return res.status(422).json({ saved: false, diagnostics: r.analysis.diagnostics });
    const made = r.analysis.elements.find((e) => e.qualifiedName === `${owner.qualifiedName}::${name}` && isMop(e));
    res.json({ saved: true, selected: made?.id, ...(await view(id)) });
  }));

  // 標成 TPM／取消：只改宣告前面的 #tpm；各節點的值留著
  app.post("/api/projects/:id/mops/tpm", wrap(async (req, res) => {
    const id = pid(req);
    const a = await ready(id);
    const el = a.elements.find((e) => e.id === req.body?.id);
    if (!el || !isMop(el)) throw new store.UserError("只有性能量度（MOP）可以標成 TPM。");
    editable(el);
    const on = req.body?.on === true;
    if (on === el.tags.includes("TPM")) return res.json({ saved: true, selected: el.id, ...(await view(id)) });
    const lines = (await store.readFile(id, el.file)).split("\n");
    const i = (el.loc?.line ?? 0) - 1, line = lines[i] ?? "";
    if (on) {
      const at = line.search(/#mop\b/);
      if (at < 0) throw new store.UserError("找不到 #mop 標記，請到模型頁的「原始碼」修改。");
      lines[i] = line.slice(0, at + 4) + " #tpm" + line.slice(at + 4);
    } else {
      if (!/#tpm\s+/.test(line)) throw new store.UserError("#tpm 不在宣告那一行，請到模型頁的「原始碼」修改。");
      lines[i] = line.replace(/#tpm\s+/, "");
    }
    const r = await store.saveFile(id, el.file, lines.join("\n"), author(req), `${on ? "標成" : "取消"} TPM：${el.name}`);
    if (!r.saved) return res.status(422).json({ saved: false, diagnostics: r.analysis.diagnostics });
    const after = r.analysis.elements.find((e) => e.qualifiedName === el.qualifiedName && e.kind === el.kind);
    res.json({ saved: true, selected: after?.id, ...(await view(id)) });
  }));

  const textsOf = async (id: string) => new Map(await Promise.all((await store.listFiles(id)).map(async (f) => [f, await store.readFile(id, f)] as [string, string])));
  const overridesOf = (v: unknown): Record<string, Override> => (v && typeof v === "object" ? v as Record<string, Override> : {});

  // 舊格式轉換：預覽（不寫入）。逐條新舊對照，並在記憶體裡試套用一次，確認轉換後模型能解析
  app.post("/api/projects/:id/mops/convert/preview", wrap(async (req, res) => {
    const id = pid(req);
    const a = await ready(id);
    const texts = await textsOf(id);
    const overrides = overridesOf(req.body?.overrides);
    const items = planConversion(a, texts, overrides);
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String) : items.filter((x) => x.status === "ready").map((x) => x.key);
    let trial: { ok: boolean; error?: string; done: string[]; skipped: { key: string; why: string }[]; diff: { file: string; lines: { op: string; text: string }[] }[] } = { ok: true, done: [], skipped: [], diff: [] };
    if (items.length && only.length) {
      try {
        const r = await applyConversion(texts, (t) => store.analyzeProject(id, t), overrides, only);
        trial = { ok: true, done: r.done, skipped: r.skipped, diff: [...r.texts].map(([file, after]) => ({ file, lines: lineDiff(texts.get(file) ?? "", after) })) };
      } catch (e) { trial = { ok: false, error: (e as Error).message, done: [], skipped: [], diff: [] }; }
    }
    res.json({ items, only, trial, types: MOP_TYPES, zh: CATEGORY.get("MOP")?.zh });
  }));

  // 舊格式轉換：套用。只轉人勾選的項目，一次提交，復原一步就整個回去
  app.post("/api/projects/:id/mops/convert", wrap(async (req, res) => {
    const id = pid(req);
    await ready(id);
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String) : [];
    if (!only.length) throw new store.UserError("請勾選要轉換的項目。");
    const texts = await textsOf(id);
    let r;
    try { r = await applyConversion(texts, (t) => store.analyzeProject(id, t), overridesOf(req.body?.overrides), only); }
    catch (e) { throw new store.UserError(`轉換失敗，沒有寫入：${(e as Error).message}`); }
    if (!r.done.length) throw new store.UserError(`沒有可以轉換的項目：${r.skipped.map((s) => s.why).join("；")}`);
    const saved = await store.saveFiles(id, r.texts, author(req), `性能量度舊格式轉換：${r.done.length} 項`);
    if (!saved.saved) return res.status(422).json({ saved: false, diagnostics: saved.analysis.diagnostics });
    res.json({ saved: true, done: r.done, skipped: r.skipped, ...(await view(id)) });
  }));
}

