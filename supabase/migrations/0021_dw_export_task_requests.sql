-- 0021 사내 서버(DW) 자동 복사에 확인 요청 표(task_requests, 0019) 추가 (2026-12-15 배포 때)
-- 0020 의 dw_export 와 같고, 'task_requests' 한 줄만 더함. 데이터는 읽기만 함.
-- 사내 서버는 묶음 안의 모르는 표를 무시하므로, 사내 쪽(importer TABLES·사내 DB 구조)보다 먼저 적용해도 안전.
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
    'task_requests', (select json_agg(x order by x.task_id) from public.task_requests x),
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
