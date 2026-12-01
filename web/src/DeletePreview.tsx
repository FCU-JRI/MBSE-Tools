// 刪除前的預覽（MOD-21）：列出會一起刪掉的元素、關係與註解，或說明為什麼不能刪。內容由伺服器用同一份規則算，圖和右欄共用。
import { useEffect, useState } from "react";
import { api } from "./api.ts";
import type { Meta } from "./api.ts";
import { REL_KIND } from "./relations.ts";

interface Preview { targets: { id: string; name: string }[]; elements: { id: string; name: string; in: string }[]; relations: { kind: string; from: string; to: string }[]; comments: string[]; trimmed: string[]; stays: { layer: string; items: string[] }[] }

/** ready 為 true 才可以按「確定刪除」；模型變了就重算 */
export function useDeletePreview(pid: string, ids: string[], version: unknown) {
  const [s, set] = useState<{ p: Preview | null; error: string }>({ p: null, error: "" });
  const key = ids.join("|");
  useEffect(() => {
    let off = false;
    set({ p: null, error: "" });
    if (!key) return;
    api<Preview>(`/projects/${pid}/elements/delete/preview`, "POST", { ids: key.split("|") }).then((p) => { if (!off) set({ p, error: "" }); }, (e) => { if (!off) set({ p: null, error: (e as Error).message }); });
    return () => { off = true; };
  }, [pid, key, version]);
  return { preview: s.p, error: s.error, ready: !!s.p };
}

export function DeletePreview({ preview, error, meta }: { preview: Preview | null; error: string; meta: Meta }) {
  if (error) return <p className="msg" role="alert"><span className="tag danger">不能刪除</span><span>{error}</span></p>;
  if (!preview) return <p className="caption" role="status">正在檢查會一起刪掉哪些內容…</p>;
  const say = (r: Preview["relations"][number]) => REL_KIND.get(r.kind)?.say(r.from, r.to) ?? `${r.from} ${meta.relations[r.kind]?.zh ?? r.kind} ${r.to}`;
  const groups: [string, string[]][] = [
    ["元素", preview.elements.map((e) => (e.in ? `${e.name}（在 ${e.in} 裡）` : e.name))], ["關係", preview.relations.map(say)], ["註解", preview.comments],
  ];
  const any = groups.some(([, list]) => list.length);
  return (
    <div className="del-preview">
      {preview.targets.length > 1 && <p className="caption">要刪除：{preview.targets.map((t) => t.name).join("、")}</p>}
      <p className="caption">{any ? `會一起刪掉：${groups.filter(([, l]) => l.length).map(([zh, l]) => `${l.length} ${zh === "關係" ? "條" : zh === "註解" ? "則" : "個"}${zh}`).join("、")}。` : "沒有其他元素、關係或註解會一起刪掉。"}</p>
      {groups.map(([zh, l]) => l.length > 0 && <ul key={zh} aria-label={`會一起刪掉的${zh}`}>{l.map((t, i) => <li key={i} className="caption">{zh}：{t}</li>)}</ul>)}
      {preview.stays.map((s) => (
        <div key={s.layer} className="del-stays">
          <p className="msg" role="note"><span className="tag warn">提醒</span><span>「{s.layer}」這一層還有 {s.items.length} 個需求或風險。它們不會一起刪掉，刪除後可能會歸到別層，或「還沒歸到任何一層」。歸屬是依關係推算的，請先確認。</span></p>
          <ul aria-label={`${s.layer} 這一層的需求與風險`}>{s.items.map((t, i) => <li key={i} className="caption">{t}</li>)}</ul>
        </div>
      ))}
      {preview.trimmed.length > 0 && <p className="caption">這些註解還說明其他元素，會保留，只拿掉被刪除的對象：{preview.trimmed.join("、")}</p>}
    </div>
  );
}
