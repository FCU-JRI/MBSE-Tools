// 性能量度（MOP）舊格式轉換（Mars 2026-12-10）：先預覽，逐條新舊對照；待指定的由人選；勾選後才一次套用（一次提交，可以復原）。
// 伺服器：POST /mops/convert/preview（不寫入，會在記憶體裡試套用一次）、POST /mops/convert（套用）。規則在 server/mopconvert.ts。
import { useEffect, useState } from "react";
import { api } from "../../api.ts";
import type { View } from "../../api.ts";

interface Ref { id: string; label: string; qn: string }
interface Item {
  key: string; kind: "legacyMop" | "legacyTpm"; id: string;
  old: { label: string; doc: string; cond: string; relations: string[]; file: string };
  newName: string; owner: Ref | null; ownerWhy: string; ownerCandidates: Ref[]; reuse: boolean; type: string;
  up: Ref[]; upWhy: string; reqs: Ref[]; verifyMoves: { event: Ref; to: Ref[] }[]; keep: { kind: string; other: Ref; out: boolean }[]; drops: string[];
  values: { gate: string | null; value: string; text: string }[]; tpm: boolean; scores: { variant: Ref; from: string; to: string }[];
  notes: string[]; status: "ready" | "pending"; pending: string[];
  newReq: { shortName: string; name: string; category: string; expr: string; satisfiers: Ref[] } | null;
}
interface Preview {
  items: Item[]; only: string[];
  trial: { ok: boolean; error?: string; done: string[]; skipped: { key: string; why: string }[]; diff: { file: string; lines: { op: string; text: string }[] }[] };
}
interface Override { owner?: string; up?: string[]; name?: string; gates?: Record<string, string> }
const GATES: [string, string][] = [["proposal", "提案"], ["mdr", "MDR"], ["pdr", "PDR"], ["cdr", "CDR"], ["trr", "TRR"], ["frr", "FRR"]];
const TYPE_ZH: Record<string, string> = { LengthValue: "長度", MassValue: "質量", SpeedValue: "速度", AccelerationValue: "加速度", DurationValue: "時間", ForceValue: "力", ImpulseValue: "衝量", PressureValue: "壓力", PowerValue: "功率", EnergyValue: "能量", ThermodynamicTemperatureValue: "溫度", Real: "無單位" };

