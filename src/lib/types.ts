export type Status = '예정' | '진행 중' | '보류' | '완료';
export const STATUSES: Status[] = ['예정', '진행 중', '보류', '완료'];

/** lead: 관리(팀장·실장) / member: 작성(팀원) / viewer: 조회만(대표 등 팀 밖에서 보는 분) */
export type Role = 'lead' | 'member' | 'viewer';

export interface Profile {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  /** 화면에 보이는 직책 (팀원/팀장/실장/대표). 팀장·실장은 관리 권한, 대표는 조회만 */
  title?: '팀원' | '팀장' | '실장' | '대표' | null;
  color: string;
  sort_order: number;
  active: boolean;
  auth_user_id: string | null;
}

export interface TaskGroup {
  id: string;
  title: string;
  norm_key: string;
  merged_into: string | null;
  /** 메인 업무의 기본 KPI. 서브 업무는 이 값을 따라간다 */
  kpi_id: string | null;
}

export interface Kpi {
  id: string;
  year: number;
  category: string;
  title: string;
  owner_text: string;
  period: string;
  note: string;
  sort_order: number;
  active: boolean;
  status: KpiStatus;
  measure: string;
  target: string;
  weight: number | null;
  created_by: string | null;
  lead_comment: string;
  submitted_at: string | null;
  approved_at: string | null;
}

export type KpiStatus = 'draft' | 'submitted' | 'approved' | 'rejected';
export const KPI_STATUS_LABEL: Record<KpiStatus, string> = { draft: '작성 중', submitted: '승인 대기', approved: '승인됨', rejected: '반려' };

export interface KpiReview {
  id?: string;
  kpi_id: string;
  profile_id: string;
  year: number;
  period: EvalPeriod;
  achievement: string;
  self_grade: string | null;
  updated_at?: string;
}

export interface KpiOwner {
  kpi_id: string;
  profile_id: string;
}

export interface Task {
  id: string;
  legacy_id: string | null;
  group_id: string;
  sub_title: string;
  title: string;
  assignee_id: string | null;
  status: Status;
  start_date: string | null;
  end_date: string | null;
  note: string;
  block_note: string;
  priority: number | null;
  kpi_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CalendarEvent {
  id: string;
  type: 'leave' | 'meeting' | 'etc';
  title: string;
  event_date: string;
  event_time: string;
  profile_id: string | null;
}

export interface ReportItemSetting { checked?: boolean; highlighted?: boolean }
export type ReportPanelSettings = { order?: string[] } & Record<string, ReportItemSetting | string[] | undefined>;
export interface ReportSettings { last: ReportPanelSettings; this: ReportPanelSettings }

export type EvalPeriod = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Y';

export interface Evaluation {
  id: string;
  profile_id: string;
  year: number;
  period: EvalPeriod;
  overall_grade: string | null;
  overall_comment: string;
  evidence: unknown;
  ai_summary: string | null;
  status: 'draft' | 'released';
  released_at: string | null;
  updated_at: string;
}

export interface EvaluationItem {
  evaluation_id: string;
  kpi_id: string;
  grade: string | null;
  comment: string;
}

export interface Meeting {
  id: string;
  title: string;
  /** 정기 회의 이름. 같은 이름끼리 지난 회차 할 일을 이어서 본다 */
  series: string | null;
  meeting_at: string;
  attendee_ids: string[];
  external_attendees: string;
  group_id: string | null;
  agenda: string;
  decisions: string;
  notes: string;
  /** draft = 임시 저장(할 일을 아직 업무로 등록하지 않음), final = 저장 완료 */
  status: 'draft' | 'final';
  created_by: string | null;
  updated_at: string;
  deleted_at: string | null;
}

export interface MeetingItem {
  id?: string;
  meeting_id?: string;
  content: string;
  assignee_id: string | null;
  due_date: string | null;
  task_id: string | null;
  sort_order: number;
}

/** 확인 요청 (팀장 → 팀원). 업무 하나에 하나 */
export interface TaskRequest {
  task_id: string;
  requested_by: string;
  requested_at: string;
  /** 팀원이 [확인]을 누른 때 */
  acked_at: string | null;
  /** 완료 보고(또는 업무를 '완료'로 바꾼) 때 */
  done_at: string | null;
  done_note: string;
}

/** 실장·대표 공유 공간 (명단에 있는 두 분만 보임). task 공유한 팀 업무 / todo 할 일 / memo 안건·메모 / link 자료 */
export type ExecKind = 'task' | 'todo' | 'memo' | 'link';
export const EXEC_KIND_LABEL: Record<ExecKind, string> = { task: '팀 업무', todo: '할 일', memo: '안건·메모', link: '자료' };
/** 공유 공간에서 내 역할: write = 쓰기 전부(실장님: 업무 고르기·해제, 글·파일 올리기) / read = 조회 + 댓글(대표님) */
export type ExecRole = 'write' | 'read' | null;
export interface ExecFile {
  id: string;
  item_id: string;
  path: string;
  name: string;
  size: number;
  mime: string;
  uploaded_by: string;
  created_at: string;
}
export interface ExecItem {
  id: string;
  kind: ExecKind;
  /** kind = task 일 때 공유한 팀 업무 */
  task_id: string | null;
  title: string;
  body: string;
  url: string;
  assignee_id: string | null;
  due_date: string | null;
  done_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}
export interface ExecComment {
  id: string;
  item_id: string;
  author_id: string;
  body: string;
  created_at: string;
}
/** 할 일·안건·자료 쓰기 (팀 업무는 exposeTasks 로 가져온다) */
export type ExecItemInput = Pick<ExecItem, 'title' | 'body' | 'url' | 'assignee_id' | 'due_date'> & { id?: string; kind: Exclude<ExecKind, 'task'> };

/** 화면에서 쓰는 업무: 묶음 이름·담당자 이름을 붙인 형태 */
export interface TaskView extends Task {
  mainTitle: string;
  member: string;
}

export interface AppData {
  profiles: Profile[];
  groups: TaskGroup[];
  kpis: Kpi[];
  kpiOwners: KpiOwner[];
  tasks: Task[];
  events: CalendarEvent[];
  holidays: string[];
  reportSettings: ReportSettings;
  reviews: KpiReview[];
  meetings: Meeting[];
  meetingItems: MeetingItem[];
  requests: TaskRequest[];
  /** 상단 바로가기 (관리 > 바로가기에서 팀장이 바꿈. 저장한 적 없으면 기본값) */
  quickLinks: QuickLink[];
}

/** 상단 바로가기 하나: PC 에는 name, 휴대폰에는 short 를 보인다 */
export interface QuickLink { name: string; short: string; url: string }
