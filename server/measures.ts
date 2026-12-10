// 性能量度（MOP）與 TPM 的表格列：審查報告與 Excel 匯出共用（畫面上的表格在 web/src/pages/tables/Records.tsx，規則同一份 web/src/mop.ts）。
import type { Analysis } from "./engine.ts";
import type { Element } from "./extract.ts";
import { isLegacyMop, isLegacyTpm, isMop, isTpm, mopGraph, tpmInfo } from "../web/src/mop.ts";

const OP: Record<string, string> = { le: "≤", ge: "≥" };

export function measureRows(a: Analysis, enabled: readonly string[]) {
  const byId = new Map(a.elements.map((e) => [e.id, e]));
  const label = (e: Element | undefined) => (e ? (e.shortName ? `${e.shortName} ${e.name}` : e.name) : "");
  const g = mopGraph(a.elements, a.relations);
  const owner = (e: Element) => byId.get(e.owner ?? "")?.name ?? "";
  const own = a.elements.filter((e) => !e.shared);

  /** 每個 MOP 一列：所屬、名稱、往上連到（MOE／上一層 MOP）、追到的 MOE、量它的需求、TPM、格式 */
  const mops = own.filter((e) => isMop(e) || (isLegacyMop(e) && e.kind === "RequirementUsage")).map((e) => {
    if (isMop(e)) return { el: e, cells: [owner(e), e.name, g.up(e).map((x) => label(x as Element)).join("；"), g.moesOf(e).map((x) => label(x as Element)).join("；"), g.reqsOf(e).map((x) => label(x as Element)).join("；"), isTpm(e) ? "是" : "", "新"] };
    const rel = a.relations.filter((r) => r.from === e.id || r.to === e.id).map((r) => `${r.from === e.id ? "→" : "←"}${r.kind} ${label(byId.get(r.from === e.id ? r.to : r.from))}`);
    return { el: e, cells: [e.shortName ?? "", e.name, rel.join("；"), "", "", "", "舊格式（寫成需求，請轉換）"] };
  });

  /** 每個 TPM 一列：門檻與餘裕取自細化這個 MOP 的需求；舊格式（#tpm 不是 MOP）退回 @TPM target */
  const tpms = own.filter((e) => isTpm(e) && e.kind === "AttributeUsage").map((e) => {
    const i = tpmInfo(e, g, enabled);
    const thr = i.thr == null ? "" : `${OP[i.dir]} ${i.thr}${i.unit ? ` ${i.unit}` : ""}${i.req ? `（${label(i.req as Element)}）` : i.source === "target" ? "（舊寫法 target）" : ""}`;
    return { el: e, info: i, thr, owner: owner(e), legacy: isLegacyTpm(e) };
  });
  return { mops, tpms, mopHead: ["所屬／編號", "名稱", "往上連到", "追到的 MOE", "量它的需求", "TPM", "格式"] };
}
