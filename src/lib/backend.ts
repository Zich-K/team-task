import { supabase } from './supabase';
import type {
  AppData, Task, TaskGroup, Kpi, ReportSettings, Profile, Evaluation, EvaluationItem, EvalPeriod, KpiOwner, KpiReview,
  Meeting, MeetingItem, TaskRequest, QuickLink, ExecItem, ExecComment, ExecItemInput, ExecFile, ExecRole,
} from './types';

/** 공유 공간 첨부 파일 한 개 최대 크기 (보관함 설정과 같게) */
export const EXEC_FILE_MAX = 20 * 1024 * 1024;
const EXEC_BUCKET = 'exec-files';
import { readQuickLinks } from './quickLinks';

const MEETING_FIELDS = ['title', 'series', 'meeting_at', 'attendee_ids', 'external_attendees', 'group_id', 'agenda', 'decisions', 'notes', 'status'] as const;
const pickMeeting = (m: Partial<Meeting>) => Object.fromEntries(MEETING_FIELDS.filter(f => f in m).map(f => [f, (m as any)[f]]));

const KPI_FIELDS = ['year', 'category', 'title', 'owner_text', 'period', 'note', 'sort_order', 'active', 'status', 'measure', 'target', 'weight'] as const;
const pickKpi = (k: Partial<Kpi>) => Object.fromEntries(KPI_FIELDS.filter(f => f in k).map(f => [f, (k as any)[f]]));

export type TaskInput = Partial<Task> & { group_id: string };

export interface Backend {
  loadAll(): Promise<AppData>;
  saveTask(input: TaskInput): Promise<Task>;
  insertTasks(inputs: TaskInput[]): Promise<Task[]>;
  deleteTask(id: string): Promise<void>;
  createGroup(title: string): Promise<TaskGroup>;
  renameGroup(id: string, title: string): Promise<void>;
  mergeGroups(source: string, target: string): Promise<void>;
  /** 메인 업무 기본 KPI 지정. fillEmpty 면 KPI 가 비어 있는 서브 업무에도 채운다 (이미 다른 KPI 인 업무는 그대로) */
  setGroupKpi(groupId: string, kpiId: string | null, fillEmpty: boolean): Promise<void>;
  /** 여러 업무에 KPI 연결 (제안 적용) */
  linkTasks(taskIds: string[], kpiId: string): Promise<void>;
  saveReportSettings(s: ReportSettings): Promise<void>;
  /** 상단 바로가기 저장 (관리 > 바로가기) */
  saveQuickLinks(links: QuickLink[]): Promise<void>;
  saveKpi(k: Kpi, ownerIds: string[]): Promise<void>;
  /** 내 KPI 작성·제출 (id 가 없으면 새로 만든다). 담당자는 만든 사람 */
  saveMyKpi(k: Partial<Kpi> & { title: string }, meId: string, asLead: boolean): Promise<void>;
  /** 팀장: 승인/반려 */
  decideKpi(id: string, status: 'approved' | 'rejected', comment: string): Promise<void>;
  /** KPI 삭제: active = false 로 숨기고, 메인 업무 기본 KPI 로 쓰이던 곳은 비운다 (업무의 연결 기록은 그대로) */
  deleteKpi(id: string, asLead: boolean): Promise<void>;
  saveReview(r: KpiReview): Promise<void>;
  /** 회의록 저장 (id 없으면 새로). 저장된 id 를 돌려준다 */
  upsertMeeting(m: Partial<Meeting> & { title: string }): Promise<string>;
  /** 회의록의 할 일 목록을 통째로 바꾼다 (빠진 항목은 지움, 연결된 업무는 그대로 남음) */
  replaceMeetingItems(meetingId: string, items: MeetingItem[]): Promise<void>;
  deleteMeeting(id: string): Promise<void>;
  saveProfile(p: Pick<Profile, 'id'> & Partial<Profile>): Promise<void>;
  addProfile(p: Pick<Profile, 'name' | 'email' | 'role' | 'color' | 'title'>): Promise<void>;
  /** 팀장: 로그인 초기화 (비밀번호 분실 시). 기록은 유지 */
  resetLogin(profileId: string): Promise<void>;
  listEvaluations(): Promise<{ evaluations: Evaluation[]; items: EvaluationItem[] }>;
  saveEvaluation(e: { profile_id: string; year: number; period: EvalPeriod } & Partial<Evaluation>, items: Omit<EvaluationItem, 'evaluation_id'>[]): Promise<Evaluation>;
  taskHistory(taskId: string): Promise<{ changed_at: string; changed_by: string | null; before: unknown; after: unknown }[]>;
  /** 확인 요청 (팀장): 걸기·취소 */
  createRequest(taskId: string, requestedBy: string): Promise<void>;
  cancelRequest(taskId: string): Promise<void>;
  /** 확인 요청 (담당자): [확인] · [완료 보고] (업무는 '완료'가 됨) */
  ackRequest(taskId: string): Promise<void>;
  reportDone(taskId: string, note: string): Promise<void>;
  /** 실장·대표 공유 공간: 내 역할 (null 이면 명단에 없음 → 메뉴를 보이지 않는다) */
  execAccess(): Promise<ExecRole>;
  execList(): Promise<{ items: ExecItem[]; comments: ExecComment[]; files: ExecFile[] }>;
  saveExecItem(item: ExecItemInput): Promise<void>;
  /** 팀 업무를 골라 공유 (실장님만) */
  exposeTasks(tasks: { id: string; title: string }[]): Promise<void>;
  /** 이 업무가 공유돼 있으면 그 공유 글 id (명단 밖이면 항상 null) */
  execSharedItemId(taskId: string): Promise<string | null>;
  /** 공유 메뉴를 지금 봤다고 기록하고, 그 전에 마지막으로 본 때를 돌려준다 (그 뒤 것 = 새 글) */
  execMarkSeen(): Promise<string | null>;
  /** 마지막으로 본 뒤 다른 분이 올린 글·파일·댓글 수 (메뉴 탭 숫자) */
  execUnreadCount(): Promise<number>;
  setExecDone(id: string, done: boolean): Promise<void>;
  /** 지우기 / 팀 업무는 공유 해제 (원래 업무는 그대로) */
  deleteExecItem(id: string): Promise<void>;
  addExecComment(itemId: string, body: string): Promise<void>;
  deleteExecComment(id: string): Promise<void>;
  uploadExecFile(itemId: string, file: File): Promise<void>;
  /** 받기용 임시 주소 (1분) */
  execFileUrl(f: ExecFile): Promise<string>;
  deleteExecFile(f: ExecFile): Promise<void>;
}

