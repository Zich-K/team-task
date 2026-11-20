import { useState } from 'react';
import { useApp } from '../lib/store';
import type { TaskRequest, TaskView } from '../lib/types';
import { Avatar, Modal, Seg } from './ui';

/**
 * 확인 요청 (2026-11 — MDD '확인 요청'을 업무관리에 맞게).
 * 팀장이 팀원 업무에 요청을 걸면 → 팀원 [확인] → 일을 마치면 [완료 보고](한 줄 메모, 업무는 '완료').
 * 조회 권한(대표)은 요청을 보내지도 받지도 않는다.
 */

export type RequestState = 'new' | 'acked' | 'done';
export const stateOf = (q: TaskRequest): RequestState => (q.done_at ? 'done' : q.acked_at ? 'acked' : 'new');
const STATE_LABEL: Record<RequestState, string> = { new: '확인 전', acked: '확인함', done: '완료 보고' };

/** '11/20' (한국 시간) */
const md = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

/** 목록 줄에 붙는 작은 표시 (끝난 요청은 표시하지 않음) */
export function RequestTag({ taskId }: { taskId: string }) {
  const { requestOf } = useApp();
  const q = requestOf(taskId);
  if (!q || q.done_at) return null;
  const s = stateOf(q);
  return <span className={`req-tag req-${s}`} title={`확인 요청 · ${STATE_LABEL[s]}`}>요청 · {STATE_LABEL[s]}</span>;
}

/** 업무 창 안: 요청 진행 상황 + 할 수 있는 버튼 */
export function RequestPanel({ t, onDone }: { t: TaskView; onDone?: () => void }) {
  const { requestOf, me, isLead, profileName, ackRequest, cancelRequest } = useApp();
  const [reporting, setReporting] = useState(false);
  const q = requestOf(t.id);
  if (!q) return null;
  const s = stateOf(q);
  const mine = t.assignee_id === me?.id;
  return (
    <div className={`req-panel req-${s}`}>
      <div className="req-steps">
        <span className="req-step on">요청 <b>{profileName(q.requested_by)}</b> {md(q.requested_at)}</span>
        <span className="req-arrow">→</span>
        <span className={`req-step${q.acked_at ? ' on' : ''}`}>확인 {q.acked_at ? md(q.acked_at) : '전'}</span>
        <span className="req-arrow">→</span>
        <span className={`req-step${q.done_at ? ' on' : ''}`}>완료 보고 {q.done_at ? md(q.done_at) : '전'}</span>
      </div>
      {q.done_note && <div className="req-note">“{q.done_note}”</div>}
      {(mine && s !== 'done') || (isLead && s !== 'done') ? (
        <div className="req-actions">
          {mine && s === 'new' && <button type="button" className="btn btn-sm btn-primary" onClick={() => ackRequest(t.id)}>확인</button>}
          {mine && <button type="button" className="btn btn-sm" onClick={() => setReporting(true)}>완료 보고</button>}
          {isLead && !mine && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { if (confirm('확인 요청을 취소할까요? (업무는 그대로 남습니다)')) cancelRequest(t.id); }}>요청 취소</button>}
        </div>
      ) : null}
      {reporting && <DoneReport t={t} onClose={() => setReporting(false)} onDone={onDone} />}
    </div>
  );
}

/** 완료 보고: 한 줄 메모 (비워도 됨) → 업무 '완료' + 요청한 팀장에게 알림 */
export function DoneReport({ t, onClose, onDone }: { t: TaskView; onClose: () => void; onDone?: () => void }) {
  const { reportDone, requestOf, profileName } = useApp();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const q = requestOf(t.id);
  const submit = async () => {
    setBusy(true);
    try { await reportDone(t.id, note); onClose(); onDone?.(); } catch { setBusy(false); }
  };
  return (
    <Modal title="완료 보고" onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>취소</button>
      <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? '보내는 중…' : '완료 보고'}</button>
    </>}>
      <div className="small muted" style={{ marginBottom: 10 }}>
        「{t.sub_title || t.title}」을(를) <b>완료</b>로 바꾸고{q ? ` ${profileName(q.requested_by)} 님에게` : ''} 알립니다.
      </div>
      <div className="field">
        <label>완료 메모 (선택)</label>
        <input className="input" value={note} maxLength={500} autoFocus placeholder="예: 자료 회신 받아 반영 완료"
          onChange={e => setNote(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit(); }} />
      </div>
    </Modal>
  );
}

