import { useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { KPI_STATUS_LABEL, type Kpi, type QuickLink, type TaskGroup } from '../lib/types';
import { DEFAULT_QUICK_LINKS, MAX_QUICK_LINKS, isValidUrl } from '../lib/quickLinks';
import { normTitle, similarity } from '../lib/logic';
import { Avatar, COLORS, Icon, Modal, Seg, TITLES, roleOfTitle, titleOf } from '../components/ui';
import { exportExcel, importExcel } from '../lib/excel';
import type { PageProps } from './Lists';
import { KpiSuggest } from './KpiSuggest';

type Tab = 'groups' | 'link' | 'kpis' | 'people' | 'data' | 'quick';

export function Admin(_: PageProps) {
  const [tab, setTab] = useState<Tab>('link');
  return (
    <>
      <div className="section-head">
        <Seg value={tab} onChange={setTab} options={[['link', 'KPI 연결 정리'], ['groups', '업무명 정리'], ['kpis', 'KPI 관리'], ['people', '팀원'], ['data', '엑셀'], ['quick', '바로가기']]} />
      </div>
      {tab === 'link' && <KpiSuggest />}
      {tab === 'groups' && <Groups />}
      {tab === 'kpis' && <Kpis />}
      {tab === 'people' && <People />}
      {tab === 'data' && <DataTools />}
      {tab === 'quick' && <QuickLinks />}
    </>
  );
}

/** 상단 바로가기(다른 사내 사이트 링크) — 팀장이 이름·주소를 바꾸면 배포 없이 바로 모두의 화면에 반영된다 */
function QuickLinks() {
  const { data, isLead, saveQuickLinks } = useApp();
  const [rows, setRows] = useState<QuickLink[]>(() => structuredClone(data.quickLinks));
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(data.quickLinks);
  const errorOf = (l: QuickLink) => (!l.name.trim() ? '이름을 넣어 주세요' : !isValidUrl(l.url) ? '주소는 http:// 또는 https:// 로 시작해야 합니다' : '');
  const hasError = rows.some(l => errorOf(l));
  const set = (i: number, patch: Partial<QuickLink>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) => setRows(rs => { const n = [...rs]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });

  async function save() {
    setSaving(true);
    try { await saveQuickLinks(rows.map(l => ({ name: l.name.trim(), short: l.short.trim(), url: l.url.trim() }))); }
    catch { /* 실패 안내는 저장하는 쪽에서 띄운다 — 고치던 내용은 그대로 둔다 */ }
    finally { setSaving(false); }
  }

  return (
    <>
      <div className="callout info" style={{ marginBottom: 14 }}>
        화면 맨 위 오른쪽에 보이는 <b>다른 사이트 바로가기</b>입니다. 저장하면 배포 없이 바로 모든 팀원 화면에 반영됩니다 (열려 있는 화면은 새로고침 후).
        휴대폰에서는 <b>휴대폰 이름</b>(짧은 이름)으로 보입니다. 사내 주소(apps.computer.co.kr)는 회사 밖에서는 열리지 않습니다.
      </div>
      <div className="card">
        <div className="card-head"><span className="card-title">바로가기 ({rows.length}/{MAX_QUICK_LINKS})</span><span className="spacer" />
          {isLead && <button className="btn btn-sm btn-ghost" onClick={() => { if (confirm('처음 설정(MDD · 재고리스크 · KPI WEB)으로 되돌릴까요? 저장을 눌러야 반영됩니다.')) setRows(structuredClone(DEFAULT_QUICK_LINKS)); }}>처음 설정으로</button>}</div>
        <div className="card-pad">
          {rows.map((l, i) => {
            const err = errorOf(l);
            return (
              <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
                {isLead ? (
                  <>
                    <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                      <label className="field" style={{ flex: '2 1 160px', margin: 0 }}><span className="small muted">이름 (PC)</span>
                        <input className="input" value={l.name} maxLength={30} onChange={e => set(i, { name: e.target.value })} /></label>
                      <label className="field" style={{ flex: '1 1 100px', margin: 0 }}><span className="small muted">휴대폰 이름</span>
                        <input className="input" value={l.short} maxLength={12} placeholder={l.name} onChange={e => set(i, { short: e.target.value })} /></label>
                      <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        <button className="btn btn-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="앞으로">↑</button>
                        <button className="btn btn-sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="뒤로">↓</button>
                        <button className="btn btn-sm btn-danger" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}>삭제</button>
                      </span>
                    </div>
                    <label className="field" style={{ margin: '8px 0 0' }}><span className="small muted">주소</span>
                      <input className="input" value={l.url} placeholder="http://..." onChange={e => set(i, { url: e.target.value })} /></label>
                    {err && <div className="small" style={{ color: 'var(--danger, #c0392b)', marginTop: 4 }}>{err}</div>}
                  </>
                ) : (
                  <div className="row"><b>{l.name}</b><span className="small muted" style={{ wordBreak: 'break-all' }}>{l.url}</span></div>
                )}
              </div>
            );
          })}
          {!rows.length && <div className="empty">바로가기가 없습니다</div>}
          {isLead ? (
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn btn-sm" disabled={rows.length >= MAX_QUICK_LINKS} onClick={() => setRows(rs => [...rs, { name: '', short: '', url: '' }])}>+ 바로가기 추가</button>
              <span className="spacer" />
              {dirty && <button className="btn btn-sm btn-ghost" onClick={() => setRows(structuredClone(data.quickLinks))}>취소</button>}
              <button className="btn btn-primary btn-sm" disabled={!dirty || hasError || saving} onClick={save}>{saving ? '저장 중…' : '저장'}</button>
            </div>
          ) : <div className="small muted">바로가기는 팀장만 바꿀 수 있습니다</div>}
        </div>
      </div>
    </>
  );
}