export function MopConvert({ view, readOnly, onChanged, onClose }: { view: View; readOnly?: boolean; onChanged: (v: View) => void; onClose: () => void }) {
  const pid = view.project.id;
  const [ov, setOv] = useState<Record<string, Override>>({});
  const [only, setOnly] = useState<string[] | null>(null);
  const [p, setP] = useState<Preview | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [showDiff, setShowDiff] = useState(false);
  const els = view.analysis.elements;
  const moes = els.filter((e) => e.category === "MOE" && e.kind === "RequirementUsage" && !e.shared);
  const mops = els.filter((e) => e.category === "MOP" && e.kind === "AttributeUsage" && !e.shared);

  useEffect(() => {
    if (readOnly) return;
    let live = true;
    setErr("");
    api<Preview>(`/projects/${pid}/mops/convert/preview`, "POST", { overrides: ov, ...(only ? { only } : {}) })
      .then((r) => { if (!live) return; setP(r); if (!only) setOnly(r.only); }, (e: Error) => live && setErr(e.message));
    return () => { live = false; };
  }, [pid, view.analysis, ov, only]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: string, patch: Override) => setOv({ ...ov, [key]: { ...ov[key], ...patch } });
  const chosen = new Set(only ?? []);
  const toggle = (key: string) => setOnly(chosen.has(key) ? [...chosen].filter((k) => k !== key) : [...chosen, key]);
  const apply = async () => {
    setBusy(true); setErr(""); setDone("");
    try {
      const r = await api<View & { done: string[]; skipped: { key: string; why: string }[] }>(`/projects/${pid}/mops/convert`, "POST", { overrides: ov, only: [...chosen] });
      onChanged(r);
      setDone(`已轉換 ${r.done.length} 項${r.skipped.length ? `，${r.skipped.length} 項沒轉（${r.skipped.map((s) => s.why).join("；")}）` : ""}。這是一次提交，按上方「復原」可以整個回到轉換前。`);
      setOnly(null);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  if (readOnly) return <p className="body">唯讀連結不能轉換。</p>;
  return (
    <section className="cat-list mop-convert" aria-label="性能量度舊格式轉換" data-convert>
      <div className="section-head">
        <h2 className="section-title">性能量度：舊格式轉換</h2><span className="label">{p ? `${p.items.length} 項` : "讀取中"}</span>
        <span className="grow" />
        <button className="tbtn" onClick={onClose}>回到清單</button>
      </div>
      <p className="caption">MOP 是可以量的特性，不是需求：名稱去掉「應」與門檻、掛到所屬結構；原本衍生自的需求改成「細化」這個 MOP，MOP 再往上追溯到 MOE。
        先看下面逐條的新舊對照，判斷不出來的「待指定」請選好，勾選要轉的項目後按「套用」。套用是一次提交，可以復原；不會自動轉換。</p>
      {err && <p className="msg" role="alert"><span className="tag danger">ERR</span><span>{err}</span></p>}
      {done && <p className="msg" role="status"><span className="tag done">完成</span><span>{done}</span></p>}
      {p && p.items.length === 0 && <p className="body">沒有舊格式的性能量度或 TPM，不需要轉換。</p>}
      {p && p.items.length > 0 && (
        <>
          <table className="cat-table mop-convert-table">
            <thead><tr><th>轉</th><th>舊（現在）</th><th>新（轉換後）</th><th>待指定</th></tr></thead>
            <tbody>{p.items.map((it) => {
              const o = ov[it.key] ?? {};
              return (
                <tr key={it.key} data-item={it.key} data-status={it.status}>
                  <td><input type="checkbox" aria-label={`轉換 ${it.old.label}`} checked={chosen.has(it.key)} disabled={!it.owner} onChange={() => toggle(it.key)} /></td>
                  <td>
                    <div><b>{it.old.label}</b> <span className="tag">{it.kind === "legacyMop" ? "MOP 寫成需求" : "#tpm 不是 MOP"}</span></div>
                    {it.old.doc && <div className="caption">說明：{it.old.doc}</div>}
                    {it.old.cond && <div className="caption">條件：{it.old.cond}</div>}
                    {it.old.relations.length > 0 && <div className="caption">關係：{it.old.relations.join("；")}</div>}
                  </td>
                  <td>
                    <div><b>{it.owner ? `${it.owner.label}．` : "（所屬待指定）．"}{it.newName}</b> <span className="tag">#mop{it.tpm ? " #tpm" : ""}</span>{it.type && <span className="caption"> {TYPE_ZH[it.type] ?? it.type}</span>}{it.reuse && <span className="caption">（沿用既有屬性）</span>}</div>
                    <div className="caption">往上追溯到：{it.up.length ? it.up.map((u) => u.label).join("、") : "—"}（{it.upWhy}）</div>
                    {it.newReq && <div className="caption" data-newreq><b>新增需求</b> {it.newReq.shortName} {it.newReq.name}：{it.newReq.expr}{it.newReq.satisfiers.length ? `（由 ${it.newReq.satisfiers.map((x) => x.label).join("、")} 滿足）` : ""}</div>}
                    {it.reqs.length > 0 && <div className="caption">量它的需求（改成需求細化 MOP）：{it.reqs.map((r) => r.label).join("、")}</div>}
                    {it.verifyMoves.map((v) => <div key={v.event.id} className="caption">驗證：{v.event.label} 改成驗證 {v.to.length ? v.to.map((r) => r.label).join("、") : "（沒有需求，這條驗證會拿掉）"}</div>)}
                    {it.keep.map((k, i) => <div key={i} className="caption">保留：{k.out ? "→" : "←"} {k.kind} {k.other.label}</div>)}
                    {it.scores.map((s, i) => <div key={i} className="caption">方案分數：{s.variant.label} 的 {s.from} 改名為 {s.to}</div>)}
                    {it.values.filter((v) => v.gate).map((v, i) => <div key={i} className="caption">TPM 值：{GATES.find(([g]) => g === v.gate)?.[1]} = {v.value}（來自「{v.text}」）</div>)}
                    {it.drops.length > 0 && <div className="caption">拿掉：{it.drops.join("；")}</div>}
                    {it.notes.map((n, i) => <div key={i} className="caption">註：{n}</div>)}
                  </td>
                  <td>
                    {it.kind === "legacyMop" && <label className="field"><span className="label">新名稱（量什麼）</span>
                      <input className="input" defaultValue={o.name ?? it.newName} aria-label={`${it.old.label} 的新名稱`} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== it.newName) set(it.key, { name: v }); }} /></label>}
                    {(!it.owner || o.owner) && it.kind === "legacyMop" && <label className="field"><span className="label">所屬結構（{it.ownerWhy}）</span>
                      <select className="input" value={o.owner ?? ""} onChange={(e) => set(it.key, { owner: e.target.value || undefined })}>
                        <option value="">（請選）</option>{it.ownerCandidates.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </select></label>}
                    {(!it.up.length || o.up) && <label className="field"><span className="label">往上連到</span>
                      <select className="input" value={o.up?.[0] ?? ""} onChange={(e) => set(it.key, { up: e.target.value ? [e.target.value] : undefined })}>
                        <option value="">（請選）</option>
                        <optgroup label="效能量度（MOE）">{moes.map((m) => <option key={m.id} value={m.id}>{m.shortName ? `${m.shortName} ` : ""}{m.name}</option>)}</optgroup>
                        {mops.length > 0 && <optgroup label="性能量度（MOP）">{mops.map((m) => <option key={m.id} value={m.id}>{els.find((x) => x.id === m.owner)?.name}．{m.name}</option>)}</optgroup>}
                      </select></label>}
                    {it.values.map((v, i) => (!v.gate || o.gates?.[String(i)]) && (
                      <label key={i} className="field"><span className="label">「{v.text}」是哪個節點的值</span>
                        <select className="input" value={o.gates?.[String(i)] ?? ""} onChange={(e) => set(it.key, { gates: { ...(o.gates ?? {}), [String(i)]: e.target.value } })}>
                          <option value="">（不寫入，留在說明）</option>{GATES.map(([g, zh]) => <option key={g} value={g}>{zh}</option>)}
                        </select></label>
                    ))}
                    {it.pending.length === 0 && <span className="tag done">不用指定</span>}
                    {it.pending.length > 0 && <div className="caption">待指定：{it.pending.join("；")}</div>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
          <div className="tbtn-row" style={{ paddingLeft: 0, marginTop: 12, alignItems: "center" }}>
            <button className="btn" disabled={busy || !chosen.size || !p.trial.ok} onClick={apply}>{busy ? "套用中" : `套用勾選的 ${chosen.size} 項`}</button>
            <button className="tbtn" onClick={() => setShowDiff(!showDiff)} aria-expanded={showDiff}>{showDiff ? "收起原始碼差異" : "看原始碼差異"}</button>
            <span className="caption">{p.trial.ok ? `試套用：${p.trial.done.length} 項可以轉，轉換後模型能解析。` : `試套用失敗：${p.trial.error}`}</span>
          </div>
          {showDiff && p.trial.diff.map((d) => (
            <pre key={d.file} className="mop-diff" aria-label={`${d.file} 的差異`}>{`── ${d.file}\n`}{d.lines.map((l, i) => <span key={i} className={l.op === "+" ? "add" : l.op === "-" ? "del" : ""}>{`${l.op} ${l.text}\n`}</span>)}</pre>
          ))}
        </>
      )}
    </section>
  );
}
