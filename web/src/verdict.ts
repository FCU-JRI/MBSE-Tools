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

/** 一個元素要顯示的判定：沒有任何判定的需求（沒有滿足者、沒有 constraint）是未判定；其他類別沒有判定就是空字串 */
export const verdictKey = (byReq: Map<string, Verdict>, e: { qualifiedName: string; category: string | null }): Verdict | "" =>
  byReq.get(e.qualifiedName) ?? (isReqCategory(e.category) ? "undecided" : "");

export const VERDICT_TEXT: Record<Verdict | "", string> = { holds: "PASS", fails: "FAIL", undecided: "未判定", "": "" };

/** 每條需求只算一次的統計；沒有滿足者的需求也算未判定 */
export function verdictCounts(elements: readonly { qualifiedName: string; category: string | null; kind: string; shared?: boolean }[], list: readonly SatRow[]): Record<Verdict, number> {
  const all = new Map(verdictByRequirement(list));
  for (const e of elements) if (isReqCategory(e.category) && /Usage$/.test(e.kind) && e.kind !== "ReferenceUsage" && !e.shared && !all.has(e.qualifiedName)) all.set(e.qualifiedName, "undecided");
  const n: Record<Verdict, number> = { holds: 0, fails: 0, undecided: 0 };
  for (const v of all.values()) n[v]++;
  return n;
}
