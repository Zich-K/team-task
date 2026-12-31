import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../lib/store';
import { STATUSES, type ExecRole, type Status, type TaskView } from '../lib/types';
import { normTitle, similarity } from '../lib/logic';
import { Modal, StatusBadge } from './ui';
import { RequestPanel } from './Requests';

export interface TaskDraft {
  task?: TaskView;
  /** 새 업무 기본값 */
  mainTitle?: string;
  assigneeId?: string;
}

export function TaskModal({ draft, onClose }: { draft: TaskDraft; onClose: () => void }) {
  const { canWrite } = useApp();
  if (canWrite) return <TaskEditor draft={draft} onClose={onClose} />;
  return draft.task ? <TaskReadOnly t={draft.task} onClose={onClose} /> : null;
}

/** 조회 권한: 업무 내용만 보여 준다 */
function TaskReadOnly({ t, onClose }: { t: TaskView; onClose: () => void }) {
  const { data } = useApp();
  const k = data.kpis.find(x => x.id === t.kpi_id);
  const rows: [string, ReactNode][] = [
    ['메인 업무', t.mainTitle],
    ['서브 업무', t.sub_title || '-'],
    ['담당자', t.member || '-'],
    ['상태', <StatusBadge s={t.status} />],
    ['기간', `${t.start_date || '-'} ~ ${t.end_date || '-'}`],
    ['연결 KPI', k ? `${k.id} ${k.title}` : '일상 업무 (KPI 없음)'],
    ['비고', t.note || '-'],
  ];
  return (
    <Modal title="업무 내용" onClose={onClose} actions={<button className="btn" onClick={onClose}>닫기</button>}>
      <div className="mt-meta">
        {rows.map(([l, v]) => <Fragment key={l}><span className="muted">{l}</span><span style={{ whiteSpace: 'pre-wrap' }}>{v}</span></Fragment>)}
      </div>
    </Modal>
  );
}

// ── 실장·대표 공유: 쓰기 권한(명단의 can_write)이 있는 분의 업무 창에만 보이는 공유 버튼 (2026-12-31 팀장님 요청) ──
const SHOW_EXEC = import.meta.env.VITE_DW !== '1';
let execRoleOnce: Promise<ExecRole> | null = null; // 화면을 새로 열 때까지 한 번만 묻는다

function ExecShareButton({ t }: { t: TaskView }) {
  const { backend, toast } = useApp();
  const [ready, setReady] = useState(false);
  const [itemId, setItemId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!SHOW_EXEC) return;
    let alive = true;
    if (!execRoleOnce) execRoleOnce = backend.execAccess().catch(() => null);
    execRoleOnce.then(async role => {
      if (!alive || role !== 'write') return;
      const id = await backend.execSharedItemId(t.id).catch(() => null);
      if (alive) { setItemId(id); setReady(true); }
    });
    return () => { alive = false; };
  }, [backend, t.id]);
  if (!ready) return null;
  const toggle = async () => {
    if (itemId && !confirm('경영기획TASK 공유를 해제할까요?\n이 업무에 붙은 파일·댓글도 공유 목록에서 사라집니다. (원래 업무는 그대로)')) return;
    setBusy(true);
    try {
      if (itemId) {
        await backend.deleteExecItem(itemId);
        setItemId(null);
        toast('공유를 해제했습니다');
      } else {
        await backend.exposeTasks([{ id: t.id, title: t.title }]);
        setItemId(await backend.execSharedItemId(t.id));
        toast('✓ 경영기획TASK에 공유했습니다 — 파일·댓글은 「경영기획TASK」 메뉴에서');
      }
    } catch (e: any) { toast('공유 실패: ' + (e?.message || e)); }
    setBusy(false);
  };
  return (
    <button type="button" className="btn" onClick={toggle} disabled={busy}
      style={itemId ? { color: 'var(--accent)', borderColor: 'var(--accent)' } : undefined}
      title={itemId ? '누르면 공유를 해제합니다' : '실장님·대표님만 보는 공유 메뉴에 이 업무를 올립니다'}>
      {itemId ? '✓ 경영기획TASK 공유됨' : '경영기획TASK에 공유'}
    </button>
  );
}

