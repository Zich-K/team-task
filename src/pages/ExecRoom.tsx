import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import {
  EXEC_KIND_LABEL, type ExecComment, type ExecFile, type ExecItem, type ExecItemInput, type ExecKind, type ExecRole, type TaskView,
} from '../lib/types';
import { addDays, getMonday, toISODate } from '../lib/logic';
import { AutoTextarea, Avatar, Icon, Modal, Seg, StatusBadge, Toggle } from '../components/ui';
import type { PageProps } from './Lists';

/**
 * 실장·대표 공유 (2026-12-30 사용자 요청).
 * 실장님과 대표님 두 분만 보는 공간.
 *  - 팀 업무: 실장님이 팀원들의 업무 중 골라 가져온다. 가져온 업무에 두 분만 보는 파일·댓글을 붙인다.
 *    업무 내용 자체는 원래 자리(팀원별 업무 등)에서 그대로 관리된다.
 *  - 할 일 · 안건·메모 · 자료(링크)도 올리고 파일을 붙인다.
 *  - 권한(2026-12-30 팀장님 결정): 실장님 = 쓰기 전부 / 대표님 = 조회 + 댓글 (파일은 받기만)
 * 누가 보는지는 DB 의 명단(exec_room_members)이 정한다. 팀원·팀장 화면에는 메뉴 자체가 없고, DB 에서도 읽을 수 없다.
 * 사내 사본(보기 전용)에는 복사하지 않는다.
 */

type Filter = 'all' | ExecKind;
/** 맨 위 요약 칸을 눌러 거르기: 진행 중 / 마감 지남 / 이번 주 마감 / 새로 올라온 것 */
type Quick = 'open' | 'late' | 'week' | 'new' | null;
/** 마감까지 남은 날 (오늘 0, 지났으면 음수) */
const daysLeft = (ymd: string, today: string) => Math.round((Date.parse(ymd) - Date.parse(today)) / 86400e3);

const md = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const hm = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
const mdDate = (ymd: string | null) => (ymd ? `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}` : '');
const okUrl = (u: string) => !u.trim() || /^https?:\/\/\S+$/i.test(u.trim());
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
const taskName = (t: TaskView) => (t.mainTitle && t.mainTitle !== t.title ? `${t.mainTitle} › ${t.title}` : t.title);

// 화면이 열릴 때 '봤다'를 한 번만 기록한다 (개발 화면처럼 두 번 불려도 두 번째가 '방금 봄'으로 덮어 새 글 표시를 지우지 않게)
let seenCall: { at: number; p: Promise<string | null> } | null = null;
function markSeenOnce(b: { execMarkSeen(): Promise<string | null> }) {
  if (!seenCall || Date.now() - seenCall.at > 3000) seenCall = { at: Date.now(), p: b.execMarkSeen() };
  return seenCall.p;
}

