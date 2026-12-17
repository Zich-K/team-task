import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppData, Profile, Task, TaskView, ReportSettings, Kpi, KpiReview, Meeting, MeetingItem, TaskRequest, QuickLink } from './types';
import type { Backend, TaskInput } from './backend';
import { toISODate, toViews } from './logic';

interface Ctx {
  backend: Backend;
  /** data.profiles 는 팀원(관리·작성 권한)만. 조회 권한(대표 등)은 담당자·참석자·통계에 나오지 않는다 */
  data: AppData;
  /** 조회 권한까지 포함한 전체 명단 (관리 > 팀원 화면용) */
  allProfiles: Profile[];
  views: TaskView[];
  me: Profile | null;
  /** 현재 활동 중인 팀원 (비활성 팀원은 목록·선택에서 빠지고, 지난 기록에는 이름이 남는다) */
  people: Profile[];
  isLead: boolean;
  /** 조회 권한이 아니면 true — 저장·추가·수정 버튼을 보일지 */
  canWrite: boolean;
  holidays: Set<string>;
  profileName: (id: string | null) => string;
  reload: () => Promise<void>;
  /** quiet: 우선순위·메모처럼 바로 반영하고 알림 없이 저장. request: 저장하면서 담당자에게 확인 요청(팀장) */
  saveTask: (t: TaskInput, opts?: { quiet?: boolean; request?: boolean }) => Promise<void>;
  /** 그 업무에 걸린 확인 요청 */
  requestOf: (taskId: string) => TaskRequest | undefined;
  cancelRequest: (taskId: string) => Promise<void>;
  ackRequest: (taskId: string) => Promise<void>;
  reportDone: (taskId: string, note: string) => Promise<void>;
  /** 메인 업무 이름으로 묶음을 찾거나 새로 만든다 */
  ensureGroup: (title: string) => Promise<string>;
  deleteTask: (id: string) => Promise<void>;
  saveReportSettings: (s: ReportSettings) => Promise<void>;
  saveQuickLinks: (links: QuickLink[]) => Promise<void>;
  saveKpi: (k: Kpi, owners: string[]) => Promise<void>;
  /** 승인된 KPI 만 (업무 연결·성과·평가에 사용) */
  approvedKpis: Kpi[];
  /** 그 사람에게 배정된(담당) 승인 KPI id 들 */
  kpisOf: (profileId: string | null | undefined) => Set<string>;
  /** KPI 삭제 (기록은 남기고 목록·선택에서 뺌) */
  deleteKpi: (id: string) => Promise<void>;
  saveMyKpi: (k: Partial<Kpi> & { title: string }, ok?: string) => Promise<void>;
  decideKpi: (id: string, status: 'approved' | 'rejected', comment: string) => Promise<void>;
  saveReview: (r: KpiReview) => Promise<void>;
  setGroupKpi: (groupId: string, kpiId: string | null, fillEmpty: boolean) => Promise<void>;
  /** 회의록 저장. 담당자가 정해진 할 일은 업무로 등록(또는 이미 등록된 업무를 고침)한다. 저장된 회의록 id 반환 */
  saveMeeting: (m: Partial<Meeting> & { title: string }, items: MeetingItem[], opts?: { draft?: boolean; quiet?: boolean }) => Promise<string>;
  deleteMeeting: (id: string) => Promise<void>;
  linkTasks: (taskIds: string[], kpiId: string) => Promise<void>;
  toast: (msg: string) => void;
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider 밖에서 사용됨');
  return c;
};

