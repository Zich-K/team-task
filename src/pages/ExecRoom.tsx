import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { EXEC_KIND_LABEL, type ExecComment, type ExecItem, type ExecItemInput, type ExecKind } from '../lib/types';
import { toISODate } from '../lib/logic';
import { AutoTextarea, Avatar, Icon, Modal, Seg, Toggle } from '../components/ui';
import type { PageProps } from './Lists';

/**
 * 실장·대표 공유 (2026-12-30 사용자 요청).
 * 실장님과 대표님 두 분만 보는 공간 — 할 일 · 안건·메모 · 자료(링크)를 올리고 의견을 주고받는다.
 * 누가 보는지는 DB 의 명단(exec_room_members)이 정한다. 팀원·팀장 화면에는 메뉴 자체가 없고, DB 에서도 읽을 수 없다.
 * 사내 사본(보기 전용)에는 복사하지 않는다.
 */

type Filter = 'all' | ExecKind;

const md = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const mdDate = (ymd: string | null) => (ymd ? `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}` : '');
const okUrl = (u: string) => !u.trim() || /^https?:\/\/\S+$/i.test(u.trim());

export function ExecRoom(_: PageProps) {
  const { backend, me, allProfiles, profileName, toast } = useApp();
  const [items, setItems] = useState<ExecItem[] | null>(null);
  const [comments, setComments] = useState<ExecComment[]>([]);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [hideDone, setHideDone] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ExecItemInput | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await backend.execList();
      setItems(r.items); setComments(r.comments); setErr('');
    } catch (e: any) { setErr(e?.message || String(e)); }
  }, [backend]);
  useEffect(() => { load(); }, [load]);

  /** 저장·삭제 후 다시 읽기. 실패하면 알리고 false */
  const act = async (fn: () => Promise<void>, ok?: string) => {
    try { await fn(); } catch (e: any) { toast('저장 실패: ' + (e?.message || e)); return false; }
    await load();
    if (ok) toast(ok);
    return true;
  };

  // 담당자로 고를 수 있는 분: 실장·대표 (명단은 DB 에만 있어 화면에서는 직책으로 고른다. 나는 항상 포함)
  const pair = useMemo(() => allProfiles.filter(p => p.active && (p.title === '실장' || p.title === '대표' || p.id === me?.id)), [allProfiles, me]);
  const colorOf = (id: string | null) => allProfiles.find(p => p.id === id)?.color;

  if (err) return <div className="card card-pad"><div className="callout warn">불러오지 못했습니다: {err}</div></div>;
  if (!items) return <div className="muted" style={{ padding: 24 }}>불러오는 중…</div>;

  const count = (k: Filter) => items.filter(i => k === 'all' || i.kind === k).length;
  const today = toISODate(new Date());
  const shown = items
    .filter(i => filter === 'all' || i.kind === filter)
    .filter(i => !(hideDone && i.done_at))
    // 끝난 할 일은 아래로, 나머지는 최근 것부터 (DB 에서 이미 최근순)
    .sort((a, b) => Number(!!a.done_at) - Number(!!b.done_at));
  const commentsOf = (id: string) => comments.filter(c => c.item_id === id);

  return (
    <div className="exec-room">
      <div className="section-head">
        <div>
          <div className="card-title">실장·대표 공유</div>
          <div className="card-sub">두 분만 보는 공간입니다 · 팀원·팀장 화면에는 보이지 않습니다</div>
        </div>
        <span className="spacer" />
        <button className="btn btn-primary btn-sm" onClick={() => setEditing({ kind: filter === 'all' ? 'todo' : filter, title: '', body: '', url: '', assignee_id: null, due_date: null })}>
          {Icon.plus}새로 쓰기
        </button>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <Seg value={filter} onChange={setFilter} options={[
          ['all', `전체 ${count('all')}`], ['todo', `할 일 ${count('todo')}`], ['memo', `안건·메모 ${count('memo')}`], ['link', `자료 ${count('link')}`],
        ]} />
        <Toggle on={hideDone} onChange={setHideDone}>끝난 할 일 숨기기</Toggle>
      </div>

      {shown.length === 0 && <div className="card"><div className="empty">아직 올린 내용이 없습니다. 오른쪽 위 「새로 쓰기」로 시작하세요.</div></div>}
      <div className="exec-list">
        {shown.map(i => {
          const open = openId === i.id;
          const cs = commentsOf(i.id);
          const late = i.kind === 'todo' && !i.done_at && i.due_date && i.due_date < today;
          return (
            <div key={i.id} className={`card exec-card${open ? ' open' : ''}${i.done_at ? ' done' : ''}`}>
              <div className="exec-head" onClick={() => setOpenId(open ? null : i.id)}>
                {i.kind === 'todo' ? (
                  <button type="button" className={`exec-check${i.done_at ? ' on' : ''}`} aria-label={i.done_at ? '끝냄 취소' : '끝냄으로 표시'}
                    onClick={e => { e.stopPropagation(); act(() => backend.setExecDone(i.id, !i.done_at), i.done_at ? '다시 진행으로 돌렸습니다' : '✓ 끝냄으로 표시했습니다'); }}>
                    {i.done_at ? '✓' : ''}
                  </button>
                ) : <span className={`badge exec-kind exec-${i.kind}`}>{EXEC_KIND_LABEL[i.kind]}</span>}
                <div className="exec-main">
                  <div className="exec-title">{i.title}</div>
                  <div className="exec-meta">
                    {i.kind === 'todo' && i.assignee_id && <span className="who"><Avatar name={profileName(i.assignee_id)} color={colorOf(i.assignee_id)} size={18} />{profileName(i.assignee_id)}</span>}
                    {i.kind === 'todo' && i.due_date && <span className={late ? 'exec-late' : ''}>마감 {mdDate(i.due_date)}{late ? ' · 지남' : ''}</span>}
                    {i.done_at && <span>끝냄 {md(i.done_at)}</span>}
                    <span>{profileName(i.created_by)} · {md(i.created_at)}</span>
                    {cs.length > 0 && <span className="exec-ccount">의견 {cs.length}</span>}
                  </div>
                </div>
                {i.url && <a className="chip" href={i.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>열기 ↗</a>}
              </div>
              {!open && i.body && <div className="exec-preview">{i.body}</div>}
              {open && (
                <div className="exec-body">
                  {i.body && <div className="exec-text">{i.body}</div>}
                  {i.url && <div className="small"><a href={i.url} target="_blank" rel="noopener noreferrer">{i.url}</a></div>}
                  <div className="exec-comments">
                    {cs.map(c => (
                      <div key={c.id} className="exec-comment">
                        <Avatar name={profileName(c.author_id)} color={colorOf(c.author_id)} size={22} />
                        <div className="exec-cbody">
                          <div className="small"><b>{profileName(c.author_id)}</b> <span className="muted">{md(c.created_at)} {new Date(c.created_at).toTimeString().slice(0, 5)}</span>
                            {c.author_id === me?.id && <button type="button" className="exec-cdel" onClick={() => { if (confirm('이 의견을 지울까요?')) act(() => backend.deleteExecComment(c.id)); }}>지우기</button>}
                          </div>
                          <div className="exec-text">{c.body}</div>
                        </div>
                      </div>
                    ))}
                    <CommentBox onSend={body => act(() => backend.addExecComment(i.id, body))} />
                  </div>
                  <div className="row exec-actions">
                    <span className="spacer" />
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing({ id: i.id, kind: i.kind, title: i.title, body: i.body, url: i.url, assignee_id: i.assignee_id, due_date: i.due_date })}>고치기</button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => { if (confirm(`「${i.title}」을(를) 지울까요?`)) act(() => backend.deleteExecItem(i.id), '지웠습니다'); }}>지우기</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {editing && (
        <Editor value={editing} pair={pair.map(p => ({ id: p.id, name: p.name }))} onClose={() => setEditing(null)}
          onSave={async v => { if (await act(() => backend.saveExecItem(v), v.id ? '✓ 고쳤습니다' : '✓ 올렸습니다')) setEditing(null); }} />
      )}
    </div>
  );
}

function CommentBox({ onSend }: { onSend: (body: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSend(text)) setText('');
    setBusy(false);
  };
  return (
    <div className="exec-cbox">
      <AutoTextarea value={text} onChange={setText} minRows={1} placeholder="의견 남기기" />
      <button type="button" className="btn btn-sm btn-primary" disabled={!text.trim() || busy} onClick={send}>남기기</button>
    </div>
  );
}

function Editor({ value, pair, onClose, onSave }: {
  value: ExecItemInput; pair: { id: string; name: string }[]; onClose: () => void; onSave: (v: ExecItemInput) => Promise<void>;
}) {
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<ExecItemInput>) => setV(x => ({ ...x, ...p }));
  const urlOk = okUrl(v.url);
  const can = v.title.trim() && urlOk && !busy;
  const save = async () => {
    if (!can) return;
    setBusy(true);
    // 할 일이 아니면 담당·마감은 비운다
    await onSave(v.kind === 'todo' ? v : { ...v, assignee_id: null, due_date: null });
    setBusy(false);
  };
  return (
    <Modal title={value.id ? '고치기' : '새로 쓰기'} onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>취소</button>
      <button className="btn btn-primary" disabled={!can} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
    </>}>
      <div className="field"><label>종류</label>
        <Seg value={v.kind} onChange={kind => set({ kind })} options={[['todo', '할 일'], ['memo', '안건·메모'], ['link', '자료']]} />
      </div>
      <div className="field"><label>제목</label>
        <input className="input" value={v.title} autoFocus onChange={e => set({ title: e.target.value })}
          placeholder={v.kind === 'todo' ? '예: 조직 개편안 의견 정리' : v.kind === 'memo' ? '예: 1월 경영회의 안건' : '예: 사업계획 초안'} />
      </div>
      {v.kind === 'todo' && (
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="field" style={{ flex: 1, minWidth: 140 }}><label>담당</label>
            <select className="select" value={v.assignee_id || ''} onChange={e => set({ assignee_id: e.target.value || null })}>
              <option value="">정하지 않음</option>
              {pair.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 1, minWidth: 140 }}><label>마감</label>
            <input className="input" type="date" value={v.due_date || ''} onChange={e => set({ due_date: e.target.value || null })} />
          </div>
        </div>
      )}
      <div className="field"><label>내용</label>
        <AutoTextarea value={v.body} onChange={body => set({ body })} minRows={4} placeholder={v.kind === 'memo' ? '안건이나 메모를 적어 주세요' : '자세한 내용 (선택)'} />
      </div>
      <div className="field"><label>{v.kind === 'link' ? '자료 주소' : '관련 링크 (선택)'}</label>
        <input className="input" value={v.url} onChange={e => set({ url: e.target.value })} placeholder="https://" inputMode="url" />
        {!urlOk && <div className="warn">주소는 http:// 또는 https:// 로 시작해야 합니다</div>}
        {v.kind === 'link' && <div className="hint">공유 폴더·문서의 주소를 붙여 넣으세요. 파일 자체는 여기에 올라가지 않습니다.</div>}
      </div>
    </Modal>
  );
}
