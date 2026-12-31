import { lazy, Suspense, useDeferredValue, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, IS_DEMO } from './lib/supabase';
import { supabaseBackend, type Backend } from './lib/backend';
import { AppProvider, useApp } from './lib/store';
import type { AppData, ExecRole, Profile, TaskView } from './lib/types';
import { addDays, formatWeekLabel, getMonday } from './lib/logic';
import { Avatar, Icon, titleOf } from './components/ui';
import { TaskModal, type TaskDraft } from './components/TaskModal';
import { Dashboard, Members, Team, type PageProps } from './pages/Lists';
import { InstallButton } from './components/InstallButton';
import { OverflowTip } from './components/OverflowTip';
import { Login } from './pages/Login';

/**
 * 사내 웹호스팅(DW) 빌드: http 주소라 '앱 설치'(홈 화면 아이콘)가 동작하지 않고, 사내망 전용이라 휴대폰 데이터로는 열리지 않는다.
 * 그래서 설치 버튼·안내를 숨긴다 (2026-11 사용자 결정). 외부 접속이 승인되고 https 가 되면 다시 켠다.
 */
const SHOW_INSTALL = import.meta.env.VITE_DW !== '1';
/** 실장·대표 공유는 외부망 사이트에서만 (사내 사본에는 그 내용을 복사하지 않는다 — 2026-12-30) */
const SHOW_EXEC = import.meta.env.VITE_DW !== '1';

/**
 * 처음 보이는 화면(대시보드·팀원별 업무·팀 합본)만 함께 받고, 나머지 메뉴는 누를 때 받는다 (2026-11 점검).
 * 새 버전을 올린 뒤 예전 화면을 열어 둔 채 다른 메뉴를 누르면 예전 파일이 없어 받기에 실패할 수 있다 —
 * 그때는 한 번만 새로고침해 새 버전을 받는다.
 */
function lazyPart<T>(load: () => Promise<T>): () => Promise<T> {
  const KEY = 'tt.chunkReloadedAt';
  return async () => {
    try {
      const mod = await load();
      try { sessionStorage.removeItem(KEY); } catch { /* 저장이 막힌 브라우저 */ }
      return mod;
    } catch (err) {
      let last = 0;
      try { last = Number(sessionStorage.getItem(KEY) ?? 0); } catch { /* 저장이 막힌 브라우저 */ }
      // 방금 새로고침했는데도 실패하면 반복하지 않는다 (통신 장애 등)
      if (Date.now() - last > 30_000) {
        try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* 저장이 막힌 브라우저 */ }
        location.reload();
        return new Promise<T>(() => {}); // 새로고침되는 동안 "불러오는 중"을 유지
      }
      throw err;
    }
  };
}
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<PageProps>>>, name: K) =>
  lazy(lazyPart(() => load().then(m => ({ default: m[name] }))));

const Perf = page(() => import('./pages/Perf'), 'Perf');
const Report = page(() => import('./pages/Report'), 'Report');
const Evaluation = page(() => import('./pages/Evaluation'), 'Evaluation');
const MyKpi = page(() => import('./pages/MyKpi'), 'MyKpi');
const Meetings = page(() => import('./pages/Meetings'), 'Meetings');
const Admin = page(() => import('./pages/Admin'), 'Admin');
const ExecRoom = page(() => import('./pages/ExecRoom'), 'ExecRoom');

