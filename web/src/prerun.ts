// 預跑結果怎麼顯示：分支清單和送審紀錄共用這一份，伺服器的過期判斷在 server/prerun-inputs.ts。
import { prerunVerdict, VERDICT_TEXT } from "./verdict.ts";
import type { Verdict } from "./verdict.ts";

/** current：輸入都沒變；expired：有輸入改過（reasons 是哪些）；unknown：無法確認（reasons 是原因） */
export interface PrerunCheck { state: "current" | "expired" | "unknown"; reasons: string[] }
type Pre = { verdicts: Record<Verdict, number> & { error?: string } } | null | undefined;
/** none：沒有預跑；error：預跑出錯；其他是目前有效的 constraint 判定 */
export type PrerunStatus = "none" | "expired" | "unknown" | "error" | Verdict;

/** 只有確定還有效時才回傳判定；沒有檢查結果一律當成無法確認 */
export function prerunStatus(pre: Pre, check: PrerunCheck | null | undefined): PrerunStatus {
  if (!pre) return "none";
  if (check?.state === "expired") return "expired";
  if (check?.state !== "current" || !pre.verdicts) return "unknown";
  return prerunVerdict(pre) ?? "error";
}
/** 分支清單：沒送審或已撤回時，只說模型可以解析 */
export const branchStatus = (r?: { status: string; prerun: Pre; prerunCheck?: PrerunCheck | null }): PrerunStatus =>
  (!r || r.status === "withdrawn" ? "none" : prerunStatus(r.prerun, r.prerunCheck));

export const PRERUN_TEXT: Record<PrerunStatus, string> = { ...VERDICT_TEXT, none: "可解析", expired: "已過期", unknown: "無法確認", error: "未跑" };
export function prerunHint(s: PrerunStatus, check: PrerunCheck | null | undefined): string {
  if (s === "none") return "模型可以解析；還沒有預跑結果";
  if (s === "error") return "送審時的預跑沒有跑成功";
  if (s === "expired") return `預跑之後改過：${check?.reasons.join("、") ?? ""}。要更新結果，請撤回後重新送審。`;
  if (s === "unknown") return `無法確認預跑結果是否還有效：${check?.reasons.join("、") || "沒有檢查結果"}。要更新結果，請撤回後重新送審。`;
  return "送審時預跑的 constraint 判定；之後沒有改到會影響結果的內容";
}