function TaskEditor({ draft, onClose }: { draft: TaskDraft; onClose: () => void }) {
  const { data, views, me, isLead, saveTask, ensureGroup, deleteTask, approvedKpis, kpisOf, setGroupKpi, requestOf } = useApp();
  const t = draft.task;
  const req = t ? requestOf(t.id) : undefined;
  const [askConfirm, setAskConfirm] = useState(false);
  const [mainTitle, setMainTitle] = useState(t?.mainTitle ?? draft.mainTitle ?? '');
  const [sub, setSub] = useState(t?.sub_title ?? '');
  const [assignee, setAssignee] = useState(t?.assignee_id ?? draft.assigneeId ?? me?.id ?? data.profiles[0]?.id ?? '');
  const [status, setStatus] = useState<Status>(t?.status ?? '예정');
  const [start, setStart] = useState(t?.start_date ?? '');
  const [end, setEnd] = useState(t?.end_date ?? '');
  const [note, setNote] = useState(t?.note ?? '');
  const [kpi, setKpi] = useState(t?.kpi_id ?? '');
  const [kpiTouched, setKpiTouched] = useState(!!t);
  const [applyGroup, setApplyGroup] = useState<boolean | null>(null);
  const [priority, setPriority] = useState(String(t?.priority ?? 2));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // 자동완성 추천은 담당자 본인의 업무에서만 (메인 업무명·서브 업무명 모두)
  const ownTasks = useMemo(() => views.filter(v => v.assignee_id === assignee), [views, assignee]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    ownTasks.forEach(v => m.set(v.group_id, (m.get(v.group_id) || 0) + 1));
    return m;
  }, [ownTasks]);

  const key = normTitle(mainTitle);
  const exact = data.groups.find(g => g.norm_key === key);
  const suggestions = useMemo(() => {
    const q = mainTitle.trim();
    const own = data.groups.filter(g => counts.has(g.id));
    const list = own.map(g => ({ g, s: q ? Math.max(similarity(q, g.title), g.norm_key.includes(normTitle(q)) ? 0.9 : 0) : 0.5 }));
    return list.filter(x => !q || x.s >= 0.35).sort((a, b) => b.s - a.s || (counts.get(b.g.id) || 0) - (counts.get(a.g.id) || 0)).slice(0, 8);
  }, [mainTitle, data.groups, counts]);
  const subSuggestions = useMemo(() => {
    const pool = exact ? ownTasks.filter(v => v.group_id === exact.id) : ownTasks;
    return [...new Set([...pool].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(v => v.sub_title).filter(Boolean))].slice(0, 30);
  }, [ownTasks, exact]);
  // KPI 는 담당자에게 배정된 것만 고를 수 있다
  const myKpis = kpisOf(assignee);
  // 새 업무: 메인 업무를 고르면 그 메인 업무의 기본 KPI 를 따라간다 (직접 바꾸기 전까지, 담당자의 KPI 일 때만)
  const groupKpi = exact?.kpi_id || '';
  const groupKpiUsable = !!groupKpi && myKpis.has(groupKpi);
  useEffect(() => { if (!kpiTouched) setKpi(groupKpiUsable ? groupKpi : ''); }, [groupKpi, groupKpiUsable, kpiTouched]);
  // 담당자를 바꿨는데 고른 KPI 가 새 담당자의 KPI 가 아니면 비운다 (원래 연결돼 있던 KPI 는 유지)
  useEffect(() => {
    setKpi(k => (k && !myKpis.has(k) && k !== (t?.kpi_id || '') ? '' : k));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignee]);
  const offerGroup = !!kpi && kpi !== groupKpi;
  // 기본은: 묶음에 기본 KPI 가 없고, 새 업무이거나 이번에 KPI 를 바꾼 경우에만 체크 (단순 수정은 묶음에 영향 없음)
  const applyToGroup = offerGroup && (applyGroup ?? (!groupKpi && (!t || kpi !== (t.kpi_id || ''))));
  const kpiLabel = (id: string) => { const k = data.kpis.find(x => x.id === id); return k ? `${k.id} ${k.title}` : id; };

  const similar = !exact && mainTitle.trim()
    ? data.groups.filter(g => similarity(mainTitle, g.title) >= 0.75).slice(0, 3) : [];

  // 담당자의 KPI 만, 번호 순서(K1, K2 …)로. 이미 다른 KPI 가 연결된 업무를 고칠 때는 그 KPI 도 함께 보여 준다
  const kpiOptions = approvedKpis.filter(k => myKpis.has(k.id) || k.id === (t?.kpi_id || '')).sort((a, b) => a.sort_order - b.sort_order);
  // 확인 요청: 팀장이, 다른 사람이 담당인 업무에, 진행 중인 요청이 없을 때
  const canAsk = isLead && !!assignee && assignee !== me?.id && (!req || !!req.done_at);

  async function save() {
    if (!mainTitle.trim()) { setErr('메인 업무명을 입력해주세요'); return; }
    if (start && end && end < start) { setErr('마감일이 시작일보다 빠릅니다'); return; }
    setBusy(true);
    try {
      const group_id = exact ? exact.id : await ensureGroup(mainTitle);
      await saveTask({
        id: t?.id, group_id, sub_title: sub.trim(), title: sub.trim() || mainTitle.trim(),
        assignee_id: assignee || null, status, start_date: start || null, end_date: end || null,
        note: note.trim(), kpi_id: kpi || null, priority: Number(priority) || null,
      }, { request: canAsk && askConfirm });
      if (applyToGroup) await setGroupKpi(group_id, kpi, true);
      onClose();
    } catch { setBusy(false); }
  }

  async function remove() {
    if (!t || !confirm(`"${t.sub_title || t.title}" 업무를 삭제하시겠습니까?`)) return;
    await deleteTask(t.id);
    onClose();
  }

  return (
    <Modal title={t ? '업무 수정' : '업무 추가'} onClose={onClose}
      actions={<>
        {t && <div style={{ marginRight: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-danger" onClick={remove}>삭제</button>
          <ExecShareButton t={t} />
        </div>}
        <button className="btn" onClick={onClose}>취소</button>
        <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
      </>}>
      <div className="field combo">
        <label>메인 업무명</label>
        <input className="input" value={mainTitle} placeholder="예: 월간 손익마감 (기존 이름에서 고르면 같은 묶음으로 들어갑니다)"
          onChange={e => { setMainTitle(e.target.value); setOpen(true); setErr(''); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} autoFocus={!t && !draft.mainTitle} />
        {open && suggestions.length > 0 && (
          <div className="combo-list">
            {suggestions.map(({ g }) => (
              <div key={g.id} className={`combo-item${exact?.id === g.id ? ' on' : ''}`} onMouseDown={() => { setMainTitle(g.title); setOpen(false); }}>
                <span>{g.title}</span><span className="cnt">{counts.get(g.id) || 0}건</span>
              </div>
            ))}
          </div>
        )}
        {exact && exact.title !== mainTitle.trim() && <div className="hint">기존 묶음 「{exact.title}」에 들어갑니다 (띄어쓰기 차이는 같은 업무로 봅니다)</div>}
        {!exact && mainTitle.trim() && <div className="hint">새 메인 업무로 만들어집니다</div>}
        {similar.length > 0 && <div className="warn">비슷한 이름이 이미 있어요: {similar.map(g => `「${g.title}」`).join(', ')} — 같은 업무라면 목록에서 골라주세요</div>}
      </div>
      <div className="field">
        <label>서브 업무명</label>
        <input className="input" value={sub} onChange={e => setSub(e.target.value)} placeholder="예: A법인 손익마감 진행" list="tm-subs" autoFocus={!t && !!draft.mainTitle} />
        <datalist id="tm-subs">{subSuggestions.map(s => <option key={s} value={s} />)}</datalist>
      </div>
      <div className="grid-2">
        <div className="field">
          <label>담당자</label>
          <select className="select" value={assignee} onChange={e => setAssignee(e.target.value)}>
            {data.profiles.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>상태</label>
          <select className="select" value={status} onChange={e => setStatus(e.target.value as Status)}>
            {STATUSES.map(s => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="field">
          <label>시작일</label>
          <input className="input" type="date" value={start ?? ''} onChange={e => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label>마감일</label>
          <input className="input" type="date" value={end ?? ''} onChange={e => setEnd(e.target.value)} />
        </div>
      </div>
      <div className="grid-2">
        <div className="field">
          <label>연결 KPI</label>
          <select className="select" value={kpi} onChange={e => { setKpi(e.target.value); setKpiTouched(true); }}>
            <option value="">일상 업무 (KPI 없음)</option>
            {kpiOptions.map(k => <option key={k.id} value={k.id}>{k.id} {k.title}{myKpis.has(k.id) ? '' : ' (담당 아님)'}</option>)}
          </select>
          <div className="hint">
            {kpiOptions.length === 0
              ? '담당자에게 배정된 KPI 가 없습니다 (내 KPI 에서 담당자로 지정하면 선택할 수 있습니다)'
              : groupKpiUsable
                ? (kpi === groupKpi ? `메인 업무 기본 KPI를 따릅니다` : `메인 업무 기본: ${kpiLabel(groupKpi)} — 이 업무만 다르게 지정`)
                : '담당자에게 배정된 KPI 만 보입니다'}
          </div>
        </div>
        <div className="field">
          <label>우선순위</label>
          <select className="select" value={priority} onChange={e => setPriority(e.target.value)}>
            <option value="1">① 높음</option><option value="2">② 보통</option><option value="3">③ 낮음</option>
          </select>
        </div>
      </div>
      {offerGroup && mainTitle.trim() && (
        <label className="row small" style={{ gap: 6, margin: '-4px 0 12px', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={applyToGroup} onChange={e => setApplyGroup(e.target.checked)} />
          「{exact?.title || mainTitle.trim()}」의 기본 KPI로 지정 (KPI가 비어 있는 같은 묶음 업무에도 적용)
        </label>
      )}
      <div className="field">
        <label>비고</label>
        <textarea className="textarea" value={note} onChange={e => setNote(e.target.value)} placeholder="메모를 입력하세요" />
      </div>
      {t && req && <RequestPanel t={t} onDone={onClose} />}
      {canAsk && (
        <label className="row small req-ask">
          <input type="checkbox" checked={askConfirm} onChange={e => setAskConfirm(e.target.checked)} />
          <span><b>확인 요청 보내기</b> — {data.profiles.find(p => p.id === assignee)?.name || '담당자'} 님이 [확인]·[완료 보고]를 누르게 하고, 메일로 알립니다</span>
        </label>
      )}
      {err && <div className="err">{err}</div>}
    </Modal>
  );
}