// 위클리 브리핑은 2026-10 사용자 결정으로 제거 (우선순위·칸별 메모 사용 0건, 대시보드가 같은 역할). 화면은 git 기록에 남아 있음
type PageId = 'dashboard' | 'members' | 'team' | 'meetings' | 'perf' | 'report' | 'mykpi' | 'eval' | 'exec' | 'admin';
// viewer: 조회 권한(대표님)에게도 보이는 메뉴 (2026-11 사용자 결정: 대시보드·팀원별 업무·팀 합본·회의록·성과 리포트)
const PAGES: { id: PageId; label: string; icon: ReactNode; week?: boolean; lead?: boolean; viewer?: boolean; group: string; C: ComponentType<PageProps> }[] = [
  { id: 'dashboard', label: '대시보드', icon: Icon.dash, viewer: true, group: '업무', C: Dashboard },
  { id: 'members', label: '팀원별 업무', icon: Icon.user, viewer: true, group: '업무', C: Members },
  { id: 'team', label: '팀 합본', icon: Icon.team, week: true, viewer: true, group: '업무', C: Team },
  { id: 'meetings', label: '회의록', icon: Icon.report, viewer: true, group: '업무', C: Meetings },
  { id: 'report', label: '주간 리포트', icon: Icon.report, week: true, group: '보고', C: Report },
  { id: 'perf', label: '성과 리포트', icon: Icon.chart, viewer: true, group: '보고', C: Perf },
  { id: 'mykpi', label: '내 KPI', icon: Icon.target, group: '평가', C: MyKpi },
  { id: 'eval', label: 'KPI 평가', icon: Icon.star, group: '평가', C: Evaluation },
  // 실장·대표 두 분(DB 명단)에게만 보인다 — 아래 Shell 에서 명단 확인 후 넣는다
  { id: 'exec', label: '경영기획TASK', icon: Icon.brief, viewer: true, group: '공유', C: ExecRoom },
  { id: 'admin', label: '관리', icon: Icon.gear, group: '설정', C: Admin },
];

// 알림(토스트)은 따로 떨어진 작은 조각이 그린다 — 알림이 뜨고 사라질 때마다 화면 전체를 다시 그리지 않게
let showToast: (m: string) => void = () => {};
const onToast = (m: string) => showToast(m);

function Toaster() {
  const [toast, setToast] = useState<{ m: string; n: number } | null>(null);
  useEffect(() => {
    showToast = m => setToast(t => ({ m, n: (t?.n ?? 0) + 1 }));
    return () => { showToast = () => {}; };
  }, []);
  // 긴 안내(저장 실패 등)는 읽을 시간을 더 준다. 같은 문구가 다시 떠도 시간은 새로 센다
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), toast.m.length > 30 ? 5000 : 2500);
    return () => clearTimeout(id);
  }, [toast]);
  return toast ? <div className="toast">{toast.m}</div> : null;
}

export default function App() {
  return (
    <>
      {IS_DEMO ? <Suspense fallback={<Splash />}><DemoApp onToast={onToast} /></Suspense> : <AuthGate onToast={onToast} />}
      <Toaster />
      <OverflowTip />
    </>
  );
}

// 예시 데이터(?demo)는 실제 사용 때는 받지 않는다
const DemoApp = lazy(lazyPart(() => import('./lib/demo').then(m => ({
  default: ({ onToast }: { onToast: (m: string) => void }) => <Loader backend={m.demoBackend} meId={m.DEMO_PROFILE_ID} onToast={onToast} />,
}))));

function AuthGate({ onToast }: { onToast: (m: string) => void }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <Splash />;
  if (!session) return <Login />;
  return <Loader backend={supabaseBackend} authUserId={session.user.id} onToast={onToast} />;
}

function Loader({ backend, meId, authUserId, onToast }: { backend: Backend; meId?: string; authUserId?: string; onToast: (m: string) => void }) {
  const [data, setData] = useState<AppData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { backend.loadAll().then(setData).catch(e => setErr(e.message || String(e))); }, [backend]);
  if (err) return <Splash msg={`불러오기 실패: ${err}`} />;
  if (!data) return <Splash />;
  const me = data.profiles.find(p => (meId ? p.id === meId : p.auth_user_id === authUserId)) || null;
  if (!me) return <NoAccess />;
  return <AppProvider backend={backend} initial={data} me={me} onToast={onToast}><Shell me={me} /></AppProvider>;
}

function Splash({ msg }: { msg?: string }) {
  return <div className="auth-wrap"><div className="muted">{msg || '불러오는 중…'}</div></div>;
}

