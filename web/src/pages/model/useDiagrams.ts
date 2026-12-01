// 自訂圖與草稿標註的存檔。畫面先更新，停手 0.4 秒後才存（避免每打一個字就送一次），每次只送改過的那一張，不會蓋掉別人改的其他圖。
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api.ts";
import type { Diagrams } from "../../api.ts";

type Patch = { notes: { diagram: string; list: unknown[] } } | { custom: { id: string; title?: string; members?: string[]; remove?: true } };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 從 from 改成 to 要送出哪些修改；沒改到的圖不會出現 */
export function patchesOf(from: Diagrams, to: Diagrams): Patch[] {
  const out: Patch[] = [], was = new Map(from.custom.map((c) => [c.id, c]));
  for (const c of to.custom) { if (!same(was.get(c.id), c)) out.push({ custom: c }); was.delete(c.id); }
  for (const id of was.keys()) out.push({ custom: { id, remove: true } });
  for (const d of new Set([...Object.keys(from.notes), ...Object.keys(to.notes)])) if (!same(from.notes[d], to.notes[d])) out.push({ notes: { diagram: d, list: to.notes[d] ?? [] } });
  return out;
}
/** 一個修改存好之後，伺服器上的內容 */
function applyPatch(d: Diagrams, p: Patch, to: Diagrams): Diagrams {
  if ("notes" in p) { const notes = { ...d.notes }, k = p.notes.diagram; if (to.notes[k]) notes[k] = to.notes[k]; else delete notes[k]; return { ...d, notes }; }
  const { id } = p.custom, next = to.custom.find((c) => c.id === id), rest = d.custom.filter((c) => c.id !== id);
  return { ...d, custom: !next ? rest : d.custom.some((c) => c.id === id) ? d.custom.map((c) => (c.id === id ? next : c)) : [...rest, next] };
}

/** reloadOn：模型一變就重新讀取（改名、搬動元素後，伺服器會換掉圖和成員的代號） */
export function useDiagrams(id: string, readOnly: boolean, reloadOn: unknown, onError: (m: string) => void) {
  const [extra, setExtra] = useState<Diagrams>({ custom: [], notes: {} });
  const [ready, setReady] = useState(false);
  const cur = useRef(extra), base = useRef(extra); // base：已知伺服器上的內容
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    saving.current = saving.current.then(async () => {
      const to = cur.current;
      for (const p of patchesOf(base.current, to)) {
        try { await api(`/projects/${id}/diagrams`, "PATCH", p); base.current = applyPatch(base.current, p, to); } catch (e) { onError((e as Error).message); }
      }
    });
    return saving.current;
  }, [id, onError]);

  const save = useCallback((next: Diagrams) => {
    cur.current = next; setExtra(next);
    if (readOnly) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 400);
  }, [readOnly, flush]);
  /** 伺服器回傳的完整內容（搬移、復原之後）：直接換上，不再送回去 */
  const adopt = useCallback((d: Diagrams) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    cur.current = d; base.current = d; setExtra(d);
  }, []);

  useEffect(() => {
    let off = false;
    void (async () => {
      if (!readOnly) await flush();
      const asked = cur.current;
      try {
        const d = await api<Diagrams>(`/projects/${id}/diagrams`);
        if (!off && cur.current === asked && patchesOf(base.current, asked).length === 0 && !same(d, asked)) adopt(d); // 有還沒存好的修改時不覆蓋
      } catch (e) { if (!off) onError((e as Error).message); }
      if (!off) setReady(true);
    })();
    return () => { off = true; };
  }, [id, reloadOn]); // eslint-disable-line react-hooks/exhaustive-deps

  return { extra, ready, save, adopt };
}