/** 대시보드 카드: 팀원은 받은 요청, 팀장은 보낸 요청 (없으면 카드 자체를 숨김) */
export function RequestsCard({ onEdit }: { onEdit: (t: TaskView) => void }) {
  const { data, views, me, isLead, canWrite, profileName, ackRequest } = useApp();
  const [reportFor, setReportFor] = useState<TaskView | null>(null);
  const [tab, setTab] = useState<'recv' | 'sent'>('recv');
  if (!canWrite || !me) return null;
  const byId = new Map(views.map(v => [v.id, v]));
  const weekAgo = Date.now() - 7 * 86400000;
  // 끝난 요청은 최근 7일 것만
  const live = (q: TaskRequest) => byId.has(q.task_id) && (!q.done_at || new Date(q.done_at).getTime() >= weekAgo);
  const recv = data.requests.filter(q => live(q) && byId.get(q.task_id)!.assignee_id === me.id);
  const sent = data.requests.filter(q => live(q) && q.requested_by === me.id);
  if (!recv.length && !sent.length) return null;
  const which = isLead && sent.length && (tab === 'sent' || !recv.length) ? 'sent' : 'recv';
  const list = (which === 'sent' ? sent : recv)
    .sort((a, b) => Number(!!a.done_at) - Number(!!b.done_at) || Number(!!a.acked_at) - Number(!!b.acked_at) || a.requested_at.localeCompare(b.requested_at));
  const count = (l: TaskRequest[], s: RequestState) => l.filter(q => stateOf(q) === s).length;
  const color = (id: string | null) => data.profiles.find(p => p.id === id)?.color;

  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <div className="card-head" style={{ flexWrap: 'wrap' }}>
        <span className="card-title">확인 요청</span>
        <span className="card-sub">
          {which === 'sent'
            ? `확인 전 ${count(sent, 'new')} · 확인함 ${count(sent, 'acked')} · 최근 완료 보고 ${count(sent, 'done')}`
            : `확인 전 ${count(recv, 'new')} · 진행 중 ${count(recv, 'acked')}`}
        </span>
        <span className="spacer" />
        {isLead && recv.length > 0 && sent.length > 0 && (
          <Seg value={which} onChange={setTab} options={[['sent', `보낸 요청 ${sent.filter(q => !q.done_at).length}`], ['recv', `받은 요청 ${recv.filter(q => !q.done_at).length}`]]} />
        )}
      </div>
      <div className="attn-list">
        {list.map(q => {
          const t = byId.get(q.task_id)!;
          const s = stateOf(q);
          const other = which === 'sent' ? t.assignee_id : q.requested_by;
          const waited = !q.acked_at && !q.done_at ? daysSince(q.requested_at) : 0;
          return (
            <div key={q.task_id} className="attn-row" onClick={() => onEdit(t)}>
              <Avatar name={profileName(other)} color={color(other)} />
              <div className="attn-main">
                <div className="attn-t">{t.sub_title || t.title}</div>
                <div className="small muted">
                  {which === 'sent' ? `${profileName(t.assignee_id)} · ` : `${profileName(q.requested_by)} 요청 · `}{md(q.requested_at)}
                  {t.end_date ? ` · 마감 ${t.end_date.slice(5).replace('-', '/')}` : ''}
                  {q.done_note ? ` · “${q.done_note}”` : ''}
                </div>
              </div>
              {waited >= 2 && <span className="dday late">{waited}일째</span>}
              <span className={`req-tag req-${s}`}>{STATE_LABEL[s]}</span>
              {which === 'recv' && s !== 'done' && (
                <span className="req-row-btns" onClick={e => e.stopPropagation()}>
                  {s === 'new' && <button type="button" className="btn btn-sm btn-primary" onClick={() => ackRequest(t.id)}>확인</button>}
                  <button type="button" className="btn btn-sm" onClick={() => setReportFor(t)}>완료 보고</button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {reportFor && <DoneReport t={reportFor} onClose={() => setReportFor(null)} />}
    </div>
  );
}
