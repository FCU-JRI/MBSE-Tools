// 需求判定的唯一規則（Mars 2026-11-30），前後端共用：
// pass／fail 只由 require constraint 決定。解析器對沒有 constraint 的需求也會回報 holds，那不是判定結果，一律算未判定。
// 沒有依賴任何套件，伺服器也直接讀這個檔。

export type Verdict = "holds" | "fails" | "undecided";
export interface SatRow { requirement: string; subject: string; status: string; noConstraint?: true }
const RANK: Verdict[] = ["holds", "undecided", "fails"];
/** 四種需求類別；評分準則等其他類別沒有判定就不算 */
export const isReqCategory = (category: string | null): boolean => /^(Mission|System|Subsystem|Component)Requirement$/.test(category ?? "");

/** 一筆滿足關係的判定：沒有 constraint 就是未判定 */
export const verdictOf = (s: Pick<SatRow, "status" | "noConstraint">): Verdict =>
  s.noConstraint ? "undecided" : s.status === "holds" || s.status === "fails" ? s.status : "undecided";

/** 一條需求的滿足關係裡最差的那一筆（有一個不成立就是不成立，有一個未判定就是未判定）；沒有滿足關係時是 undefined */
export function worstRow<T extends SatRow>(list: readonly T[], match: (s: T) => boolean): T | undefined {
  let out: T | undefined;
  for (const s of list) if (match(s) && (!out || RANK.indexOf(verdictOf(s)) > RANK.indexOf(verdictOf(out)))) out = s;
  return out;
}

/** 每條需求（完整名稱）的判定 */
export function verdictByRequirement(list: readonly SatRow[]): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const s of list) {
    const v = verdictOf(s), had = out.get(s.requirement);
    if (had === undefined || RANK.indexOf(v) > RANK.indexOf(had)) out.set(s.requirement, v);
  }
  return out;
}

interface ReqElement { qualifiedName: string; category: string | null; kind: string; shared?: boolean }
/**
 * 查一個元素要顯示的判定；範圍在這裡統一（首頁、表格、FRR、框架、送審預跑都一樣）：
 * - 四種需求一定有判定：沒有滿足者或沒有 constraint 就是未判定。
 * - 其他類別（例如性能量度）真的有 require constraint 而且有滿足者才有判定；評分準則沒有，所以不算。
 * - 定義、參考用的需求和共用庫的不算（空字串）。
 */
export function verdictLookup(list: readonly SatRow[]): (e: ReqElement) => Verdict | "" {
  const all = verdictByRequirement(list), real = verdictByRequirement(list.filter((s) => !s.noConstraint));
  return (e) => {
    if (!/Usage$/.test(e.kind) || e.kind === "ReferenceUsage" || e.shared) return "";
    return isReqCategory(e.category) ? all.get(e.qualifiedName) ?? "undecided" : real.get(e.qualifiedName) ?? "";
  };
}

/** 所有要判定的需求，每條一次 */
export function judgedRequirements<T extends ReqElement>(elements: readonly T[], list: readonly SatRow[]): { el: T; verdict: Verdict }[] {
  const of = verdictLookup(list), out: { el: T; verdict: Verdict }[] = [];
  for (const el of elements) { const verdict = of(el); if (verdict) out.push({ el, verdict }); }
  return out;
}

export const VERDICT_TEXT: Record<Verdict | "", string> = { holds: "PASS", fails: "FAIL", undecided: "未判定", "": "" };

export function verdictCounts(elements: readonly ReqElement[], list: readonly SatRow[]): Record<Verdict, number> {
  const n: Record<Verdict, number> = { holds: 0, fails: 0, undecided: 0 };
  for (const x of judgedRequirements(elements, list)) n[x.verdict]++;
  return n;
}

/** 送審預跑的 constraint 判定：還沒預跑或預跑出錯是 null（不是 PASS），其他照整體結果 */
export const prerunVerdict = (p: { verdicts: Record<Verdict, number> & { error?: string } } | null | undefined): Verdict | null => (!p || p.verdicts.error ? null : overallVerdict(p.verdicts));

/** 整體結果：有不成立就是不成立；有未判定、或沒有任何需求可判定，就是未判定；全部成立才是成立 */
export const overallVerdict = (n: Record<Verdict, number>): Verdict => (n.fails > 0 ? "fails" : n.undecided > 0 || n.holds === 0 ? "undecided" : "holds");