export function AppProvider({ backend, initial, me, children, onToast }: {
  backend: Backend; initial: AppData; me: Profile | null; children: ReactNode; onToast: (m: string) => void;
}) {
  const [raw, setData] = useState(initial);
  useEffect(() => setData(initial), [initial]);
  const data = useMemo(() => ({ ...raw, profiles: raw.profiles.filter(p => p.role !== 'viewer') }), [raw]);

  const views = useMemo(() => toViews(data.tasks, data.groups, data.profiles), [data]);
  const holidays = useMemo(() => new Set(data.holidays), [data.holidays]);
  const requestByTask = useMemo(() => new Map((raw.requests || []).map(q => [q.task_id, q])), [raw.requests]);
  const profileName = useCallback((id: string | null) => raw.profiles.find(p => p.id === id)?.name || '', [raw.profiles]);

  // 여러 번 겹쳐 읽을 때는 가장 나중에 시작한 것만 화면에 반영한다 (먼저 시작한 느린 응답이 최신 내용을 덮지 않게)
  const loadSeq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++loadSeq.current;
    const next = await backend.loadAll();
    if (n === loadSeq.current) setData(next);
  }, [backend]);
  /** 저장 뒤 화면 새로 읽기. 읽기만 실패한 것은 저장 실패가 아니다 — false 를 돌려주고 호출한 쪽이 안내한다 */
  const reloadSoft = useCallback(async () => {
    try { await reload(); return true; } catch { return false; }
  }, [reload]);
  const STALE = ' · 화면을 새로 읽지 못했습니다. 새로고침해 주세요';

  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
    } catch (e: any) {
      onToast('저장 실패: ' + (e?.message || e));
      throw e;
    }
    // 저장은 끝났다. 여기서 실패로 알리면 다시 눌러 같은 내용이 두 번 들어간다
    const fresh = await reloadSoft();
    if (!fresh) onToast((ok || '✓ 저장되었습니다') + STALE);
    else if (ok) onToast(ok);
  }, [reloadSoft, onToast]);

  const ensureGroup = useCallback(async (title: string) => {
    const g = await backend.createGroup(title);
    setData(d => (d.groups.some(x => x.id === g.id) ? d : { ...d, groups: [...d.groups, g] }));
    return g.id;
  }, [backend]);

  // 그 사람에게 배정된(담당) 승인 KPI 인지
  const owns = (pid: string | null | undefined, kpiId: string | null | undefined) => !!pid && !!kpiId
    && data.kpiOwners.some(o => o.profile_id === pid && o.kpi_id === kpiId)
    && data.kpis.some(k => k.id === kpiId && k.status === 'approved' && k.active);

  const value: Ctx = {
    backend, data, allProfiles: raw.profiles, views, me, holidays, profileName, reload, ensureGroup,
    isLead: me?.role === 'lead',
    canWrite: me?.role !== 'viewer',
    people: data.profiles.filter(p => p.active),
    saveTask: async (t, opts) => {
      // 바로 반영해 두고, 저장에 실패하면 원래 값으로 되돌린다
      const before = t.id ? raw.tasks.find(x => x.id === t.id) : undefined;
      if (t.id) setData(d => ({ ...d, tasks: d.tasks.map(x => (x.id === t.id ? { ...x, ...t } : x)) }));
      try {
        // 확인 요청만 실패하면 업무 저장은 실패로 알리지 않는다 (다시 누르면 같은 업무가 또 생기므로)
        let reqErr = '';
        await run(async () => {
          const saved = await backend.saveTask(t);
          if (opts?.request && me) {
            try { await backend.createRequest(saved.id, me.id); } catch (e: any) { reqErr = e?.message || String(e); }
          }
        }, opts?.quiet || opts?.request ? undefined : '✓ 저장되었습니다');
        if (opts?.request) onToast(reqErr ? '업무는 저장했지만 확인 요청을 보내지 못했습니다: ' + reqErr : '✓ 저장하고 확인 요청을 보냈습니다');
      } catch (e) {
        if (before) setData(d => ({ ...d, tasks: d.tasks.map(x => (x.id === before.id ? before : x)) }));
        throw e;
      }
    },
    requestOf: id => requestByTask.get(id),
    cancelRequest: id => run(() => backend.cancelRequest(id), '확인 요청을 취소했습니다'),
    ackRequest: id => run(() => backend.ackRequest(id), '✓ 확인했습니다'),
    reportDone: (id, note) => run(() => backend.reportDone(id, note), '✓ 완료 보고했습니다'),
    deleteTask: id => run(() => backend.deleteTask(id), '✓ 삭제되었습니다'),
    saveReportSettings: s => run(() => backend.saveReportSettings(s), '✓ 저장되었습니다'),
    saveQuickLinks: links => run(() => backend.saveQuickLinks(links), '✓ 바로가기를 저장했습니다'),
    saveKpi: (k, o) => run(() => backend.saveKpi(k, o), '✓ 저장되었습니다'),
    approvedKpis: data.kpis.filter(k => k.status === 'approved' && k.active),
    kpisOf: pid => new Set(data.kpiOwners.filter(o => o.profile_id === pid).map(o => o.kpi_id)
      .filter(id => data.kpis.some(k => k.id === id && k.status === 'approved' && k.active))),
    deleteKpi: id => run(() => backend.deleteKpi(id, me?.role === 'lead'), 'KPI 를 삭제했습니다'),
    saveMyKpi: (k, ok) => run(() => backend.saveMyKpi(k, me!.id, me?.role === 'lead'), ok || '✓ 저장되었습니다'),
    decideKpi: (id, s, c) => run(() => backend.decideKpi(id, s, c), s === 'approved' ? '✓ 승인했습니다' : '반려했습니다'),
    saveReview: r => run(() => backend.saveReview(r), '✓ 실적을 저장했습니다'),
    saveMeeting: async (m, items, opts) => {
      // 임시 저장: 회의록·할 일만 보관하고 업무 등록은 하지 않는다
      if (opts?.draft) {
        let draftId: string;
        try {
          draftId = await backend.upsertMeeting({ ...m, status: 'draft' });
          await backend.replaceMeetingItems(draftId, items.filter(i => i.content.trim()).map(i => ({ ...i, content: i.content.trim() })));
        } catch (e: any) {
          if (!opts.quiet) onToast('임시 저장 실패: ' + (e?.message || e));
          throw e;
        }
        const fresh = await reloadSoft();
        if (!opts.quiet) onToast('✓ 임시 저장했습니다 (할 일은 최종 저장 때 업무로 등록됩니다)' + (fresh ? '' : STALE));
        return draftId;
      }
      // 최종 저장. 순서: ① 회의록 내용 → ② 할 일을 업무로 등록 → ③ 할 일 목록 → ④ '저장 완료'로 표시.
      // '저장 완료' 표시(알림 메일이 나가는 시점)를 맨 끝에 둬서, 중간에 실패한 회의록이 완료로 남지 않게 한다.
      const wasFinal = m.status === 'final';
      const clean = items.filter(i => i.content.trim()).map(i => ({ ...i, content: i.content.trim() }));
      const progress: MeetingItem[] = clean.map(i => ({ ...i })); // 업무로 등록되는 대로 task_id 가 채워진다
      let id = m.id as string; // 새 회의록이면 아래 ①에서 정해진다
      let made = 0;
      try {
        id = await backend.upsertMeeting({ ...m, status: wasFinal ? 'final' : 'draft' });
        // 할 일의 메인 업무: 회의록의 메인 업무, 없으면 회의 제목으로 메인 업무를 만든다
        let groupId = m.group_id || null;
        const needTask = clean.some(i => i.assignee_id && !i.task_id);
        if (!groupId && needTask) groupId = (await backend.createGroup(m.title)).id;
        const groupKpi = data.groups.find(g => g.id === groupId)?.kpi_id || null;
        // 시작일은 회의 날짜 (한국 시간 기준 — 오전 9시 전 회의가 전날로 들어가지 않게)
        const day = toISODate(m.meeting_at ? new Date(m.meeting_at) : new Date());
        for (let n = 0; n < clean.length; n++) {
          const it = clean[n];
          if (it.assignee_id && !it.task_id) {
            const t = await backend.saveTask({
              group_id: groupId!, sub_title: it.content, title: it.content, assignee_id: it.assignee_id, status: '예정',
              start_date: day, end_date: it.due_date, kpi_id: owns(it.assignee_id, groupKpi) ? groupKpi : null, priority: 2, note: `회의: ${m.title}`,
            });
            progress[n] = { ...it, task_id: t.id };
            made++;
          } else if (it.task_id) {
            const t = data.tasks.find(x => x.id === it.task_id);
            if (!t) continue;
            // 이번에 회의록에서 실제로 고친 칸만 업무에 반영한다.
            // (업무 쪽에서 따로 바꾼 마감일 등을, 회의록 메모만 고쳐 저장했다고 예전 값으로 되돌리지 않는다)
            const was = it.id ? data.meetingItems.find(x => x.id === it.id) : undefined;
            const patch: Partial<Task> = {};
            const edited = <V,>(before: V | undefined, now: V, inTask: V) => (was ? before !== now : true) && inTask !== now;
            if (edited(was?.content, it.content, t.sub_title)) { patch.sub_title = it.content; patch.title = it.content; }
            if (edited(was?.assignee_id, it.assignee_id, t.assignee_id)) patch.assignee_id = it.assignee_id;
            if (edited(was?.due_date, it.due_date, t.end_date)) patch.end_date = it.due_date;
            if (Object.keys(patch).length) await backend.saveTask({ id: t.id, group_id: t.group_id, ...patch });
          }
        }
        await backend.replaceMeetingItems(id, progress);
        if (!wasFinal) await backend.upsertMeeting({ id, title: m.title, status: 'final' });
      } catch (e: any) {
        // 이미 업무로 등록된 할 일은 회의록에 연결을 남겨 둔다 — 다시 저장할 때 같은 업무가 또 생기지 않게
        if (id && made) { try { await backend.replaceMeetingItems(id, progress); } catch { /* 아래에서 화면에 돌려준다 */ } }
        await reloadSoft();
        onToast('저장 실패: ' + (e?.message || e) + (made ? ` (할 일 ${made}건은 이미 업무로 등록됨 — 다시 저장해도 중복되지 않습니다)` : ''));
        throw Object.assign(e instanceof Error ? e : new Error(String(e?.message || e)), { meetingId: id, items: progress });
      }
      const fresh = await reloadSoft();
      onToast((made ? `✓ 저장했습니다 · 할 일 ${made}건을 업무로 등록` : '✓ 저장했습니다') + (fresh ? '' : STALE));
      return id;
    },
    deleteMeeting: id => run(() => backend.deleteMeeting(id), '회의록을 삭제했습니다 (등록된 업무는 그대로 남습니다)'),
    // 비어 있는 업무 채우기는 그 KPI 의 담당자 업무에만
    setGroupKpi: (g, k, fill) => run(async () => {
      await backend.setGroupKpi(g, k, false);
      if (fill && k) {
        const ids = data.tasks.filter(t => t.group_id === g && !t.kpi_id && !t.deleted_at && owns(t.assignee_id, k)).map(t => t.id);
        await backend.linkTasks(ids, k);
      }
    }, k ? '✓ 메인 업무 KPI 를 정했습니다' : 'KPI 지정을 풀었습니다'),
    linkTasks: (ids, k) => run(() => backend.linkTasks(ids, k), `✓ ${ids.length}건을 ${k} 에 연결했습니다`),
    toast: onToast,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