async function all<T>(table: string, filter?: (q: any) => any, columns = '*'): Promise<T[]> {
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    let q = supabase.from(table).select(columns).range(from, from + size - 1);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...(data as T[]));
    if (!data || data.length < size) return out;
  }
}

const must = <T>(r: { data: T | null; error: any }): T => {
  if (r.error) throw r.error;
  return r.data as T;
};

const TASK_FIELDS = ['group_id', 'sub_title', 'title', 'assignee_id', 'status', 'start_date', 'end_date',
  'note', 'block_note', 'priority', 'kpi_id'] as const;
const pickTask = (t: TaskInput) => Object.fromEntries(TASK_FIELDS.filter(k => k in t).map(k => [k, (t as any)[k]]));
/** 화면에서 쓰는 업무 칸 (types.ts 의 Task 와 같다) */
const TASK_COLUMNS = 'id, legacy_id, group_id, sub_title, title, assignee_id, status, start_date, end_date, note, block_note, priority, kpi_id, completed_at, created_at, updated_at, deleted_at';

export const supabaseBackend: Backend = {
  async loadAll() {
    // 화면에서 쓰는 것만 읽는다 (저장할 때마다 다시 읽으므로 가볍게):
    // 업무의 '시트 원본 보관' 칸(legacy)은 화면에서 쓰지 않고, 일정(calendar_events)은 새 사이트에 화면이 없다 — DB 에는 그대로 있다
    const [profiles, groups, kpis, kpiOwners, tasks, holidays, settings, reviews, meetings, meetingItems, requests] = await Promise.all([
      all<Profile>('profiles', q => q.order('sort_order')),
      all<TaskGroup>('task_groups', q => q.is('merged_into', null)),
      all<Kpi>('kpis', q => q.order('sort_order')),
      all<KpiOwner>('kpi_owners'),
      // 등록 시각이 같은 업무끼리도 순서가 흔들리지 않게 id 로 한 번 더 정렬 (1,000건 넘어 나눠 읽을 때 빠지거나 겹치지 않도록)
      all<Task>('tasks', q => q.is('deleted_at', null).order('created_at').order('id'), TASK_COLUMNS),
      all<{ day: string }>('holidays'),
      all<{ key: string; value: any }>('app_settings', q => q.in('key', ['report_settings', 'quick_links'])),
      all<KpiReview>('kpi_reviews'),
      all<Meeting>('meetings', q => q.is('deleted_at', null).order('meeting_at', { ascending: false })),
      all<MeetingItem>('meeting_items', q => q.order('sort_order')),
      // 확인 요청 표가 아직 없는 DB(변경 적용 전)에서도 나머지 화면은 그대로 뜨게
      all<TaskRequest>('task_requests', q => q.order('requested_at')).catch(() => [] as TaskRequest[]),
    ]);
    const rs = settings.find(s => s.key === 'report_settings')?.value || {};
    return {
      profiles, groups, kpis, kpiOwners, tasks, events: [], reviews, meetings, meetingItems, requests,
      holidays: holidays.map(h => h.day),
      reportSettings: { last: rs.last || {}, this: rs.this || {} },
      quickLinks: readQuickLinks(settings.find(s => s.key === 'quick_links')?.value),
    };
  },
  async saveTask(input) {
    const row = pickTask(input);
    if (input.id) return must(await supabase.from('tasks').update(row).eq('id', input.id).select().single());
    return must(await supabase.from('tasks').insert(row).select().single());
  },
  async insertTasks(inputs) {
    return must(await supabase.from('tasks').insert(inputs.map(pickTask)).select());
  },
  async deleteTask(id) {
    must(await supabase.from('tasks').update({ deleted_at: new Date().toISOString() }).eq('id', id));
  },
  async createGroup(title) {
    const clean = title.trim();
    const existing = await supabase.from('task_groups').select('*').is('merged_into', null)
      .eq('norm_key', clean.toLowerCase().replace(/[\s_\-[\]()/·.,]/g, '')).maybeSingle();
    if (existing.data) return existing.data as TaskGroup;
    return must(await supabase.from('task_groups').insert({ title: clean }).select().single());
  },
  async renameGroup(id, title) {
    must(await supabase.from('task_groups').update({ title: title.trim() }).eq('id', id));
  },
  async mergeGroups(source, target) {
    must(await supabase.rpc('merge_task_groups', { source, target }));
  },
  async setGroupKpi(groupId, kpiId, fillEmpty) {
    must(await supabase.from('task_groups').update({ kpi_id: kpiId }).eq('id', groupId));
    if (fillEmpty && kpiId) {
      must(await supabase.from('tasks').update({ kpi_id: kpiId }).eq('group_id', groupId).is('kpi_id', null).is('deleted_at', null));
    }
  },
  async linkTasks(taskIds, kpiId) {
    if (taskIds.length) must(await supabase.from('tasks').update({ kpi_id: kpiId }).in('id', taskIds).is('kpi_id', null));
  },
  async saveReportSettings(s) {
    must(await supabase.from('app_settings').upsert({ key: 'report_settings', value: s, updated_at: new Date().toISOString() }));
  },
  async saveQuickLinks(links) {
    must(await supabase.from('app_settings').upsert({ key: 'quick_links', value: links, updated_at: new Date().toISOString() }));
  },
  async saveKpi(k, ownerIds) {
    // 있는 KPI 는 고치고(팀원도 가능), 없으면 새로 만든다(팀장)
    const updated = must(await supabase.from('kpis').update(pickKpi(k)).eq('id', k.id).select('id')) as unknown[];
    if (!updated?.length) must(await supabase.from('kpis').insert({ id: k.id, ...pickKpi(k) }));
    must(await supabase.from('kpi_owners').delete().eq('kpi_id', k.id));
    if (ownerIds.length) must(await supabase.from('kpi_owners').insert(ownerIds.map(profile_id => ({ kpi_id: k.id, profile_id }))));
  },
  async saveMyKpi(k, meId, asLead) {
    const row = pickKpi(k);
    if (k.id) {
      must(await supabase.from('kpis').update(row).eq('id', k.id));
      return;
    }
    const me = await supabase.from('profiles').select('name').eq('id', meId).single();
    const created = must(await supabase.from('kpis').insert({ ...row, created_by: meId, owner_text: me.data?.name || '' }).select('id').single()) as { id: string };
    // 팀원은 DB 가 자동으로 담당자를 넣고, 팀장은 직접 넣는다
    if (asLead) must(await supabase.from('kpi_owners').insert({ kpi_id: created.id, profile_id: meId }));
  },
  async deleteKpi(id, asLead) {
    // 팀원은 승인 상태를 유지한 채 고칠 수 없으므로 작성 중으로 돌려 숨긴다
    must(await supabase.from('kpis').update(asLead ? { active: false } : { active: false, status: 'draft' }).eq('id', id));
    must(await supabase.from('task_groups').update({ kpi_id: null }).eq('kpi_id', id));
  },
  async decideKpi(id, status, comment) {
    must(await supabase.from('kpis').update({ status, lead_comment: comment }).eq('id', id));
  },
  async upsertMeeting(m) {
    const row = pickMeeting(m);
    if (m.id) {
      must(await supabase.from('meetings').update(row).eq('id', m.id));
      return m.id;
    }
    const created = must(await supabase.from('meetings').insert(row).select('id').single()) as { id: string };
    return created.id;
  },
  async replaceMeetingItems(meetingId, items) {
    const { data: existing } = await supabase.from('meeting_items').select('id').eq('meeting_id', meetingId);
    const keep = new Set(items.filter(i => i.id).map(i => i.id));
    const gone = (existing || []).map(r => r.id as string).filter(id => !keep.has(id));
    if (gone.length) must(await supabase.from('meeting_items').delete().in('id', gone));
    const rows = items.map((i, n) => ({
      id: i.id, meeting_id: meetingId, content: i.content, assignee_id: i.assignee_id,
      due_date: i.due_date, task_id: i.task_id, sort_order: n,
    }));
    const olds = rows.filter(r => r.id), news = rows.filter(r => !r.id).map(({ id: _id, ...r }) => r);
    if (olds.length) must(await supabase.from('meeting_items').upsert(olds));
    if (news.length) must(await supabase.from('meeting_items').insert(news));
  },
  async deleteMeeting(id) {
    must(await supabase.from('meetings').update({ deleted_at: new Date().toISOString() }).eq('id', id));
  },
  async saveReview(r) {
    const { id: _id, updated_at: _u, ...row } = r;
    must(await supabase.from('kpi_reviews').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'kpi_id,profile_id,year,period' }));
  },
  async addProfile(p) {
    const { data: last } = await supabase.from('profiles').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
    must(await supabase.from('profiles').insert({ ...p, email: p.email?.trim().toLowerCase() || null, sort_order: (last?.sort_order ?? 0) + 1 }));
  },
  async resetLogin(profileId) {
    const { data, error } = await supabase.functions.invoke('reset-login', { body: { profileId } });
    if (error || !data?.ok) throw new Error(data?.error || error?.message || '초기화 실패');
  },
  async saveProfile(p) {
    const { id, ...rest } = p;
    must(await supabase.from('profiles').update(rest).eq('id', id));
  },
  async listEvaluations() {
    const [evaluations, items] = await Promise.all([all<Evaluation>('evaluations'), all<EvaluationItem>('evaluation_items')]);
    return { evaluations, items };
  },
  async saveEvaluation(e, items) {
    const row = { ...e, updated_at: new Date().toISOString() };
    delete (row as any).id;
    const saved = must(await supabase.from('evaluations')
      .upsert(row, { onConflict: 'profile_id,year,period' }).select().single()) as Evaluation;
    must(await supabase.from('evaluation_items').delete().eq('evaluation_id', saved.id));
    const rows = items.filter(i => i.grade || i.comment).map(i => ({ ...i, evaluation_id: saved.id }));
    if (rows.length) must(await supabase.from('evaluation_items').insert(rows));
    return saved;
  },
  async taskHistory(taskId) {
    return must(await supabase.from('task_history').select('changed_at, changed_by, before, after')
      .eq('task_id', taskId).order('changed_at', { ascending: false }));
  },
  async createRequest(taskId, requestedBy) {
    // 끝난 요청이 있으면 지우고 새로 건다 (다시 요청)
    must(await supabase.from('task_requests').delete().eq('task_id', taskId).not('done_at', 'is', null));
    must(await supabase.from('task_requests').insert({ task_id: taskId, requested_by: requestedBy }));
  },
  async cancelRequest(taskId) {
    must(await supabase.from('task_requests').delete().eq('task_id', taskId));
  },
  async ackRequest(taskId) {
    must(await supabase.rpc('task_request_ack', { p_task: taskId }));
  },
  async reportDone(taskId, note) {
    must(await supabase.rpc('task_request_done', { p_task: taskId, p_note: note }));
  },
  async execAccess() {
    // 공유 공간 표가 아직 없는 DB(변경 적용 전)에서는 메뉴를 숨긴 채 나머지는 그대로
    const { data, error } = await supabase.rpc('exec_room_role');
    return !error && (data === 'write' || data === 'read') ? data : null;
  },
  async execList() {
    const [items, comments, files] = await Promise.all([
      all<ExecItem>('exec_items', q => q.is('deleted_at', null).order('created_at', { ascending: false }).order('id')),
      all<ExecComment>('exec_comments', q => q.order('created_at').order('id')),
      all<ExecFile>('exec_files', q => q.order('created_at').order('id')),
    ]);
    return { items, comments, files };
  },
  async saveExecItem(item) {
    const { id, ...row } = item;
    const clean = { ...row, title: row.title.trim(), url: row.url.trim() };
    if (id) must(await supabase.from('exec_items').update(clean).eq('id', id));
    else must(await supabase.from('exec_items').insert(clean));
  },
  async exposeTasks(tasks) {
    if (tasks.length) must(await supabase.from('exec_items').insert(tasks.map(t => ({ kind: 'task', task_id: t.id, title: t.title.trim() || '(이름 없는 업무)' }))));
  },
  // 0023 적용 전 DB 에서는 함수가 없어도 화면이 그대로 돌게 (새 글 표시만 빠짐)
  async execMarkSeen() {
    const { data, error } = await supabase.rpc('exec_mark_seen');
    return error ? null : ((data as string | null) ?? null);
  },
  async execUnreadCount() {
    const { data, error } = await supabase.rpc('exec_unread_count');
    return error ? 0 : Number(data) || 0;
  },
  async execSharedItemId(taskId) {
    const { data, error } = await supabase.from('exec_items').select('id').eq('task_id', taskId).is('deleted_at', null).maybeSingle();
    return error ? null : (data?.id ?? null);
  },
  async uploadExecFile(itemId, file) {
    if (file.size > EXEC_FILE_MAX) throw new Error(`${file.name}: 20MB 를 넘는 파일은 올릴 수 없습니다`);
    // 보관함 안 이름은 영문·숫자만 (한글 파일명은 표에 따로 둔다)
    const ext = (file.name.match(/\.([A-Za-z0-9]{1,10})$/)?.[1] || '').toLowerCase();
    const path = `${itemId}/${crypto.randomUUID()}${ext ? '.' + ext : ''}`;
    const up = await supabase.storage.from(EXEC_BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream' });
    if (up.error) throw up.error;
    const r = await supabase.from('exec_files').insert({ item_id: itemId, path, name: file.name, size: file.size, mime: file.type || '' });
    if (r.error) {
      await supabase.storage.from(EXEC_BUCKET).remove([path]); // 기록이 안 남았으면 파일도 치운다
      throw r.error;
    }
  },
  async execFileUrl(f) {
    const { data, error } = await supabase.storage.from(EXEC_BUCKET).createSignedUrl(f.path, 60, { download: f.name });
    if (error || !data) throw error || new Error('주소를 만들지 못했습니다');
    return data.signedUrl;
  },
  async deleteExecFile(f) {
    // 보관함 → 기록 순서 (보관함 지우기 권한이 기록의 '올린 사람'을 본다)
    const rm = await supabase.storage.from(EXEC_BUCKET).remove([f.path]);
    if (rm.error) throw rm.error;
    must(await supabase.from('exec_files').delete().eq('id', f.id));
  },
  async setExecDone(id, done) {
    must(await supabase.from('exec_items').update({ done_at: done ? new Date().toISOString() : null }).eq('id', id));
  },
  async deleteExecItem(id) {
    must(await supabase.from('exec_items').update({ deleted_at: new Date().toISOString() }).eq('id', id));
  },
  async addExecComment(itemId, body) {
    must(await supabase.from('exec_comments').insert({ item_id: itemId, body: body.trim() }));
  },
  async deleteExecComment(id) {
    must(await supabase.from('exec_comments').delete().eq('id', id));
  },
};
