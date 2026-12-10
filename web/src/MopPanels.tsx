// 右欄的性能量度（MOP）、需求所量的 MOP、新增 MOP（Mars 2026-12-10：MOE、MOP、需求、TPM 各自不同）。規則在 web/src/mop.ts，和伺服器共用。
import { useMemo, useState } from "react";
import { api } from "./api.ts";
import type { Element, View } from "./api.ts";
import { label } from "./model.ts";
import { isLegacyMop, isLegacyTpm, isMoe, isMop, isReq, mopGraph, termFor, tpmInfo } from "./mop.ts";
import { verdictLookup } from "./verdict.ts";
import { VerdictTag } from "./VerdictTag.tsx";

type Call = (fn: () => Promise<View & { selected?: string }>, done?: string) => Promise<boolean>;
type Sel = (s: { type: "element"; id: string } | { type: "new"; category: string; parentId: string | null }) => void;
const linkStyle = { textTransform: "none" as const, letterSpacing: 0, fontSize: 13, justifyContent: "flex-start" as const };
const STRUCT = new Set(["System", "Subsystem", "Component"]);
const OP: Record<string, string> = { le: "≤", ge: "≥" };
const GATE_ZH: Record<string, string> = { proposal: "提案", mdr: "MDR", pdr: "PDR", cdr: "CDR", trr: "TRR", frr: "FRR" };

/** MOP 的顯示名稱：所屬結構．名稱 */
export const mopLabel = (els: readonly Element[], m: Element) => `${els.find((e) => e.id === m.owner)?.name ?? ""}．${m.name}`;

/** 量綱清單（和伺服器 server/routes/mops.ts 的 MOP_TYPES 相同） */
export const MOP_TYPES: [string, string][] = [
  ["LengthValue", "長度"], ["MassValue", "質量"], ["SpeedValue", "速度"], ["AccelerationValue", "加速度"], ["DurationValue", "時間"], ["ForceValue", "力"],
  ["ImpulseValue", "衝量"], ["PressureValue", "壓力"], ["PowerValue", "功率"], ["EnergyValue", "能量"], ["ThermodynamicTemperatureValue", "溫度"],
  ["AngularMeasureValue", "角度"], ["AreaValue", "面積"], ["VolumeValue", "體積"], ["FrequencyValue", "頻率"], ["DensityValue", "密度"], ["MassFlowRateValue", "質量流率"],
  ["Real", "無單位（比例、次數）"], ["Integer", "整數"],
];

function Rel({ el, other, kind, view, busy, call, setSel, extra }: { el: Element; other: Element; kind: "out" | "in"; view: View; busy: boolean; call: Call; setSel: Sel; extra?: React.ReactNode }) {
  const pid = view.project.id;
  const r = kind === "out" ? { from: el.id, to: other.id } : { from: other.id, to: el.id };
  const rel = view.analysis.relations.find((x) => x.from === r.from && x.to === r.to && (x.kind === "refine" || x.kind === "trace"));
  const els = view.analysis.elements;
  return (
    <div className="rel">
      <button type="button" className="tbtn rn" style={linkStyle} onClick={() => setSel({ type: "element", id: other.id })}>{isMop(other) ? mopLabel(els, other) : label(other)}</button>
      {extra}
      {rel && <button type="button" className="tbtn" disabled={busy} onClick={() => call(() => api(`/projects/${pid}/relations/delete`, "POST", { kind: rel.kind, ...r }), "已移除。")}>移除</button>}
    </div>
  );
}