function Groups() {
  const { data, views, backend, reload, toast, isLead } = useApp();
  const [q, setQ] = useState('');
  const [threshold, setThreshold] = useState(0.7);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    views.forEach(v => m.set(v.group_id, (m.get(v.group_id) || 0) + 1));
    return m;
  }, [views]);
  // 「찾기」에 글자를 칠 때마다 비슷한 이름 비교를 다시 하지 않도록 고정해 둔다
  const live = useMemo(() => data.groups.filter(g => counts.get(g.id)), [data.groups, counts]);

  const pairs = useMemo(() => {
    const out: { a: TaskGroup; b: TaskGroup; s: number }[] = [];
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const s = similarity(live[i].title, live[j].title);
      if (s >= threshold) out.push({ a: live[i], b: live[j], s });
    }
    return out.filter(p => !skip.has(p.a.id + p.b.id)).sort((x, y) => y.s - x.s);
  }, [live, threshold, skip]);

  async function merge(source: TaskGroup, target: TaskGroup) {
    if (!confirm(`「${source.title}」(${counts.get(source.id)}건)을 「${target.title}」로 합칠까요?\n원래 이름은 기록으로 남습니다.`)) return;
    try { await backend.mergeGroups(source.id, target.id); await reload(); toast('✓ 합쳤습니다'); }
    catch (e: any) { toast('실패: ' + e.message); }
  }
  async function rename(g: TaskGroup) {
    const t = prompt('새 이름', g.title);
    if (!t || t.trim() === g.title) return;
    const clash = data.groups.find(x => x.id !== g.id && x.norm_key === normTitle(t));
    if (clash) { toast(`「${clash.title}」와 같은 이름입니다. 합치기를 이용하세요`); return; }
    try { await backend.renameGroup(g.id, t); await reload(); toast('✓ 이름을 바꿨습니다'); }
    catch (e: any) { toast('실패: ' + e.message); }
  }

  const listed = live.filter(g => !q || normTitle(g.title).includes(normTitle(q))).sort((a, b) => a.title.localeCompare(b.title));

  return (
    <div className="two-col">
      <div className="card">
        <div className="card-head"><span className="card-title">같은 업무로 보이는 이름</span><span className="spacer" />
          <select className="select select-sm" value={threshold} onChange={e => setThreshold(Number(e.target.value))}>
            <option value={0.85}>아주 비슷한 것만</option><option value={0.7}>비슷한 것</option><option value={0.55}>조금 비슷한 것까지</option>
          </select></div>
        <div className="card-pad">
          <div className="callout info" style={{ marginBottom: 12 }}>띄어쓰기만 다른 이름은 이미 자동으로 합쳐졌습니다. 아래는 표기가 조금 다른 후보입니다. 같은 업무가 맞으면 남길 이름 쪽으로 합쳐주세요.</div>
          {pairs.map(({ a, b, s }) => (
            <div key={a.id + b.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, marginBottom: 8 }}>
              <div className="small muted" style={{ marginBottom: 6 }}>유사도 {Math.round(s * 100)}%</div>
              {[[a, b], [b, a]].map(([x, y]) => (
                <div key={x.id} className="row" style={{ marginBottom: 4 }}>
                  <span style={{ flex: 1 }}><b>{x.title}</b> <span className="small muted">{counts.get(x.id)}건</span></span>
                  {isLead && <button className="btn btn-sm" onClick={() => merge(y, x)}>이 이름으로 합치기</button>}
                </div>
              ))}
              <button className="btn btn-sm btn-ghost" onClick={() => setSkip(p => new Set(p).add(a.id + b.id))}>다른 업무예요</button>
            </div>
          ))}
          {!pairs.length && <div className="empty">후보가 없습니다</div>}
          {!isLead && <div className="small muted">합치기는 팀장만 할 수 있습니다</div>}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><span className="card-title">메인 업무 전체 ({live.length})</span><span className="spacer" />
          <input className="input" style={{ width: 160 }} placeholder="찾기" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div style={{ maxHeight: 640, overflowY: 'auto' }}>
          {listed.map(g => (
            <div key={g.id} className="row" style={{ padding: '7px 16px', borderBottom: '1px solid var(--border)' }}>
              <span style={{ flex: 1 }}>{g.title}</span><span className="small muted">{counts.get(g.id)}건</span>
              <button className="btn btn-sm btn-ghost" onClick={() => rename(g)}>이름 변경</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Kpis() {
  const { data, views, isLead, saveKpi, deleteKpi, people } = useApp();
  const activeKpis = data.kpis.filter(k => k.active);
  const [edit, setEdit] = useState<{ k: Kpi; owners: string[] } | null>(null);
  const year = new Date().getFullYear();
  const blank = (): Kpi => ({
    id: `K${Math.max(0, ...data.kpis.filter(k => k.id.startsWith('K')).map(k => Number(k.id.slice(1)) || 0)) + 1}`, year, category: '인재육성', title: '',
    owner_text: '', period: '연간', note: '', sort_order: data.kpis.length, active: true, status: 'approved', measure: '', target: '', weight: null,
    created_by: null, lead_comment: '', submitted_at: null, approved_at: null,
  });
  const ownersOf = (id: string) => data.kpiOwners.filter(o => o.kpi_id === id).map(o => o.profile_id);
  return (
    <div className="card">
      <div className="card-head"><span className="card-title">KPI ({activeKpis.length})</span><span className="spacer" />
        {isLead && <button className="btn btn-primary btn-sm" onClick={() => setEdit({ k: blank(), owners: [] })}>KPI 추가</button>}</div>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>번호</th><th>분류</th><th>KPI</th><th>담당</th><th>기간</th><th>연결 업무</th><th /></tr></thead>
          <tbody>
            {activeKpis.map(k => (
              <tr key={k.id}>
                <td><span className="badge badge-kpi">{k.id}</span>{k.status !== 'approved' && <div className="small muted">{KPI_STATUS_LABEL[k.status]}</div>}</td>
                <td className="small">{k.category}</td>
                <td>{k.title}{k.note && <div className="small muted">{k.note}</div>}</td>
                <td className="small">{ownersOf(k.id).map(id => data.profiles.find(p => p.id === id)?.name).join(', ')}</td>
                <td className="small">{k.period}</td>
                <td className="small">{views.filter(t => t.kpi_id === k.id).length}건</td>
                <td className="actions">{isLead && <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <button className="btn btn-sm" onClick={() => setEdit({ k, owners: ownersOf(k.id) })}>수정</button>
                  <button className="btn btn-sm btn-danger" onClick={() => { const n = views.filter(t => t.kpi_id === k.id).length; if (confirm(`「${k.id} ${k.title}」 KPI 를 삭제할까요?${n ? `\n연결된 업무 ${n}건은 일상 업무로 표시됩니다 (업무 자체는 그대로).` : ''}`)) deleteKpi(k.id); }}>삭제</button>
                </span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <Modal title={data.kpis.some(k => k.id === edit.k.id) ? 'KPI 수정' : 'KPI 추가'} onClose={() => setEdit(null)}
          actions={<><button className="btn" onClick={() => setEdit(null)}>취소</button>
            <button className="btn btn-primary" disabled={!edit.k.title.trim()} onClick={async () => {
              const names = edit.owners.map(id => data.profiles.find(p => p.id === id)?.name).join(',');
              await saveKpi({ ...edit.k, owner_text: edit.owners.length === data.profiles.length ? '공통' : names }, edit.owners);
              setEdit(null);
            }}>저장</button></>}>
          <div className="grid-2">
            <div className="field"><label>분류</label>
              <input className="input" list="kpi-cats" value={edit.k.category} onChange={e => setEdit({ ...edit, k: { ...edit.k, category: e.target.value } })} />
              <datalist id="kpi-cats">{[...new Set(data.kpis.map(k => k.category))].map(c => <option key={c} value={c} />)}</datalist></div>
            <div className="field"><label>기간</label>
              <select className="select" value={edit.k.period} onChange={e => setEdit({ ...edit, k: { ...edit.k, period: e.target.value } })}>
                {['연간', '상반기', '하반기', '1분기', '2분기', '3분기', '4분기'].map(p => <option key={p}>{p}</option>)}</select></div>
          </div>
          <div className="field"><label>KPI 내용</label><input className="input" value={edit.k.title} onChange={e => setEdit({ ...edit, k: { ...edit.k, title: e.target.value } })} /></div>
          <div className="field"><label>담당자</label>
            <div className="row">{people.map(p => (
              <label key={p.id} className="row small" style={{ gap: 5 }}>
                <input type="checkbox" checked={edit.owners.includes(p.id)} onChange={e => setEdit({ ...edit, owners: e.target.checked ? [...edit.owners, p.id] : edit.owners.filter(x => x !== p.id) })} />{p.name}
              </label>))}</div></div>
          <div className="field"><label>비고</label><input className="input" value={edit.k.note} onChange={e => setEdit({ ...edit, k: { ...edit.k, note: e.target.value } })} /></div>
        </Modal>
      )}
    </div>
  );
}

function People() {
  const { data, allProfiles, views, backend, reload, toast, isLead, me } = useApp();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', title: '팀원' as typeof TITLES[number], color: 'teal' });

  async function save(id: string, patch: Record<string, unknown>, ok = '✓ 저장되었습니다') {
    try { await backend.saveProfile({ id, ...patch }); await reload(); toast(ok); }
    catch (e: any) { toast('실패: ' + (e.message || e)); await reload(); }
  }
  async function add() {
    const email = form.email.trim().toLowerCase();
    if (!form.name.trim()) { toast('이름을 입력해주세요'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('이메일 형식을 확인해주세요'); return; }
    if (allProfiles.some(p => p.email?.toLowerCase() === email)) { toast('이미 등록된 이메일입니다'); return; }
    try {
      await backend.addProfile({ name: form.name.trim(), email, title: form.title, role: roleOfTitle(form.title), color: form.color });
      await reload(); toast(`✓ ${form.name} 님을 추가했습니다`);
      setAdding(false); setForm({ name: '', email: '', title: '팀원', color: 'teal' });
    } catch (e: any) { toast('실패: ' + (e.message || e)); }
  }
  async function resetLogin(id: string, name: string) {
    if (!confirm(`${name} 님의 로그인을 초기화할까요?\n업무·KPI·평가 기록은 그대로 남고, ${name} 님은 로그인 화면의 「처음 사용하시나요?」에서 비밀번호를 다시 만들면 됩니다.`)) return;
    try { await backend.resetLogin(id); await reload(); toast('✓ 로그인을 초기화했습니다'); }
    catch (e: any) { toast('실패: ' + (e.message || e)); }
  }
  const openCount = (id: string) => views.filter(t => t.assignee_id === id && t.status !== '완료').length;

  return (
    <>
      <div className="callout info" style={{ marginBottom: 14 }}>
        로그인은 여기 등록된 이메일로만 할 수 있습니다. 새 팀원은 추가 후 로그인 화면의 <b>「처음 사용하시나요?」</b>에서 직접 비밀번호를 만들면 됩니다.
        퇴사·이동한 팀원은 <b>비활성</b>으로 바꾸면 로그인과 담당자 목록에서 빠지고, 지난 업무·평가 기록은 그대로 남습니다.
        직책을 <b>대표</b>로 등록하면 <b>조회만</b> 할 수 있습니다 (대시보드·팀원별 업무·팀 합본·회의록·성과 리포트, 회의록 알림 메일 받음). 담당자·참석자 목록에는 나오지 않습니다.
      </div>
      <div className="card">
        <div className="card-head"><span className="card-title">팀원 ({data.profiles.filter(p => p.active).length}명)</span><span className="spacer" />
          {isLead && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>+ 팀원 추가</button>}</div>
        <div className="people-admin">
          {allProfiles.map(p => (
            <div key={p.id} className={`pa-row${p.active ? '' : ' inactive'}`}>
              <div className="pa-who">
                <Avatar name={p.name} color={p.color} size={32} />
                <div style={{ minWidth: 0 }}>
                  <div><b>{p.name}</b>{p.id === me?.id && <span className="small muted"> (나)</span>}{!p.active && <span className="badge badge-soft" style={{ marginLeft: 6 }}>비활성</span>}</div>
                  <div className="small muted">{p.role === 'viewer' ? '조회만' : `진행 중 업무 ${openCount(p.id)}건`} · {p.auth_user_id ? '✓ 가입함' : '아직 가입 전'}</div>
                </div>
              </div>
              {isLead ? (
                <div className="pa-fields">
                  <label><span>직책</span>
                    <select className="select select-sm" value={titleOf(p)} title="팀장·실장은 KPI 승인·평가·팀원 관리 권한, 대표는 조회만"
                      onChange={e => { const t = e.target.value; save(p.id, { title: t, role: roleOfTitle(t) }, `✓ ${p.name} 님 직책을 ${t}(으)로 바꿨습니다`); }}>
                      {TITLES.map(t => <option key={t}>{t}</option>)}
                    </select></label>
                  <label className="pa-email"><span>로그인 이메일</span>
                    <input className="input" defaultValue={p.email || ''} placeholder="회사 이메일" disabled={!!p.auth_user_id}
                      title={p.auth_user_id ? '가입 후에는 바꿀 수 없습니다. 바꾸려면 로그인 초기화 후 수정하세요' : ''}
                      onBlur={e => { const v = e.target.value.trim().toLowerCase(); if (v !== (p.email || '')) save(p.id, { email: v || null }); }} /></label>
                  <label><span>색</span>
                    <select className="select select-sm" value={p.color} onChange={e => save(p.id, { color: e.target.value })}>{COLORS.map(c => <option key={c}>{c}</option>)}</select></label>
                  <div className="pa-actions">
                    {p.auth_user_id && p.id !== me?.id && <button className="btn btn-sm" onClick={() => resetLogin(p.id, p.name)}>로그인 초기화</button>}
                    {p.id !== me?.id && (p.active
                      ? <button className="btn btn-sm btn-danger" onClick={() => { if (confirm(`${p.name} 님을 비활성으로 바꿀까요?\n진행 중 업무 ${openCount(p.id)}건은 그대로 남으니 필요하면 담당자를 바꿔주세요.`)) save(p.id, { active: false }, '비활성으로 바꿨습니다'); }}>비활성</button>
                      : <button className="btn btn-sm" onClick={() => save(p.id, { active: true }, '✓ 다시 활성화했습니다')}>다시 활성화</button>)}
                  </div>
                </div>
              ) : (
                <div className="small muted">{titleOf(p)} · {p.email}</div>
              )}
            </div>
          ))}
        </div>
      </div>
      {adding && (
        <Modal title="팀원 추가" onClose={() => setAdding(false)}
          actions={<><button className="btn" onClick={() => setAdding(false)}>취소</button><button className="btn btn-primary" onClick={add}>추가</button></>}>
          <div className="field"><label>이름</label><input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} autoFocus /></div>
          <div className="field"><label>회사 이메일 (로그인에 사용)</label><input className="input" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="name@computer.co.kr" /></div>
          <div className="grid-2">
            <div className="field"><label>직책</label>
              <select className="select" value={form.title} onChange={e => setForm({ ...form, title: e.target.value as typeof TITLES[number] })}>{TITLES.map(t => <option key={t}>{t}</option>)}</select>
              <div className="hint">팀장·실장은 관리 권한, 대표는 조회만 가능합니다</div></div>
            <div className="field"><label>색</label>
              <select className="select" value={form.color} onChange={e => setForm({ ...form, color: e.target.value })}>{COLORS.map(c => <option key={c}>{c}</option>)}</select></div>
          </div>
          <div className="small muted">추가한 뒤 그 팀원에게 사이트 주소와 「처음 사용하시나요?」로 비밀번호를 만들라고 알려주세요.</div>
        </Modal>
      )}
    </>
  );
}

function DataTools() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <div className="two-col">
      <div className="card card-pad">
        <div className="card-title" style={{ marginBottom: 6 }}>엑셀로 내려받기</div>
        <p className="small muted" style={{ marginBottom: 12 }}>전체 업무를 엑셀 파일로 저장합니다 (기존 구글시트와 같은 칸 구성, 쓰지 않던 '막힌 점' 칸은 뺌).</p>
        <button className="btn" onClick={() => exportExcel(app.views, app.data)}>{Icon.download} 내려받기</button>
      </div>
      <div className="card card-pad">
        <div className="card-title" style={{ marginBottom: 6 }}>엑셀로 한꺼번에 올리기</div>
        <p className="small muted" style={{ marginBottom: 12 }}>첫 줄에 mainTitle, subTitle, member, status, start, end, note (또는 메인 업무, 서브 업무, 담당자, 상태, 시작일, 마감일, 비고) 칸이 있는 파일.</p>
        <label className="btn btn-primary" style={{ opacity: busy ? .5 : 1 }}>
          {Icon.upload} {busy ? '올리는 중…' : '파일 선택'}
          <input type="file" accept=".xlsx,.csv" hidden disabled={busy} onChange={async e => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            setBusy(true);
            try { const n = await importExcel(f, app); app.toast(`✓ ${n}건 올렸습니다`); }
            catch (err: any) { app.toast('실패: ' + err.message); }
            finally { setBusy(false); }
          }} />
        </label>
      </div>
    </div>
  );
}
