import { VERDICT_TEXT } from "./verdict.ts";
import type { Verdict } from "./verdict.ts";

/** 需求判定的標籤：PASS、FAIL、未判定（黑白）；沒有判定的類別顯示「—」 */
export function VerdictTag({ v }: { v: Verdict | "" }) {
  if (!v) return <span className="faint">—</span>;
  return <span className={v === "holds" ? "tag done" : v === "fails" ? "tag danger" : "tag"}>{VERDICT_TEXT[v]}</span>;
}