/** 選到 MOP：往上追到的 MOE、量它的需求、是否為 TPM、各節點的值與餘裕。舊格式只顯示說明與轉換入口。 */
export function MopPanel({ view, el, busy, call, setSel, trend }: { view: View; el: Element; busy: boolean; call: Call; setSel: Sel; trend: React.ReactNode }) {
  const pid = view.project.id;
  const els = view.analysis.elements;
  const g = useMemo(() => mopGraph(els, view.analysis.relations), [view]); // eslint-disable-line react-hooks/exhaustive-deps
  const [up, setUp] = useState("");
  if (isLegacyMop(el) || isLegacyTpm(el)) {
    return (
      <div className="field" data-mop="legacy">
        <span className="label">性能量度（舊格式）</span>
        <p className="msg"><span className="tag warn">舊格式</span><span>{isLegacyMop(el) ? "這個性能量度寫成需求（有「應」或門檻）。新寫法是所屬結構上的 #mop 屬性，門檻寫在需求裡、需求再細化它。" : "這個 TPM 標在不是 MOP 的屬性上。新寫法是先標成 MOP（#mop），再標 TPM。"}</span></p>
        <span className="caption">到模型頁左欄「性能量度」按「舊格式轉換」：先預覽逐條的新舊對照，確認後才一次套用，可以復原。</span>
      </div>
    );
  }
  if (!isMop(el)) return null;
  const ups = g.up(el), moes = g.moesOf(el), reqs = g.reqsOf(el), below = g.below(el);
  const verdict = verdictLookup(view.analysis.satisfaction);
  // 往上可以連到 MOE，或其他 MOP（不能連到自己或往下追得到自己的）
  const blocked = new Set([el.id]);
  for (let grew = true; grew;) { grew = false; for (const m of els.filter(isMop)) if (!blocked.has(m.id) && g.up(m).some((u) => blocked.has(u.id))) { blocked.add(m.id); grew = true; } }
  const choices = els.filter((e) => !e.shared && (isMoe(e) || (isMop(e) && !blocked.has(e.id))) && !ups.some((u) => u.id === e.id));
  const info = tpmInfo(el, g, view.project.gates);
  const tpm = el.tags.includes("TPM");
  return (
    <div data-mop={el.id}>
      <div className="field">
        <span className="label">往上追到</span>
        {ups.map((u) => <Rel key={u.id} el={el} other={u as Element} kind="out" view={view} busy={busy} call={call} setSel={setSel} />)}
        {!ups.length && <p className="msg"><span className="tag danger">缺</span><span>還沒有往上連到效能量度（MOE）或上一層的 MOP。</span></p>}
        {ups.length > 0 && !moes.length && <p className="msg"><span className="tag warn">提醒</span><span>往上的 MOP 還沒有追到 MOE。</span></p>}
        {moes.length > 0 && <span className="caption">追到的 MOE：{moes.map((m) => label(m as Element)).join("、")}</span>}
        <div className="row" style={{ gap: 6, marginTop: 4 }}>
          <select className="input" style={{ flex: 1 }} value={up} onChange={(e) => setUp(e.target.value)} aria-label="往上連到">
            <option value="">（選 MOE 或上一層 MOP）</option>
            <optgroup label="效能量度（MOE）">{choices.filter((e) => isMoe(e)).map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}</optgroup>
            <optgroup label="上一層的性能量度（MOP）">{choices.filter((e) => isMop(e)).map((e) => <option key={e.id} value={e.id}>{mopLabel(els, e)}</option>)}</optgroup>
          </select>
          <button type="button" className="tbtn" disabled={busy || !up} onClick={async () => { if (await call(() => api(`/projects/${pid}/relations`, "POST", { kind: "trace", from: el.id, to: up }), "已連上。")) setUp(""); }}>連上</button>
        </div>
        <span className="caption">用「追溯」連（Mars 2026-12-10）：這個 MOP 支撐哪個 MOE，或哪個上一層的 MOP。</span>
      </div>
      {below.length > 0 && <div className="field"><span className="label">下一層的 MOP</span>{below.map((b) => <Rel key={b.id} el={el} other={b as Element} kind="in" view={view} busy={busy} call={call} setSel={setSel} />)}</div>}
      <div className="field">
        <span className="label">量它的需求（{reqs.length}）</span>
        {reqs.map((r) => {
          const t = termFor(r.cond, el.name);
          return <Rel key={r.id} el={el} other={r as Element} kind="in" view={view} busy={busy} call={call} setSel={setSel}
            extra={<span className="caption" style={{ whiteSpace: "nowrap" }}>{t ? `${t.op === ">=" || t.op === ">" ? "≥" : t.op === "==" ? "＝" : "≤"} ${t.value}${t.unit ? ` ${t.unit}` : ""}` : "條件沒用到它"} <VerdictTag v={verdict(r as Element)} /></span>} />;
        })}
        {!reqs.length && <span className="caption">還沒有需求寫它的門檻。到需求的右欄「所量的性能量度」選它。</span>}
      </div>
      <div className="field">
        <span className="label">TPM</span>
        <label className="row" style={{ gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={tpm} disabled={busy} onChange={(e) => call(() => api(`/projects/${pid}/mops/tpm`, "POST", { id: el.id, on: e.target.checked }), e.target.checked ? "已標成 TPM。" : "已取消 TPM。")} />
          <span className="body">標成 TPM（每個審查節點記錄目前值）</span>
        </label>
        {tpm && <span className="caption" data-tpm-summary>{[
          info.thr == null ? "門檻：還沒有需求寫門檻，算不出餘裕" : `門檻 ${OP[info.dir]} ${info.thr}${info.unit ? ` ${info.unit}` : ""}（${info.req ? label(info.req as Element) : "舊寫法 target"}）`,
          info.last != null ? `最新值 ${info.last}（${GATE_ZH[info.lastGate ?? ""] ?? ""}）` : "還沒有各節點的值",
          info.margin != null ? `餘裕 ${+info.margin.toFixed(3)}${info.margin < 0 ? "（超出門檻）" : ""}` : "",
        ].filter(Boolean).join("；")}。</span>}
      </div>
      {tpm && trend}
    </div>
  );
}

/** 需求所量的 MOP：用「細化」指過去；數值條件直接引用那個屬性，才算得出 PASS／FAIL 與 TPM 餘裕。 */
export function MeasuresField({ view, el, busy, call, setSel }: { view: View; el: Element; busy: boolean; call: Call; setSel: Sel }) {
  const pid = view.project.id;
  const els = view.analysis.elements;
  const g = useMemo(() => mopGraph(els, view.analysis.relations), [view]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pick, setPick] = useState("");
  if (!isReq(el)) return null;
  const mine = g.measured(el);
  const choices = els.filter((e) => isMop(e) && !e.shared && !mine.some((m) => m.id === e.id));
  const byOwner = new Map<string, Element[]>();
  for (const m of choices) byOwner.set(m.owner ?? "", [...(byOwner.get(m.owner ?? "") ?? []), m]);
  return (
    <div className="field" data-measures={el.id}>
      <span className="label">所量的性能量度（MOP）</span>
      {mine.map((m) => <Rel key={m.id} el={el} other={m as Element} kind="out" view={view} busy={busy} call={call} setSel={setSel}
        extra={!el.constrained || termFor(el.cond, m.name) ? null : <span className="tag warn" title="數值條件沒有直接用到這個屬性">條件沒用到</span>} />)}
      {!mine.length && <span className="caption">{el.constrained ? "有數值條件，但還沒指到它所量的 MOP（框架檢查會擋）。" : "需求寫的是某個 MOP 的門檻：選它量的是哪個 MOP。"}</span>}
      <div className="row" style={{ gap: 6, marginTop: 4 }}>
        <select className="input" style={{ flex: 1 }} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="所量的性能量度">
          <option value="">（選性能量度）</option>
          {[...byOwner].map(([o, list]) => <optgroup key={o} label={els.find((e) => e.id === o)?.name ?? "—"}>{list.map((m) => <option key={m.id} value={m.id}>{m.name}{m.tags.includes("TPM") ? "（TPM）" : ""}</option>)}</optgroup>)}
        </select>
        <button type="button" className="tbtn" disabled={busy || !pick} onClick={async () => { if (await call(() => api(`/projects/${pid}/relations`, "POST", { kind: "refine", from: el.id, to: pick }), "已指到這個 MOP。")) setPick(""); }}>指到它</button>
      </div>
      {!choices.length && !mine.length && <span className="caption">還沒有任何 MOP：到系統、次系統或元件的右欄「性能量度」新增。</span>}
      {mine.length > 0 && <span className="caption">數值條件請直接用這個屬性，例如 {mine[0].name} ≤ 門檻；下面「數值條件」的屬性欄可以直接選。</span>}
    </div>
  );
}

/** 結構（系統、次系統、元件）上的 MOP 清單與新增；也用在左欄「性能量度」與工具列的新增（owner 由使用者選）。 */
export function MopNew({ view, owner, busy, call, setSel, fixedOwner }: { view: View; owner: string | null; busy: boolean; call: Call; setSel: Sel; fixedOwner?: boolean }) {
  const els = view.analysis.elements;
  const owners = els.filter((e) => e.kind === "PartDefinition" && STRUCT.has(e.category ?? "") && !e.shared);
  const [f, setF] = useState({ owner: owner && owners.some((o) => o.id === owner) ? owner : "", name: "", type: "Real", up: "", tpm: false, doc: "" });
  const g = useMemo(() => mopGraph(els, view.analysis.relations), [view]); // eslint-disable-line react-hooks/exhaustive-deps
  const ups = els.filter((e) => !e.shared && (isMoe(e) || isMop(e)));
  const listed = fixedOwner && owner ? els.filter((e) => e.owner === owner && isMop(e)) : [];
  const bad = /應|須|必須|不得|[<>≤≥]/.test(f.name);
  const submit = async () => {
    const ok = await call(() => api(`/projects/${view.project.id}/mops`, "POST", f), `已新增性能量度「${f.name.trim()}」。`);
    if (ok) setF({ ...f, name: "", doc: "", up: "", tpm: false });
  };
  return (
    <div className="field" data-mop-new>
      <span className="label">性能量度（MOP）{fixedOwner ? `（${listed.length}）` : ""}</span>
      {listed.map((m) => (
        <button key={m.id} type="button" className="tbtn" style={linkStyle} onClick={() => setSel({ type: "element", id: m.id })}>
          {m.name}{m.tags.includes("TPM") ? "　TPM" : ""}{g.moesOf(m).length ? "" : "　（還沒追到 MOE）"}
        </button>
      ))}
      {!fixedOwner && (
        <select className="input" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="所屬結構">
          <option value="">（所屬結構：系統、次系統或元件）</option>
          {owners.map((o) => <option key={o.id} value={o.id}>{label(o)}</option>)}
        </select>
      )}
      <div className="row" style={{ gap: 6, marginTop: 4 }}>
        <input className="input" style={{ flex: 2 }} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="量什麼，例如 觸水下降率" aria-label="性能量度名稱" />
        <select className="input" style={{ flex: 1.4 }} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="量綱">{MOP_TYPES.map(([t, zh]) => <option key={t} value={t}>{zh}</option>)}</select>
      </div>
      {bad && <span className="caption" role="alert">只寫量什麼，不寫「應」也不寫門檻；門檻寫在需求裡。</span>}
      <select className="input" value={f.up} onChange={(e) => setF({ ...f, up: e.target.value })} aria-label="往上連到" style={{ marginTop: 4 }}>
        <option value="">（往上連到：MOE 或上一層 MOP，可以之後再連）</option>
        <optgroup label="效能量度（MOE）">{ups.filter((e) => isMoe(e)).map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}</optgroup>
        <optgroup label="上一層的性能量度（MOP）">{ups.filter((e) => isMop(e)).map((e) => <option key={e.id} value={e.id}>{mopLabel(els, e)}</option>)}</optgroup>
      </select>
      <label className="row" style={{ gap: 8, alignItems: "center", marginTop: 4 }}>
        <input type="checkbox" checked={f.tpm} onChange={(e) => setF({ ...f, tpm: e.target.checked })} /><span className="body">標成 TPM</span>
      </label>
      <div className="tbtn-row" style={{ paddingLeft: 0 }}>
        <button type="button" className={fixedOwner ? "tbtn" : "btn"} disabled={busy || !f.owner || !f.name.trim() || bad} onClick={submit}>新增性能量度</button>
      </div>
      <span className="caption">MOP 是設計產出、可以量的特性（例如觸水下降率），掛在所屬結構上；每個 MOP 都要往上追到 MOE。</span>
    </div>
  );
}
