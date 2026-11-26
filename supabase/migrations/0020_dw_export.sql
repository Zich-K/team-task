-- 0020 사내 서버(DW) 자동 복사용 내보내기 함수 (2026-11-26, 사용자·회사 승인: VPN 준비 전까지 임시)
-- 팀원은 외부망(이 DB)에 입력 → 사내 서버가 10분마다 이 함수를 불러 전체를 받아 사내 DB 를 교체 (사내 사이트는 보기 전용)
-- 열쇠가 맞아야만 돌려줌. 열쇠 원문은 사내 DB 에만 있고 여기엔 해시(sha256)만 둠
-- 데이터는 읽기만 함 (운영 데이터 변경 없음). 전환이 끝나면 drop function public.dw_export(text); 로 지움
create or replace function public.dw_export(p_key text)
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if p_key is null or encode(extensions.digest(p_key, 'sha256'), 'hex') <> '03fcaa925adc115438c0c21deb1a5e6c95d1d4e75efeb9f14258ba35d4ad7797' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return (select json_build_object(
    'tasks', (select json_agg(x order by x.id) from public.tasks x),
    'task_history', (select json_agg(x order by x.id) from public.task_history x),
    'task_groups', (select json_agg(x order by x.id) from public.task_groups x),
    'profiles', (select json_agg(x order by x.id) from public.profiles x),
    'app_settings', (select json_agg(x) from public.app_settings x),
    'calendar_events', (select json_agg(x) from public.calendar_events x),
    'evaluation_items', (select json_agg(x) from public.evaluation_items x),
    'evaluations', (select json_agg(x) from public.evaluations x),
    'holidays', (select json_agg(x) from public.holidays x),
    'kpi_owners', (select json_agg(x) from public.kpi_owners x),
    'kpi_reviews', (select json_agg(x) from public.kpi_reviews x),
    'kpis', (select json_agg(x) from public.kpis x),
    'meeting_items', (select json_agg(x) from public.meeting_items x),
    'meeting_mails', (select json_agg(x) from public.meeting_mails x),
    'meetings', (select json_agg(x) from public.meetings x),
    'notice_mails', (select json_agg(x) from public.notice_mails x),
    'private_settings', (select json_agg(x) from public.private_settings x),
    'task_mails', (select json_agg(x) from public.task_mails x),
    'auth_users', (select json_agg(json_build_object('id', u.id, 'email', u.email, 'encrypted_password', u.encrypted_password,
        'email_confirmed_at', u.email_confirmed_at, 'last_sign_in_at', u.last_sign_in_at,
        'raw_user_meta_data', coalesce(u.raw_user_meta_data, '{}'::jsonb), 'created_at', u.created_at, 'updated_at', u.updated_at)) from auth.users u),
    'seq_personal_kpi', (select json_build_object('last_value', last_value, 'is_called', is_called) from public.personal_kpi_seq),
    'copied_at', now()
  )::text);
end
$$;

revoke all on function public.dw_export(text) from public;
grant execute on function public.dw_export(text) to anon, authenticated;