export function ExecRoom({ onEdit }: PageProps) {
  const { backend, me, allProfiles, profileName, toast, views } = useApp();
  const [role, setRole] = useState<ExecRole>(null);
  const [items, setItems] = useState<ExecItem[] | null>(null);
  const [comments, setComments] = useState<ExecComment[]>([]);
  const [files, setFiles] = useState<ExecFile[]>([]);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [hideDone, setHideDone] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ExecItemInput | null>(null);
  const [picking, setPicking] = useState(false);
  // 이번에 열기 전 마지막으로 본 때 — 그 뒤에 다른 분이 올린 것을 '새 글'로 표시 (화면을 떠날 때까지 그대로)
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const [quick, setQuick] = useState<Quick>(null);

  const load = useCallback(async () => {
    try {
      const [r, me] = await Promise.all([backend.execList(), backend.execAccess()]);
      setItems(r.items); setComments(r.comments); setFiles(r.files); setRole(me); setErr('');
    } catch (e: any) { setErr(e?.message || String(e)); }
  }, [backend]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let alive = true;
    markSeenOnce(backend).then(prev => {
      if (!alive) return;
      setSeenAt(prev);
      window.dispatchEvent(new Event('exec-seen')); // 메뉴 탭의 숫자를 지운다
    }).catch(() => {});
    return () => { alive = false; };
  }, [backend]);
  // 파일을 첨부 칸 밖에 놓쳤을 때 브라우저가 그 파일을 열며 사이트를 떠나지 않게 막는다
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);

  /** 저장·삭제 후 다시 읽기. 실패하면 알리고 false */
  const act = async (fn: () => Promise<void>, ok?: string) => {
    try { await fn(); } catch (e: any) { toast('저장 실패: ' + (e?.message || e)); await load(); return false; }
    await load();
    if (ok) toast(ok);
    return true;
  };

  const canWrite = role === 'write';
  const taskById = useMemo(() => new Map(views.map(t => [t.id, t])), [views]);
  // 담당자로 고를 수 있는 분: 실장·대표 (명단은 DB 에만 있어 화면에서는 직책으로 고른다. 나는 항상 포함)
  const pair = useMemo(() => allProfiles.filter(p => p.active && (p.title === '실장' || p.title === '대표' || p.id === me?.id)), [allProfiles, me]);
  const colorOf = (id: string | null) => allProfiles.find(p => p.id === id)?.color;

  if (err) return <div className="card card-pad"><div className="callout warn">불러오지 못했습니다: {err}</div></div>;
  if (!items) return <div className="muted" style={{ padding: 24 }}>불러오는 중…</div>;
  // 명단(실장·대표)에 없는 분: 메뉴는 보이지만 내용은 볼 수 없다 (DB 에서도 0건으로 막혀 있음)
  if (!role) return (
    <div className="card"><div className="empty">
      <div style={{ fontSize: 28, marginBottom: 8 }}>🔒</div>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>조회 권한이 없습니다</div>
      <div>실장님과 대표님만 보실 수 있는 메뉴입니다.</div>
    </div></div>
  );

  const count = (k: Filter) => items.filter(i => k === 'all' || i.kind === k).length;
  const today = toISODate(new Date());
  const isDone = (i: ExecItem) => !!i.done_at || (i.kind === 'task' && taskById.get(i.task_id!)?.status === '완료');
  const commentsOf = (id: string) => comments.filter(c => c.item_id === id);
  const filesOf = (id: string) => files.filter(f => f.item_id === id);
  // 새 글: 마지막으로 본 뒤 다른 분이 올린 것
  const isNew = (at: string, by: string | null) => !!seenAt && at > seenAt && by !== me?.id;
  const newOf = (i: ExecItem) => ({
    item: isNew(i.created_at, i.created_by),
    files: filesOf(i.id).filter(f => isNew(f.created_at, f.uploaded_by)).length,
    comments: commentsOf(i.id).filter(c => isNew(c.created_at, c.author_id)).length,
  });
  const hasNew = (i: ExecItem) => { const n = newOf(i); return n.item || n.files > 0 || n.comments > 0; };
  const newTotal = items.reduce((s, i) => { const n = newOf(i); return { item: s.item + Number(n.item), files: s.files + n.files, comments: s.comments + n.comments }; }, { item: 0, files: 0, comments: 0 });
  const newSum = newTotal.item + newTotal.files + newTotal.comments;
  // 마감: 팀 업무는 원래 업무의 마감일, 할 일은 적은 마감일 (끝난 것은 없음)
  const dueOf = (i: ExecItem): string | null => {
    if (isDone(i)) return null;
    if (i.kind === 'task') return taskById.get(i.task_id!)?.end_date || null;
    return i.kind === 'todo' ? i.due_date : null;
  };
  const weekEnd = toISODate(addDays(getMonday(new Date()), 6));
  const quickMatch: Record<Exclude<Quick, null>, (i: ExecItem) => boolean> = {
    open: i => !isDone(i),
    late: i => { const d = dueOf(i); return !!d && d < today; },
    week: i => { const d = dueOf(i); return !!d && d >= today && d <= weekEnd; },
    new: hasNew,
  };
  const qCount = (q: Exclude<Quick, null>) => items.filter(quickMatch[q]).length;
  const shown = items
    .filter(i => filter === 'all' || i.kind === filter)
    .filter(i => !(hideDone && isDone(i)))
    .filter(i => !quick || quickMatch[quick](i))
    // 끝난 것은 아래로, 새 글이 있는 것은 위로, 나머지는 최근 것부터 (DB 에서 이미 최근순)
    .sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || Number(hasNew(b)) - Number(hasNew(a)));
  const sharedTaskIds = new Set(items.filter(i => i.kind === 'task').map(i => i.task_id!));

  return (
    <div className="exec-room">
      <div className="section-head">
        <div>
          <div className="card-title">경영기획TASK</div>
          <div className="card-sub">실장님과 대표님 두 분만 내용을 보실 수 있습니다{!canWrite && ' · 대표님은 조회와 댓글을 하실 수 있습니다'}</div>
        </div>
        <span className="spacer" />
        {canWrite && <button className="btn btn-sm" onClick={() => setPicking(true)}>{Icon.team}팀 업무 가져오기</button>}
        {canWrite && <button className="btn btn-primary btn-sm" onClick={() => setEditing({ kind: filter === 'all' || filter === 'task' ? 'todo' : filter, title: '', body: '', url: '', assignee_id: null, due_date: null })}>
          {Icon.plus}새로 쓰기
        </button>}
      </div>
      {/* 한눈에 보기: 칸을 누르면 그것만, 다시 누르면 전체 */}
      <div className="metrics exec-metrics">
        {([
          ['open', '진행 중', qCount('open'), '끝나지 않은 것', 'blue'],
          ['late', '마감 지남', qCount('late'), '바로 확인 필요', 'red'],
          ['week', '이번 주 마감', qCount('week'), `~ ${mdDate(weekEnd)}(일)까지`, 'warn'],
          ['new', '새로 올라온 것', qCount('new'),
            newSum ? [newTotal.item && `글 ${newTotal.item}`, newTotal.files && `파일 ${newTotal.files}`, newTotal.comments && `댓글 ${newTotal.comments}`].filter(Boolean).join(' · ') : '마지막으로 보신 뒤', 'red'],
        ] as [Exclude<Quick, null>, string, number, string, string][]).map(([q, label, n, sub, tone]) => (
          <button key={q} className={`card metric metric-btn ${n ? tone : 'zero'}${quick === q ? ' on' : ''}`} onClick={() => setQuick(quick === q ? null : q)}>
            <div className="label">{q === 'new' && n > 0 && <span className="exec-new">NEW</span>}{label}</div>
            <div className="value">{n}</div><div className="sub">{sub}</div>
          </button>
        ))}
      </div>
      {quick && (
        <div className="exec-quickbar">
          <span><b>{({ open: '진행 중', late: '마감 지남', week: '이번 주 마감', new: '새로 올라온 것' } as const)[quick]}</b>만 보는 중</span>
          <button className="btn btn-sm" onClick={() => setQuick(null)}>전체 보기</button>
        </div>
      )}
      <div className="row" style={{ marginBottom: 12 }}>
        <Seg value={filter} onChange={setFilter} options={[
          ['all', `전체 ${count('all')}`], ['task', `팀 업무 ${count('task')}`], ['todo', `할 일 ${count('todo')}`],
          ['memo', `안건·메모 ${count('memo')}`], ['link', `자료 ${count('link')}`],
        ]} />
        <Toggle on={hideDone} onChange={setHideDone}>끝난 것 숨기기</Toggle>
      </div>

      {shown.length === 0 && (
        <div className="card"><div className="empty">
          {filter === 'task'
            ? (canWrite ? '아직 공유한 팀 업무가 없습니다. 오른쪽 위 「팀 업무 가져오기」로 골라 주세요.' : '실장님이 공유한 팀 업무가 아직 없습니다.')
            : canWrite ? '아직 올린 내용이 없습니다. 오른쪽 위 「새로 쓰기」로 시작하세요.' : '아직 올라온 내용이 없습니다.'}
        </div></div>
      )}
      <div className="exec-list">
        {shown.map(i => {
          const open = openId === i.id;
          const cs = commentsOf(i.id);
          const fs = filesOf(i.id);
          const t = i.kind === 'task' ? taskById.get(i.task_id!) : undefined;
          // 마감은 카드 오른쪽 큰 표시로 (끝난 것은 표시 없음)
          const nw = newOf(i);
          const anyNew = nw.item || nw.files > 0 || nw.comments > 0;
          const due = dueOf(i);
          const dl = due ? daysLeft(due, today) : null;
          const lastC = cs.length ? cs[cs.length - 1] : null;
          return (
            <div key={i.id} className={`card exec-card${open ? ' open' : ''}${isDone(i) ? ' done' : ''}${anyNew ? ' has-new' : ''}`}>
              <div className="exec-head" onClick={() => setOpenId(open ? null : i.id)}>
                {i.kind === 'todo' ? (
                  <button type="button" className={`exec-check${i.done_at ? ' on' : ''}`} disabled={!canWrite} aria-label={i.done_at ? '끝냄 취소' : '끝냄으로 표시'}
                    onClick={e => { e.stopPropagation(); act(() => backend.setExecDone(i.id, !i.done_at), i.done_at ? '다시 진행으로 돌렸습니다' : '✓ 끝냄으로 표시했습니다'); }}>
                    {i.done_at ? '✓' : ''}
                  </button>
                ) : <span className={`badge exec-kind exec-${i.kind}`}>{EXEC_KIND_LABEL[i.kind]}</span>}
                <div className="exec-main">
                  {i.kind === 'task' && t && t.mainTitle && t.mainTitle !== t.title && <div className="exec-group">{t.mainTitle}</div>}
                  <div className="exec-title">{nw.item && <span className="exec-new">NEW</span>}{t ? t.title : i.title}</div>
                  <div className="exec-meta">
                    {i.kind === 'task' && (t ? <>
                      {t.assignee_id && <span className="who"><Avatar name={profileName(t.assignee_id)} color={colorOf(t.assignee_id)} size={18} />{profileName(t.assignee_id)}</span>}
                      <StatusBadge s={t.status} />
                      <span>공유 {profileName(i.created_by)} · {md(i.created_at)}</span>
                    </> : <span className="exec-late">원래 업무가 지워졌거나 합쳐졌습니다</span>)}
                    {i.kind === 'todo' && i.assignee_id && <span className="who"><Avatar name={profileName(i.assignee_id)} color={colorOf(i.assignee_id)} size={18} />{profileName(i.assignee_id)}</span>}
                    {i.done_at && <span>끝냄 {md(i.done_at)}</span>}
                    {i.kind !== 'task' && <span>{profileName(i.created_by)} · {md(i.created_at)}</span>}
                    {fs.length > 0 && <span className={`exec-ccount${nw.files ? ' fresh' : ''}`}>파일 {fs.length}{nw.files > 0 && ` · 새 ${nw.files}`}</span>}
                    {cs.length > 0 && <span className={`exec-ccount${nw.comments ? ' fresh' : ''}`}>댓글 {cs.length}{nw.comments > 0 && ` · 새 ${nw.comments}`}</span>}
                  </div>
                </div>
                {i.url && <a className="chip" href={i.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>열기 ↗</a>}
                {due && dl !== null && (
                  <div className={`exec-due ${dl < 0 ? 'late' : dl <= 3 ? 'soon' : ''}`} title={`마감 ${mdDate(due)}`}>
                    <b>{dl < 0 ? `${-dl}일 지남` : dl === 0 ? '오늘 마감' : `D-${dl}`}</b>
                    <span>마감 {mdDate(due)}</span>
                  </div>
                )}
              </div>
              {!open && i.body && <div className="exec-preview">{i.body}</div>}
              {!open && t && t.note && <div className="exec-preview">{t.note}</div>}
              {!open && lastC && (
                <div className={`exec-lastc${isNew(lastC.created_at, lastC.author_id) ? ' fresh' : ''}`} onClick={() => setOpenId(i.id)}>
                  <span aria-hidden>💬</span>
                  <b>{profileName(lastC.author_id)}</b>
                  <span className="exec-lastc-body">{lastC.body}</span>
                  <span className="exec-lastc-at">{md(lastC.created_at)}</span>
                </div>
              )}
              {open && (
                <div className="exec-body">
                  {t && (t.note || t.block_note) && (
                    <div className="exec-taskinfo">
                      {t.note && <div><span className="muted">메모</span> {t.note}</div>}
                      {t.block_note && <div><span className="muted">막힌 점</span> {t.block_note}</div>}
                    </div>
                  )}
                  {i.body && <div className="exec-text">{i.body}</div>}
                  {i.url && <div className="small"><a href={i.url} target="_blank" rel="noopener noreferrer">{i.url}</a></div>}
                  <FilesBox files={fs} meId={me?.id} profileName={profileName} canUpload={canWrite} isFresh={f => isNew(f.created_at, f.uploaded_by)}
                    onUpload={async list => {
                      let n = 0;
                      for (const f of list) { try { await backend.uploadExecFile(i.id, f); n++; } catch (e: any) { toast('올리지 못함: ' + (e?.message || e)); } }
                      await load();
                      if (n) toast(`✓ 파일 ${n}개를 올렸습니다`);
                    }}
                    onOpen={async f => {
                      try {
                        const url = await backend.execFileUrl(f);
                        const a = document.createElement('a');
                        a.href = url; a.download = f.name; a.target = '_blank'; a.rel = 'noopener';
                        document.body.appendChild(a); a.click(); a.remove();
                      } catch (e: any) { toast('받지 못함: ' + (e?.message || e)); }
                    }}
                    onDelete={f => { if (confirm(`「${f.name}」 파일을 지울까요?`)) act(() => backend.deleteExecFile(f), '파일을 지웠습니다'); }} />
                  <div className="exec-comments">
                    {cs.map(c => (
                      <div key={c.id} className={`exec-comment${isNew(c.created_at, c.author_id) ? ' fresh' : ''}`}>
                        <Avatar name={profileName(c.author_id)} color={colorOf(c.author_id)} size={22} />
                        <div className="exec-cbody">
                          <div className="small"><b>{profileName(c.author_id)}</b> <span className="muted">{md(c.created_at)} {hm(c.created_at)}</span>{isNew(c.created_at, c.author_id) && <span className="exec-new sm">새 댓글</span>}
                            {c.author_id === me?.id && <button type="button" className="exec-cdel" onClick={() => { if (confirm('이 댓글을 지울까요?')) act(() => backend.deleteExecComment(c.id)); }}>지우기</button>}
                          </div>
                          <div className="exec-text">{c.body}</div>
                        </div>
                      </div>
                    ))}
                    <CommentBox onSend={body => act(() => backend.addExecComment(i.id, body))} />
                  </div>
                  <div className="row exec-actions">
                    {t && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onEdit(t)}>원래 업무 보기</button>}
                    <span className="spacer" />
                    {i.kind === 'task' ? (
                      canWrite && <button type="button" className="btn btn-sm btn-danger" onClick={() => {
                        if (confirm('이 업무의 공유를 해제할까요?\n원래 업무는 그대로 남고, 대표님 공유 목록에서만 빠집니다.')) act(() => backend.deleteExecItem(i.id), '공유를 해제했습니다');
                      }}>공유 해제</button>
                    ) : canWrite && <>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing({ id: i.id, kind: i.kind as ExecItemInput['kind'], title: i.title, body: i.body, url: i.url, assignee_id: i.assignee_id, due_date: i.due_date })}>고치기</button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => { if (confirm(`「${i.title}」을(를) 지울까요?`)) act(() => backend.deleteExecItem(i.id), '지웠습니다'); }}>지우기</button>
                    </>}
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
      {picking && (
        <TaskPicker views={views} shared={sharedTaskIds} onClose={() => setPicking(false)}
          onPick={async list => {
            if (await act(() => backend.exposeTasks(list.map(t => ({ id: t.id, title: t.title }))), `✓ 팀 업무 ${list.length}건을 공유했습니다`)) {
              setPicking(false); setFilter('task');
            }
          }} />
      )}
    </div>
  );
}

function FilesBox({ files, meId, profileName, canUpload, isFresh, onUpload, onOpen, onDelete }: {
  files: ExecFile[]; meId?: string; profileName: (id: string | null) => string; canUpload: boolean; isFresh: (f: ExecFile) => boolean;
  onUpload: (list: File[]) => Promise<void>; onOpen: (f: ExecFile) => void; onDelete: (f: ExecFile) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const upload = async (list: File[]) => {
    if (!list.length || busy) return;
    setBusy(true);
    try { await onUpload(list); } finally { setBusy(false); }
  };
  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');
  return (
    <div className="exec-files">
      {files.map(f => (
        <div key={f.id} className="exec-file">
          <button type="button" className="exec-fname" onClick={() => onOpen(f)} title="받기">{Icon.download}<span>{f.name}</span></button>
          <span className="small muted">{sizeText(f.size)} · {profileName(f.uploaded_by)} {md(f.created_at)}</span>
          {isFresh(f) && <span className="exec-new sm">새 파일</span>}
          {/* 지우기는 올린 분만 (DB 에서도 올린 분만 지울 수 있다) */}
          {f.uploaded_by === meId && <button type="button" className="btn btn-sm btn-danger exec-fdel" onClick={() => onDelete(f)}>삭제</button>}
        </div>
      ))}
      {canUpload && (
        // 파일을 끌어다 놓거나 「파일 고르기」로 첨부 (2026-12-31 팀장님 요청)
        <div className={`exec-drop${over ? ' over' : ''}${busy ? ' busy' : ''}`}
          onDragEnter={e => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
          onDragOver={e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
          onDrop={e => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); upload([...e.dataTransfer.files]); }}>
          <input ref={input} type="file" multiple hidden onChange={e => {
            const list = [...(e.target.files || [])];
            e.target.value = '';
            upload(list);
          }} />
          <span className="exec-drop-icon">{Icon.upload}</span>
          <span className="exec-drop-text">
            {busy ? '올리는 중…' : over ? '여기에 놓으면 첨부됩니다' : <><span className="exec-drop-hint">파일을 여기로 끌어다 놓거나 </span><button type="button" className="exec-drop-pick" disabled={busy} onClick={() => input.current?.click()}>파일 고르기</button></>}
          </span>
          <span className="small muted">한 파일 20MB 까지</span>
        </div>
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
      <AutoTextarea value={text} onChange={setText} minRows={1} placeholder="댓글 남기기" />
      <button type="button" className="btn btn-sm btn-primary" disabled={!text.trim() || busy} onClick={send}>남기기</button>
    </div>
  );
}

/** 팀 업무 고르기 (실장님): 팀원별 업무에 있는 업무 중에서 */
function TaskPicker({ views, shared, onClose, onPick }: {
  views: TaskView[]; shared: Set<string>; onClose: () => void; onPick: (list: TaskView[]) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'open' | 'all'>('open');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const LIMIT = 150;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = views
    .filter(t => scope === 'all' || t.status !== '완료')
    .filter(t => !words.length || words.every(w => `${t.mainTitle} ${t.title} ${t.member} ${t.note}`.toLowerCase().includes(w)))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const picked = views.filter(t => sel.has(t.id));
  return (
    <Modal wide title="팀 업무 가져오기" onClose={onClose} actions={<>
      <span className="small muted" style={{ marginRight: 'auto' }}>{sel.size ? `${sel.size}건 선택` : '공유할 업무를 고르세요'}</span>
      <button className="btn" onClick={onClose}>취소</button>
      <button className="btn btn-primary" disabled={!sel.size || busy} onClick={async () => { setBusy(true); await onPick(picked); setBusy(false); }}>
        {busy ? '공유 중…' : sel.size ? `${sel.size}건 공유` : '공유'}
      </button>
    </>}>
      <div className="small muted" style={{ marginBottom: 10 }}>고른 업무는 대표님과 두 분만 보는 공유 목록에 올라갑니다. 업무 내용은 원래 자리에서 그대로 관리됩니다.</div>
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="search" style={{ flex: 1, minWidth: 180 }}>{Icon.search}<input className="input" placeholder="업무·담당자 검색" value={q} onChange={e => setQ(e.target.value)} autoFocus /></div>
        <Seg value={scope} onChange={setScope} options={[['open', '진행 중·예정'], ['all', '완료 포함']]} />
      </div>
      <div className="exec-pick">
        {list.length === 0 && <div className="empty">찾는 업무가 없습니다</div>}
        {list.slice(0, LIMIT).map(t => {
          const done = shared.has(t.id);
          return (
            <label key={t.id} className={`exec-pick-row${done ? ' disabled' : ''}`}>
              <input type="checkbox" disabled={done} checked={done || sel.has(t.id)} onChange={() => toggle(t.id)} />
              <div className="exec-main">
                <div className="exec-title">{taskName(t)}</div>
                <div className="exec-meta">
                  <span>{t.member || '담당 없음'}</span>
                  <StatusBadge s={t.status} />
                  {t.end_date && <span>마감 {mdDate(t.end_date)}</span>}
                  {done && <span className="exec-ccount">이미 공유함</span>}
                </div>
              </div>
            </label>
          );
        })}
        {list.length > LIMIT && <div className="small muted" style={{ padding: 8 }}>{list.length - LIMIT}건 더 있습니다. 검색으로 좁혀 주세요.</div>}
      </div>
    </Modal>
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
        <div className="hint">파일은 저장한 뒤 글을 펼쳐 「파일 첨부」로 올릴 수 있습니다.</div>
      </div>
    </Modal>
  );
}