function NoAccess() {
  return (
    <div className="auth-wrap"><div className="card auth-card">
      <h1>접근 권한이 없습니다</h1>
      <p className="lead">팀원 명단에 등록된 이메일이 아닙니다. 팀장에게 이메일 등록을 요청해 주세요.</p>
      <button className="btn" onClick={() => supabase.auth.signOut()}>로그아웃</button>
    </div></div>
  );
}

function Shell({ me }: { me: Profile }) {
  const { isLead, canWrite, views, data, backend } = useApp();
  const pendingKpi = data.kpis.filter(k => k.status === 'submitted').length;
  // 실장·대표 공유: 메뉴는 모두에게 보이고, 누르면 DB 명단(실장·대표)만 내용이 보인다 (2026-12-31 팀장님 결정).
  // 사내판(보기 전용 사본)에는 이 메뉴의 데이터가 없어 메뉴도 숨긴다.
  //  - 조회 권한(대표님)이 명단에 있으면 이 메뉴만 보인다 (2026-12-31 팀장님 결정: "대표님은 다른 메뉴들은 노출이 안됐으면")
  //  - 메뉴 탭 숫자 = 마지막으로 본 뒤 다른 분이 올린 글·파일·댓글 수
  const [execRole, setExecRole] = useState<ExecRole | undefined>(SHOW_EXEC ? undefined : null);
  const [execNew, setExecNew] = useState(0);
  useEffect(() => {
    if (!SHOW_EXEC) return;
    backend.execAccess().then(setExecRole).catch(() => setExecRole(null));
  }, [backend]);
  useEffect(() => {
    if (!execRole) return;
    let alive = true;
    const refresh = () => backend.execUnreadCount().then(n => { if (alive) setExecNew(n); }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 120_000);
    const onSeen = () => setExecNew(0);
    window.addEventListener('exec-seen', onSeen);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('exec-seen', onSeen); };
  }, [backend, execRole]);
  const execOnly = !canWrite && !!execRole;
  const [startHash] = useState(() => location.hash.slice(1));
  const pages = execOnly
    ? PAGES.filter(p => p.id === 'exec')
    : (canWrite ? PAGES : PAGES.filter(p => p.viewer)).filter(p => p.id !== 'exec' || SHOW_EXEC);
  const [pageState, setPageRaw] = useState<PageId>(() => (pages.find(p => p.id === startHash)?.id) || 'dashboard');
  // 보이는 메뉴가 바뀌면(대표님 확인이 끝나면) 첫 메뉴로
  const page: PageId = pages.some(p => p.id === pageState) ? pageState : (pages.find(p => p.id === startHash)?.id || pages[0].id);
  const setPage = (id: PageId) => { if (pages.some(p => p.id === id)) setPageRaw(id); };
  const [monday, setMonday] = useState(() => getMonday(new Date()));
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [userMenu, setUserMenu] = useState(false);

  useEffect(() => { history.replaceState(null, '', '#' + page); window.scrollTo(0, 0); }, [page]);
  // 선택된 탭이 화면 밖이면 보이도록 (휴대폰에서 탭 줄을 옆으로 밀어 쓸 때)
  useEffect(() => { document.querySelector('.tabs .tab.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [page]);
  const current = pages.find(p => p.id === page)!;
  const thisMonday = getMonday(new Date());
  const isThisWeek = monday.getTime() === thisMonday.getTime();
  const open = views.filter(t => t.status !== '완료');
  const label = (p: typeof PAGES[number]) => (p.id === 'eval' && !isLead ? '내 평가' : p.id === 'mykpi' && isLead ? 'KPI 작성·승인' : p.label);
  const showSearch = !['eval', 'admin', 'report', 'mykpi', 'exec'].includes(page);

  // 검색창은 치는 대로 바로 보이고, 목록 거르기는 한 박자 늦게 따라간다 (글자마다 목록 전체를 다시 그리며 버벅이지 않게)
  const deferredSearch = useDeferredValue(search);
  const props: PageProps = {
    monday, search: deferredSearch,
    onEdit: (t: TaskView) => setDraft({ task: t }), // 조회 권한이면 보기 전용으로 열린다
    onAdd: d => setDraft({ assigneeId: d?.assigneeId, mainTitle: d?.mainTitle }),
    go: (id: string) => setPage(id as PageId),
  };

  // 조회 권한은 공유 명단 확인이 끝날 때까지 기다린다 (대표님 화면에 다른 메뉴가 잠깐 보였다 사라지지 않게)
  if (!canWrite && execRole === undefined) return <div className="muted" style={{ padding: 24 }}>불러오는 중…</div>;

  return (
    <div className="app">
      <header className="header">
        <div className="header-top-wrap"><div className="header-top">
          <div className="brand">
            <img className="brand-logo" src={`${import.meta.env.BASE_URL}logo-mark.png`} alt="대원씨티에스" />
            <div className="hide-sm"><div className="brand-name">팀 업무 관리</div>
              <div className="brand-sub">{execOnly ? '경영기획TASK' : `진행 중 ${open.length}건`}{IS_DEMO ? ' · 예시 데이터' : ''}</div></div>
          </div>
          {/* 함께 쓰는 다른 사내 사이트 — 관리 > 바로가기에서 팀장이 바꾼다 */}
          {data.quickLinks.map((l, i) => (
            <a key={i} className="ext-link" href={l.url} target="_blank" rel="noopener noreferrer" title={`${l.name} (새 창)`}>
              <span className="hide-sm">{l.name}</span><span className="mobile-only-inline">{l.short || l.name}</span> ↗
            </a>
          ))}
          {current.week && (
            <div className="week-nav">
              <button onClick={() => setMonday(addDays(monday, -7))} aria-label="이전 주">{Icon.left}</button>
              <span className="label">{formatWeekLabel(monday)}</span>
              <button onClick={() => setMonday(addDays(monday, 7))} aria-label="다음 주">{Icon.right}</button>
              {!isThisWeek && <button className="today" onClick={() => setMonday(thisMonday)}>이번 주</button>}
            </div>
          )}
          <span className="spacer" />
          {showSearch && <div className="search">{Icon.search}<input className="input" placeholder="업무·담당자·KPI 검색" value={search} onChange={e => setSearch(e.target.value)} /></div>}
          {SHOW_INSTALL && <InstallButton />}
          {canWrite && <button className="btn btn-primary" onClick={() => setDraft({})}>{Icon.plus}<span className="hide-sm">업무 추가</span></button>}
          <div className="user">
            <button className="user-btn" onClick={() => setUserMenu(!userMenu)} aria-label="내 정보"><Avatar name={me.name} color={me.color} size={30} /></button>
            {userMenu && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 150 }} onClick={() => setUserMenu(false)} />
                <div className="menu user-menu">
                  <div style={{ padding: '6px 8px' }}><b>{me.name}</b><div className="small muted">{titleOf(me)}{me.email ? ` · ${me.email}` : ''}</div></div>
                  {SHOW_INSTALL && <a className="menu-link" href={`${import.meta.env.BASE_URL}install.html`}>휴대폰 홈 화면에 추가하는 방법</a>}
                  {!IS_DEMO && <button onClick={() => supabase.auth.signOut()}>로그아웃</button>}
                </div>
              </>
            )}
          </div>
        </div></div>
        <nav className="tabs" aria-label="메뉴">
          {pages.map(p => (
            <button key={p.id} className={`tab${p.id === page ? ' active' : ''}${p.id === 'admin' ? ' tab-end' : ''}`} onClick={() => setPage(p.id)}>
              {label(p)}
              {p.id === 'mykpi' && isLead && pendingKpi > 0 && <span className="nav-badge">{pendingKpi}</span>}
              {p.id === 'exec' && execNew > 0 && <span className="nav-badge" title="새로 올라온 것">{execNew}</span>}
            </button>
          ))}
        </nav>
      </header>
      <main className="content">
        <Suspense fallback={<div className="muted" style={{ padding: 24 }}>불러오는 중…</div>}><current.C {...props} /></Suspense>
      </main>
      {draft && <TaskModal draft={draft} onClose={() => setDraft(null)} />}
    </div>
  );
}

