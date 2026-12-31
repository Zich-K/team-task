// 팀 업무관리 메일 알림. DB 가 바로 부르고(?kick=1), 5분마다 예약 작업도 부른다.
//  - 회의록 메일 (migration 0013): 회의록이 최종 저장되면 팀원 전원에게. meeting_mails 대기열
//  - 업무 배정 메일 (migration 0017): 다른 사람이 나를 담당자로 넣으면 나에게. task_mails 대기열
//  - 알림 3종 (migration 0018): 남이 내 업무를 바꿈 · 평가 공개 · 평일 아침 마감 요약. notice_mails 대기열
//  - 확인 요청 (migration 0019): 요청 → 담당자('[확인 요청]', task_mails), 완료 보고 → 요청한 팀장(notice_mails)
//  - 경영기획TASK(옛 실장·대표 공유, migration 0023): 명단의 한 분이 올리면 다른 분들에게 ('[경영기획TASK]', exec_mails, 3분 묶음)
//    경영기획TASK만 보시는 분(조회 권한 + 명단 = 대표님)께는 회의록·업무 메일을 보내지 않는다 (0024)
//
// 메일은 MDD 프로젝트의 mail-relay 함수를 거쳐 회사 noreply@ 로 나간다 — 회사 메일 앱 정보는
// 그쪽에만 있다. 열쇠는 private_settings.mail_relay_token.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const RELAY_URL = 'https://lpzicdsbwbnjphuraeao.supabase.co/functions/v1/mail-relay';
// MDD 프로젝트의 공개(anon) 키 — 함수 입구 통과용. 실제 권한 확인은 열쇠로 한다
const RELAY_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxwemljZHNid2JuanBodXJhZWFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk0MzQxNTcsImV4cCI6MjEwNTAxMDE1N30.UMk1CjOIST_GwKCS1dP1xiYlLfpw6nkSlye8diRSdUU';
const APP_URL = Deno.env.get('APP_URL') || 'https://zich-k.github.io/team-task/v2/';
// 할 일은 회의록 저장 뒤 이어서 저장되므로 잠깐 기다렸다가 읽는다
const KICK_SETTLE_MS = 10_000;
const MAX_TEXT = 2000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const FONT = "'Malgun Gothic','맑은 고딕',Apple SD Gothic Neo,-apple-system,sans-serif";
const INK = '#25282b';

const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const clip = s => { const t = String(s ?? '').trim(); return t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + ' …' : t; };
const multiline = s => esc(clip(s)).replaceAll('\n', '<br>');

// 한국 시간 'YYYY-MM-DD HH:mm'
function kst(iso) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString();
  return d.slice(0, 10) + ' ' + d.slice(11, 16);
}

function section(label, inner) {
  return '<tr><td style="padding:20px 0 0 0">' +
    '<div style="font-family:' + FONT + ';font-size:13px;font-weight:bold;color:' + INK + ';padding-bottom:6px">' + esc(label) + '</div>' +
    inner + '</td></tr>';
}

function textBox(html) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#f7f8f9" style="background:#f7f8f9;padding:12px 16px;font-family:' + FONT + ';font-size:14px;color:' + INK + ';line-height:1.6">' + html + '</td>' +
    '</tr></table>';
}

// Outlook(데스크톱)이 div 여백·배경을 무시하므로 MDD 메일처럼 표로만 그린다
export function buildMail({ meeting, items, actor, attendees, groupTitle }) {
  const info = [
    ['회의명', meeting.title],
    ['일시', kst(meeting.meeting_at)],
    ['정기 회의', meeting.series],
    ['관련 업무', groupTitle],
    ['참석자', [attendees.join(', '), meeting.external_attendees].filter(Boolean).join(' / ')],
    ['작성자', actor],
  ].filter(r => r[1]);
  const infoRows = info.map((r, i) =>
    '<tr>' +
    '<td width="80" valign="top" style="padding:9px 0;' + (i < info.length - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';font-size:13px;color:#75787b">' + esc(r[0]) + '</td>' +
    '<td valign="top" style="padding:9px 0;' + (i < info.length - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';font-size:13.5px;color:' + INK + ';font-weight:bold">' + esc(r[1]) + '</td>' +
    '</tr>').join('');

  const todo = items.length
    ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #c5c8cb">' +
      '<tr>' + ['할 일', '담당', '기한'].map((h, i) =>
        '<td' + (i ? ' width="' + (i === 1 ? 80 : 90) + '"' : '') + ' bgcolor="#f7f8f9" style="background:#f7f8f9;padding:7px 8px;border-bottom:1px solid #c5c8cb;font-family:' + FONT + ';font-size:12px;color:#75787b">' + h + '</td>').join('') + '</tr>' +
      items.map(it =>
        '<tr>' +
        '<td valign="top" style="padding:8px;border-bottom:1px solid #edf0f3;font-family:' + FONT + ';font-size:13.5px;color:' + INK + '">' + esc(it.content) + '</td>' +
        '<td valign="top" style="padding:8px;border-bottom:1px solid #edf0f3;font-family:' + FONT + ';font-size:13px;color:' + INK + '">' + esc(it.assignee || '-') + '</td>' +
        '<td valign="top" style="padding:8px;border-bottom:1px solid #edf0f3;font-family:' + FONT + ';font-size:13px;color:' + INK + '">' + esc(it.due_date || '-') + '</td>' +
        '</tr>').join('') +
      '</table>'
    : '';

  const title = (actor ? actor + ' 님이 ' : '') + '회의록을 등록했습니다';
  const link = APP_URL + '#meetings';

  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(meeting.title) + '</title></head>' +
    '<body style="margin:0;padding:0;background:#edf0f3">' +
    '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">' + esc(title + ' · ' + meeting.title) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf0f3" style="background:#edf0f3"><tr><td align="center" style="padding:28px 12px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">' +
    '<tr><td bgcolor="' + INK + '" style="background:' + INK + ';padding:18px 28px">' +
    '<div style="font-family:' + FONT + ';font-size:17px;font-weight:bold;color:#ffffff">팀 업무관리</div>' +
    '<div style="font-family:' + FONT + ';font-size:12px;color:#b8babd;padding-top:2px">회의록 알림</div>' +
    '</td></tr>' +
    '<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:28px 28px 24px 28px;border-left:1px solid #c5c8cb;border-right:1px solid #c5c8cb">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    '<tr><td style="padding:0 0 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#eaeef2" style="background:#eaeef2;padding:4px 10px;border-radius:4px;font-family:' + FONT + ';font-size:12px;font-weight:bold;color:#3a5068">회의록</td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:0 0 18px 0;font-family:' + FONT + ';font-size:20px;font-weight:bold;color:' + INK + ';line-height:1.4">' + esc(title) + '</td></tr>' +
    '<tr><td style="border-top:2px solid ' + INK + ';padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + infoRows + '</table></td></tr>' +
    (clip(meeting.agenda) ? section('안건', textBox(multiline(meeting.agenda))) : '') +
    (clip(meeting.decisions) ? section('결정 사항', textBox(multiline(meeting.decisions))) : '') +
    (todo ? section('할 일', todo) : '') +
    '<tr><td style="padding:24px 0 4px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="' + INK + '" style="background:' + INK + ';padding:12px 26px;border-radius:6px">' +
    '<a href="' + esc(link) + '" style="font-family:' + FONT + ';font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block">회의록 보기 &rarr;</a>' +
    '</td></tr></table></td></tr>' +
    '</table></td></tr>' +
    '<tr><td bgcolor="#f7f8f9" style="background:#f7f8f9;padding:16px 28px;border:1px solid #c5c8cb;border-top:0;font-family:' + FONT + ';font-size:12px;color:#75787b;line-height:1.7">' +
    '[답장]을 누르면 작성자에게 메일이 갑니다.<br>회의 메모 등 전체 내용은 팀 업무관리 사이트에서 확인해 주세요.' +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
}

// ── 업무 배정 메일 (migration 0017) ──
// 한 사람이 몇 초 사이에 같은 사람에게 여러 건을 배정하면 한 통으로 묶어 보낸다.
// request: 확인 요청 (migration 0019) — 같은 틀에 문구만 바꾼다
export function buildTaskMail({ actor, tasks, test, request }) {
  const n = tasks.length;
  const kindLabel = request ? '확인 요청' : '업무 배정';
  const title = (actor ? actor + ' 님이 ' : '') + (request
    ? (n > 1 ? '업무 ' + n + '건의 확인을 요청했습니다' : '업무 확인을 요청했습니다')
    : (n > 1 ? '업무 ' + n + '건을 배정했습니다' : '업무를 배정했습니다'));
  const rows = tasks.map((t, i) =>
    '<tr>' +
    '<td valign="top" style="padding:10px 8px;' + (i < n - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';color:' + INK + '">' +
    '<div style="font-size:12px;color:#75787b;padding-bottom:2px">' + esc(t.main) + '</div>' +
    '<div style="font-size:14px;font-weight:bold">' + esc(t.sub || t.main) + '</div>' +
    (t.note ? '<div style="font-size:12.5px;color:#55585b;padding-top:3px">' + multiline(t.note) + '</div>' : '') +
    '</td>' +
    '<td width="90" valign="top" style="padding:10px 8px;' + (i < n - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';font-size:13px;color:' + INK + '">' + esc(t.due || '-') + '</td>' +
    '<td width="64" valign="top" style="padding:10px 8px;' + (i < n - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';font-size:13px;color:' + INK + '">' + esc(t.status) + '</td>' +
    '<td width="56" valign="top" style="padding:10px 8px;' + (i < n - 1 ? 'border-bottom:1px solid #edf0f3;' : '') + 'font-family:' + FONT + ';font-size:13px;color:' + INK + '">' + esc(t.kpi || '-') + '</td>' +
    '</tr>').join('');
  const table = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ' + INK + '">' +
    '<tr>' + ['업무', '마감', '상태', 'KPI'].map(h =>
      '<td bgcolor="#f7f8f9" style="background:#f7f8f9;padding:7px 8px;border-bottom:1px solid #c5c8cb;font-family:' + FONT + ';font-size:12px;color:#75787b">' + h + '</td>').join('') + '</tr>' +
    rows + '</table>';
  const link = APP_URL + (request ? '#dashboard' : '#members');

  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + kindLabel + '</title></head>' +
    '<body style="margin:0;padding:0;background:#edf0f3">' +
    '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">' + esc(title + ' · ' + (tasks[0].sub || tasks[0].main)) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf0f3" style="background:#edf0f3"><tr><td align="center" style="padding:28px 12px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">' +
    '<tr><td bgcolor="' + INK + '" style="background:' + INK + ';padding:18px 28px">' +
    '<div style="font-family:' + FONT + ';font-size:17px;font-weight:bold;color:#ffffff">팀 업무관리</div>' +
    '<div style="font-family:' + FONT + ';font-size:12px;color:#b8babd;padding-top:2px">' + kindLabel + ' 알림</div>' +
    '</td></tr>' +
    '<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:28px 28px 24px 28px;border-left:1px solid #c5c8cb;border-right:1px solid #c5c8cb">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    (test ? '<tr><td style="padding:0 0 12px 0;font-family:' + FONT + ';font-size:12.5px;color:#9b3b36">시험 발송입니다 — 실제로 배정된 업무가 아닙니다.</td></tr>' : '') +
    '<tr><td style="padding:0 0 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#eaeef2" style="background:#eaeef2;padding:4px 10px;border-radius:4px;font-family:' + FONT + ';font-size:12px;font-weight:bold;color:#3a5068">' + kindLabel + '</td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:0 0 18px 0;font-family:' + FONT + ';font-size:20px;font-weight:bold;color:' + INK + ';line-height:1.4">' + esc(title) + '</td></tr>' +
    '<tr><td style="padding:0">' + table + '</td></tr>' +
    (request ? '<tr><td style="padding:16px 0 0 0">' + textBox(
      '사이트 대시보드의 <b>확인 요청</b>에서 <b>[확인]</b>을 눌러 주세요.<br>' +
      '일을 마치면 <b>[완료 보고]</b>로 한 줄 메모를 남기면 요청한 분께 알림이 갑니다.') + '</td></tr>' : '') +
    '<tr><td style="padding:24px 0 4px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="' + INK + '" style="background:' + INK + ';padding:12px 26px;border-radius:6px">' +
    '<a href="' + esc(link) + '" style="font-family:' + FONT + ';font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block">' + (request ? '확인하러 가기' : '내 업무 보기') + ' &rarr;</a>' +
    '</td></tr></table></td></tr>' +
    '</table></td></tr>' +
    '<tr><td bgcolor="#f7f8f9" style="background:#f7f8f9;padding:16px 28px;border:1px solid #c5c8cb;border-top:0;font-family:' + FONT + ';font-size:12px;color:#75787b;line-height:1.7">' +
    '[답장]을 누르면 ' + (request ? '요청한' : '배정한') + ' 사람에게 메일이 갑니다.<br>업무 내용·마감은 팀 업무관리 사이트에서 바꿀 수 있습니다.' +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
}

// ── 알림 메일 3종 (migration 0018) ──
// 셋 다 같은 틀: 머리(종류) · 제목 · 본문 표 · 버튼 · 꼬리말
function shell({ kind, title, body, button, link, foot, test, preheader }) {
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(kind) + '</title></head>' +
    '<body style="margin:0;padding:0;background:#edf0f3">' +
    '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">' + esc(preheader || title) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#edf0f3" style="background:#edf0f3"><tr><td align="center" style="padding:28px 12px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">' +
    '<tr><td bgcolor="' + INK + '" style="background:' + INK + ';padding:18px 28px">' +
    '<div style="font-family:' + FONT + ';font-size:17px;font-weight:bold;color:#ffffff">팀 업무관리</div>' +
    '<div style="font-family:' + FONT + ';font-size:12px;color:#b8babd;padding-top:2px">' + esc(kind) + ' 알림</div>' +
    '</td></tr>' +
    '<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:28px 28px 24px 28px;border-left:1px solid #c5c8cb;border-right:1px solid #c5c8cb">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    (test ? '<tr><td style="padding:0 0 12px 0;font-family:' + FONT + ';font-size:12.5px;color:#9b3b36">시험 발송입니다 — 실제 상황이 아닙니다.</td></tr>' : '') +
    '<tr><td style="padding:0 0 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="#eaeef2" style="background:#eaeef2;padding:4px 10px;border-radius:4px;font-family:' + FONT + ';font-size:12px;font-weight:bold;color:#3a5068">' + esc(kind) + '</td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:0 0 18px 0;font-family:' + FONT + ';font-size:20px;font-weight:bold;color:' + INK + ';line-height:1.4">' + esc(title) + '</td></tr>' +
    body +
    '<tr><td style="padding:24px 0 4px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td bgcolor="' + INK + '" style="background:' + INK + ';padding:12px 26px;border-radius:6px">' +
    '<a href="' + esc(link) + '" style="font-family:' + FONT + ';font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block">' + esc(button) + ' &rarr;</a>' +
    '</td></tr></table></td></tr>' +
    '</table></td></tr>' +
    '<tr><td bgcolor="#f7f8f9" style="background:#f7f8f9;padding:16px 28px;border:1px solid #c5c8cb;border-top:0;font-family:' + FONT + ';font-size:12px;color:#75787b;line-height:1.7">' + foot + '</td></tr>' +
    '</table></td></tr></table></body></html>';
}

const cell = (html, opts = {}) =>
  '<td' + (opts.width ? ' width="' + opts.width + '"' : '') + ' valign="top" style="padding:' + (opts.pad || '9px 8px') + ';' +
  (opts.last ? '' : 'border-bottom:1px solid #edf0f3;') + 'font-family:' + FONT + ';font-size:' + (opts.size || 13) + 'px;color:' + (opts.color || INK) +
  (opts.bold ? ';font-weight:bold' : '') + '">' + html + '</td>';
const headRow = (cols) => '<tr>' + cols.map(([h, w]) =>
  '<td' + (w ? ' width="' + w + '"' : '') + ' bgcolor="#f7f8f9" style="background:#f7f8f9;padding:7px 8px;border-bottom:1px solid #c5c8cb;font-family:' + FONT + ';font-size:12px;color:#75787b">' + h + '</td>').join('') + '</tr>';
const grid = (inner) => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ' + INK + '">' + inner + '</table>';
const taskLabel = (main, name) =>
  (main ? '<div style="font-size:12px;color:#75787b;padding-bottom:2px">' + esc(main) + '</div>' : '') +
  '<div style="font-size:14px;font-weight:bold">' + esc(name || main) + '</div>';

const PRIORITY = { 1: '높음', 2: '보통', 3: '낮음' };
const FIELD_LABEL = {
  name: '업무명', group_id: '메인 업무', status: '상태', start_date: '시작일', end_date: '마감일',
  note: '메모', block_note: '막힌 점', priority: '우선순위', assignee_id: '담당자', deleted: '삭제',
};
const FIELD_ORDER = ['deleted', 'assignee_id', 'status', 'end_date', 'start_date', 'name', 'group_id', 'priority', 'block_note', 'note'];

// 업무 변경: tasks = [{ main, name, changes: [{ field, before, after }] }]
export function buildChangeMail({ actor, tasks, test }) {
  const n = tasks.length;
  const title = (actor ? actor + ' 님이 ' : '') + '내 업무' + (n > 1 ? ' ' + n + '건' : '') + '을 바꿨습니다';
  const rows = tasks.map((t, i) => {
    const last = i === n - 1;
    const lines = t.changes.map(c =>
      c.field === 'deleted'
        ? '<div style="padding:2px 0;color:#9b3b36;font-weight:bold">업무가 삭제되었습니다</div>'
        : '<div style="padding:2px 0"><span style="color:#75787b">' + esc(FIELD_LABEL[c.field]) + '</span>&nbsp; ' +
          '<span style="color:#9a9da0;text-decoration:line-through">' + multiline(c.before || '(없음)') + '</span>' +
          ' &rarr; <b>' + multiline(c.after || '(없음)') + '</b></div>').join('');
    return '<tr>' + cell(taskLabel(t.main, t.name), { last, width: 200, pad: '10px 8px' }) + cell(lines, { last, pad: '10px 8px', size: 13 }) + '</tr>';
  }).join('');
  return shell({
    kind: '업무 변경', title, test,
    preheader: title + ' · ' + (tasks[0].name || tasks[0].main),
    body: '<tr><td style="padding:0">' + grid(headRow([['업무', 200], ['바뀐 내용']]) + rows) + '</td></tr>',
    button: '내 업무 보기', link: APP_URL + '#members',
    foot: '[답장]을 누르면 바꾼 사람에게 메일이 갑니다.<br>내가 직접 바꾼 내용은 메일로 보내지 않습니다.',
  });
}

// 평가 공개: 점수·의견은 메일에 넣지 않는다
export function buildEvalMail({ actor, label, test }) {
  const title = label + ' 평가가 공개되었습니다';
  return shell({
    kind: '평가 공개', title, test,
    body: '<tr><td style="padding:0">' + textBox(
      esc((actor ? actor + ' 님이 ' : '팀장님이 ') + label + ' 평가를 공개했습니다.') + '<br>' +
      '등급과 의견은 팀 업무관리 사이트의 <b>평가</b> 메뉴에서 확인해 주세요.') + '</td></tr>',
    button: '내 평가 보기', link: APP_URL + '#eval',
    foot: '평가 내용은 보안을 위해 메일에 담지 않습니다.<br>[답장]을 누르면 공개한 사람에게 메일이 갑니다.',
  });
}

// 완료 보고 (migration 0019): 확인 요청한 업무를 담당자가 끝냄
export function buildDoneMail({ actor, main, name, note, test }) {
  const title = (actor ? actor + ' 님이 ' : '') + '확인 요청한 업무를 완료했습니다';
  return shell({
    kind: '완료 보고', title, test,
    preheader: title + ' · ' + (name || main),
    body: '<tr><td style="padding:0">' + grid(headRow([['업무']]) + '<tr>' + cell(taskLabel(main, name), { last: true, pad: '10px 8px' }) + '</tr>') + '</td></tr>' +
      section('완료 메모', textBox(note ? multiline(note) : '<span style="color:#75787b">(메모 없음)</span>')),
    button: '대시보드 보기', link: APP_URL + '#dashboard',
    foot: '[답장]을 누르면 완료한 사람에게 메일이 갑니다.<br>내가 요청한 업무가 끝나면 알려 드립니다.',
  });
}

// 아침 마감 요약: sections = [{ label, tone, tasks: [{ main, name, due, dday, status }] }]
export function buildDigestMail({ name, dayLabel, sections, test }) {
  const total = sections.reduce((s, x) => s + x.tasks.length, 0);
  const title = (name ? name + ' 님, ' : '') + '챙겨야 할 업무가 ' + total + '건 있습니다';
  const body = sections.filter(s => s.tasks.length).map(s => {
    const rows = s.tasks.map((t, i) => {
      const last = i === s.tasks.length - 1;
      return '<tr>' + cell(taskLabel(t.main, t.name), { last, pad: '10px 8px' }) +
        cell(esc(t.due), { last, width: 84 }) +
        cell(esc(t.dday), { last, width: 64, bold: true, color: s.tone === 'late' ? '#b3261e' : INK }) +
        cell(esc(t.status), { last, width: 60 }) + '</tr>';
    }).join('');
    return section(s.label + ' ' + s.tasks.length + '건',
      grid(headRow([['업무'], ['마감', 84], ['남은 날', 64], ['상태', 60]]) + rows));
  }).join('');
  return shell({
    kind: '마감 요약', title, test,
    preheader: dayLabel + ' · ' + sections.filter(s => s.tasks.length).map(s => s.label + ' ' + s.tasks.length).join(', '),
    body,
    button: '내 업무 보기', link: APP_URL + '#members',
    foot: '평일 아침마다 마감이 지났거나 오늘·3영업일 안에 마감인 내 업무를 보내 드립니다 (완료한 업무 제외).<br>' +
      '마감일이나 상태를 바꾸면 다음 날부터 반영됩니다.',
  });
}

const todayKST = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const addDay = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dow = iso => new Date(iso + 'T00:00:00Z').getUTCDay();

async function sendNoticeMails(admin, token, profiles) {
  const { data: rows, error } = await admin.rpc('claim_notice_mails');
  if (error) return { error: error.message };
  if (!rows?.length) return { sent: 0 };

  const done = (ids, patch) => admin.from('notice_mails').update(patch).in('id', ids);
  if (!token) {
    await done(rows.map(r => r.id), { status: 'skipped', error: '메일 중계 열쇠가 없습니다 (private_settings.mail_relay_token).' });
    return { skipped: rows.length };
  }
  const byId = new Map((profiles || []).map(p => [p.id, p]));
  const canReceive = p => p && p.active && p.email && p.role !== 'viewer';
  let sent = 0, failed = 0, skipped = 0;

  const send = async (ids, to, subject, html, actor) => {
    try {
      const err = await relay(token, {
        to: [to.email.trim()], subject, html,
        replyTo: actor?.email ? { email: actor.email, name: actor.name } : undefined,
      });
      if (err) { await done(ids, { status: 'failed', recipients: [to.email.trim()], error: err }); failed += ids.length; }
      else { await done(ids, { status: 'sent', recipients: [to.email.trim()], sent_at: new Date().toISOString(), error: null }); sent += ids.length; }
    } catch (e) {
      await done(ids, { status: 'failed', error: String(e?.message || e).slice(0, 500) });
      failed += ids.length;
    }
  };
  const skip = async (ids, why) => { await done(ids, { status: 'skipped', error: why }); skipped += ids.length; };

  // ── 업무 변경 ──
  const changes = rows.filter(r => r.kind === 'task_changed');
  if (changes.length) {
    const taskIds = [...new Set(changes.map(r => r.task_id))];
    const { data: tasks } = await admin.from('tasks').select('id, group_id, sub_title, title').in('id', taskIds);
    const taskById = new Map((tasks || []).map(t => [t.id, t]));
    const groupIds = new Set((tasks || []).map(t => t.group_id));
    for (const r of changes) for (const side of [r.before, r.after]) if (side?.group_id) groupIds.add(side.group_id);
    const { data: groups } = await admin.from('task_groups').select('id, title').in('id', [...groupIds]);
    const groupTitle = new Map((groups || []).map(g => [g.id, g.title]));

    // 회의록에서 바꾼 담당·마감은 회의록 메일에 이미 나갔으면 뺀다
    const { data: links } = await admin.from('meeting_items').select('task_id, meeting_id').in('task_id', taskIds);
    const meetingIds = [...new Set((links || []).map(l => l.meeting_id))];
    const { data: mmails } = meetingIds.length
      ? await admin.from('meeting_mails').select('meeting_id, created_at, status').in('meeting_id', meetingIds)
      : { data: [] };
    const viaMeeting = r => (links || []).some(l => l.task_id === r.task_id && (mmails || []).some(m =>
      m.meeting_id === l.meeting_id && m.status !== 'skipped' && Math.abs(new Date(m.created_at) - new Date(r.created_at)) < 30 * 60_000));

    const show = (field, v) => {
      if (v === null || v === undefined || v === '') return '';
      if (field === 'group_id') return groupTitle.get(v) || '';
      if (field === 'assignee_id') return byId.get(v)?.name || '';
      if (field === 'priority') return PRIORITY[v] || String(v);
      return String(v);
    };

    const bundles = new Map(); // 받는 사람|고친 사람|시험 → [rows]
    for (const r of changes) {
      const key = r.recipient_id + '|' + (r.actor_id || '') + '|' + r.test;
      if (!bundles.has(key)) bundles.set(key, []);
      bundles.get(key).push(r);
    }
    for (const list of bundles.values()) {
      const ids = list.map(r => r.id);
      const to = byId.get(list[0].recipient_id);
      const actor = byId.get(list[0].actor_id);
      const test = list[0].test;
      if (!canReceive(to)) { await skip(ids, '받을 사람이 없거나 메일 주소가 없습니다.'); continue; }

      // 업무별로 칸마다 처음 값 → 마지막 값
      const perTask = new Map();
      for (const r of [...list].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))) {
        if (!test && viaMeeting(r)) { delete r.before?.assignee_id; delete r.before?.end_date; }
        if (!perTask.has(r.task_id)) perTask.set(r.task_id, new Map());
        const m = perTask.get(r.task_id);
        for (const f of Object.keys(r.before || {})) {
          if (!m.has(f)) m.set(f, { before: r.before[f], after: r.after?.[f] });
          else m.get(f).after = r.after?.[f];
        }
      }
      const items = [];
      for (const [taskId, m] of perTask) {
        const t = taskById.get(taskId);
        if (!t) continue;
        const list2 = FIELD_ORDER
          .filter(f => m.has(f) && JSON.stringify(m.get(f).before ?? null) !== JSON.stringify(m.get(f).after ?? null))
          .map(f => ({ field: f, before: show(f, m.get(f).before), after: show(f, m.get(f).after) }));
        // 삭제되었으면 다른 칸은 보이지 않게
        const deleted = list2.find(c => c.field === 'deleted' && m.get('deleted').after === true);
        if (deleted) items.push({ main: groupTitle.get(t.group_id) || '', name: t.sub_title || t.title, changes: [deleted] });
        else if (list2.length) items.push({ main: groupTitle.get(t.group_id) || '', name: t.sub_title || t.title, changes: list2.filter(c => c.field !== 'deleted') });
      }
      if (!items.length) { await skip(ids, '바뀐 내용이 원래대로 돌아왔거나 회의록 메일에 포함되었습니다.'); continue; }
      const subject = (test ? '[시험 발송] ' : '') + '[업무 변경] ' +
        (items.length > 1 ? (actor?.name ? actor.name + '님이 ' : '') + '내 업무 ' + items.length + '건을 바꿨습니다' : items[0].name || items[0].main);
      await send(ids, to, subject, buildChangeMail({ actor: actor?.name || '', tasks: items, test }), actor);
    }
  }

  // ── 평가 공개 ──
  for (const r of rows.filter(r => r.kind === 'eval_released')) {
    const to = byId.get(r.recipient_id);
    const actor = byId.get(r.actor_id);
    let { data: ev } = r.evaluation_id
      ? await admin.from('evaluations').select('year, period, status').eq('id', r.evaluation_id).maybeSingle()
      : { data: null };
    // 시험 발송은 실제 평가 없이 보낼 수 있게 (after.year/period, 없으면 올해 4분기)
    if (!ev && r.test) ev = { year: r.after?.year || new Date().getFullYear(), period: r.after?.period || 'Q4', status: 'released' };
    if (!canReceive(to)) { await skip([r.id], '받을 사람이 없거나 메일 주소가 없습니다.'); continue; }
    if (!ev || (!r.test && ev.status !== 'released')) { await skip([r.id], '그 사이 공개가 취소되었습니다.'); continue; }
    const label = ev.year + '년 ' + (ev.period === 'Y' ? '연간' : ev.period.slice(1) + '분기');
    await send([r.id], to, (r.test ? '[시험 발송] ' : '') + '[평가 공개] ' + label + ' 평가가 공개되었습니다',
      buildEvalMail({ actor: actor?.name || '', label, test: r.test }), actor);
  }

  // ── 완료 보고 ──
  for (const r of rows.filter(r => r.kind === 'request_done')) {
    const to = byId.get(r.recipient_id);
    const actor = byId.get(r.actor_id);
    const { data: t } = r.task_id
      ? await admin.from('tasks').select('group_id, sub_title, title, deleted_at').eq('id', r.task_id).maybeSingle()
      : { data: null };
    const { data: q } = r.task_id
      ? await admin.from('task_requests').select('done_note').eq('task_id', r.task_id).maybeSingle()
      : { data: null };
    if (!canReceive(to)) { await skip([r.id], '받을 사람이 없거나 메일 주소가 없습니다.'); continue; }
    if (!t || t.deleted_at) { await skip([r.id], '업무가 삭제되었습니다.'); continue; }
    const { data: g } = await admin.from('task_groups').select('title').eq('id', t.group_id).maybeSingle();
    const name = t.sub_title || t.title;
    await send([r.id], to, (r.test ? '[시험 발송] ' : '') + '[완료 보고] ' + name,
      buildDoneMail({ actor: actor?.name || '', main: g?.title || '', name, note: q?.done_note || '', test: r.test }), actor);
  }

  // ── 아침 마감 요약 ──
  const digests = rows.filter(r => r.kind === 'due_digest');
  if (digests.length) {
    const today = todayKST();
    const { data: hol } = await admin.from('holidays').select('day').gte('day', today).lte('day', addDay(today, 30));
    const holidays = new Set((hol || []).map(h => h.day));
    // 오늘 다음 3영업일까지
    let horizon = today;
    for (let k = 0; k < 3;) { horizon = addDay(horizon, 1); if (dow(horizon) % 6 !== 0 && !holidays.has(horizon)) k++; }
    const { data: tasks } = await admin.from('tasks')
      .select('id, group_id, sub_title, title, assignee_id, status, end_date')
      .in('assignee_id', [...new Set(digests.map(r => r.recipient_id))])
      .is('deleted_at', null).neq('status', '완료').lte('end_date', horizon);
    const { data: groups } = await admin.from('task_groups').select('id, title')
      .in('id', [...new Set((tasks || []).map(t => t.group_id))]);
    const groupTitle = new Map((groups || []).map(g => [g.id, g.title]));
    const days = iso => Math.round((Date.parse(iso) - Date.parse(today)) / 86400_000);
    const fmt = iso => iso.slice(5).replace('-', '/') + ' (' + WEEK[dow(iso)] + ')';

    for (const r of digests) {
      const to = byId.get(r.recipient_id);
      if (!canReceive(to)) { await skip([r.id], '받을 사람이 없거나 메일 주소가 없습니다.'); continue; }
      if (!r.test && r.digest_day !== today) { await skip([r.id], '지난 날의 요약이라 보내지 않았습니다.'); continue; }
      const mine = (tasks || []).filter(t => t.assignee_id === r.recipient_id && t.end_date)
        .sort((a, b) => a.end_date.localeCompare(b.end_date))
        .map(t => ({
          main: groupTitle.get(t.group_id) || '', name: t.sub_title || t.title, end: t.end_date,
          due: fmt(t.end_date), status: t.status,
          dday: days(t.end_date) < 0 ? -days(t.end_date) + '일 지남' : days(t.end_date) === 0 ? '오늘' : 'D-' + days(t.end_date),
        }));
      const sections = [
        { label: '마감 지남', tone: 'late', tasks: mine.filter(t => t.end < today) },
        { label: '오늘 마감', tone: 'today', tasks: mine.filter(t => t.end === today) },
        { label: '곧 마감 (3영업일 안)', tone: 'soon', tasks: mine.filter(t => t.end > today) },
      ];
      if (!mine.length) { await skip([r.id], '챙길 업무가 없습니다.'); continue; }
      const dayLabel = today.slice(5).replace('-', '/') + ' (' + WEEK[dow(today)] + ')';
      const counts = sections.filter(s => s.tasks.length).map(s => s.label.split(' (')[0] + ' ' + s.tasks.length).join(' · ');
      await send([r.id], to, (r.test ? '[시험 발송] ' : '') + '[마감 요약] ' + dayLabel + ' ' + counts,
        buildDigestMail({ name: to.name, dayLabel, sections, test: r.test }), null);
    }
  }
  return { sent, failed, skipped };
}

// ── 실장·대표 공유 (migration 0023) ──
// groups = [{ title, kindLabel, lines: ['새로 공유했습니다', '파일 · 현황.pdf', '댓글 2개'] }]
const EXEC_KIND = { task: '팀 업무', todo: '할 일', memo: '안건·메모', link: '자료' };
export function buildExecMail({ actor, groups, test }) {
  const n = groups.reduce((s, g) => s + g.lines.length, 0);
  const title = (actor ? actor + ' 님이 ' : '') + '경영기획TASK에 새 내용을 올렸습니다' + (n > 1 ? ' (' + n + '건)' : '');
  const rows = groups.map((g, i) => {
    const last = i === groups.length - 1;
    return '<tr>' +
      cell('<div style="font-size:12px;color:#75787b;padding-bottom:2px">' + esc(g.kindLabel) + '</div><div style="font-size:14px;font-weight:bold">' + esc(g.title) + '</div>', { last, width: 240, pad: '10px 8px' }) +
      cell(g.lines.map(l => '<div style="padding:2px 0">' + esc(l) + '</div>').join(''), { last, pad: '10px 8px' }) + '</tr>';
  }).join('');
  return shell({
    kind: '경영기획TASK', title, test,
    preheader: title,
    body: '<tr><td style="padding:0">' + grid(headRow([['글', 240], ['새로 올라온 것']]) + rows) + '</td></tr>',
    button: '경영기획TASK 열기', link: APP_URL + '#exec',
    foot: '댓글·파일 내용은 보안을 위해 메일에 담지 않습니다. 팀 업무관리 사이트의 「경영기획TASK」 메뉴에서 확인해 주세요.<br>' +
      '이어서 올린 것은 몇 분 모아 한 통으로 보내 드립니다.',
  });
}

async function sendExecMails(admin, token, profiles) {
  const { data: rows, error } = await admin.rpc('claim_exec_mails');
  if (error) return { error: error.message };
  if (!rows?.length) return { sent: 0 };

  const done = (ids, patch) => admin.from('exec_mails').update(patch).in('id', ids);
  if (!token) {
    await done(rows.map(r => r.id), { status: 'skipped', error: '메일 중계 열쇠가 없습니다 (private_settings.mail_relay_token).' });
    return { skipped: rows.length };
  }
  const byId = new Map((profiles || []).map(p => [p.id, p]));
  // 지금도 명단에 있는 분에게만 (대표님은 조회 권한이라도 받는다)
  const { data: members } = await admin.from('exec_room_members').select('profile_id');
  const inRoom = new Set((members || []).map(m => m.profile_id));
  const itemIds = [...new Set(rows.map(r => r.item_id).filter(Boolean))];
  const { data: items } = itemIds.length
    ? await admin.from('exec_items').select('id, kind, title, deleted_at').in('id', itemIds)
    : { data: [] };
  const itemById = new Map((items || []).map(i => [i.id, i]));

  let sent = 0, failed = 0, skipped = 0;
  const bundles = new Map(); // 받는 분 + 올린 분 (+시험) → 묶음
  for (const r of rows) {
    const to = byId.get(r.recipient_id);
    const it = r.item_id ? itemById.get(r.item_id) : null;
    let why = '';
    if (!to || !to.active || !to.email) why = '받을 사람이 없거나 메일 주소가 없습니다.';
    else if (r.what !== 'test' && !inRoom.has(r.recipient_id)) why = '받는 분이 공유 명단에서 빠졌습니다.';
    else if (r.what !== 'test' && (!it || it.deleted_at)) why = '그 사이 글이 지워졌거나 공유가 해제되었습니다.';
    if (why) { await done([r.id], { status: 'skipped', error: why }); skipped++; continue; }
    const key = r.recipient_id + '|' + (r.actor_id || '') + '|' + (r.what === 'test' ? 'test' : '');
    if (!bundles.has(key)) bundles.set(key, []);
    bundles.get(key).push(r);
  }

  for (const list of bundles.values()) {
    const ids = list.map(r => r.id);
    try {
      const to = byId.get(list[0].recipient_id);
      const actor = byId.get(list[0].actor_id);
      const test = list[0].what === 'test';
      let groups;
      if (test) {
        groups = [{ kindLabel: '팀 업무', title: '(시험) 장기재고 처리 방안', lines: ['새로 공유했습니다', '파일 · 현황_12월.xlsx', '댓글 1개'] }];
      } else {
        const byItem = new Map();
        for (const r of list) {
          if (!byItem.has(r.item_id)) byItem.set(r.item_id, { posted: false, files: [], comments: 0 });
          const g = byItem.get(r.item_id);
          if (r.what === 'item') g.posted = true;
          else if (r.what === 'file') g.files.push(r.label || '파일');
          else g.comments++;
        }
        groups = [...byItem.entries()].map(([id, g]) => {
          const it = itemById.get(id);
          const lines = [];
          if (g.posted) lines.push(it.kind === 'task' ? '새로 공유했습니다' : '새로 올렸습니다');
          for (const f of g.files) lines.push('파일 · ' + f);
          if (g.comments) lines.push('댓글 ' + g.comments + '개');
          return { kindLabel: EXEC_KIND[it.kind] || '', title: it.title, lines };
        });
      }
      const n = groups.reduce((s, g) => s + g.lines.length, 0);
      const subject = (test ? '[시험 발송] ' : '') + '[경영기획TASK] ' +
        (groups.length === 1 && n === 1 ? groups[0].title : (actor?.name ? actor.name + ' 님이 ' : '') + '새 내용 ' + n + '건을 올렸습니다');
      const err = await relay(token, {
        to: [to.email.trim()], subject,
        html: buildExecMail({ actor: actor?.name || '', groups, test }),
        replyTo: actor?.email ? { email: actor.email, name: actor.name } : undefined,
      });
      if (err) { await done(ids, { status: 'failed', recipients: [to.email.trim()], error: err }); failed += ids.length; }
      else { await done(ids, { status: 'sent', recipients: [to.email.trim()], sent_at: new Date().toISOString(), error: null }); sent += ids.length; }
    } catch (e) {
      await done(ids, { status: 'failed', error: String(e?.message || e).slice(0, 500) });
      failed += ids.length;
    }
  }
  return { sent, failed, skipped };
}

async function relay(token, payload) {
  const res = await fetch(RELAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + RELAY_ANON_KEY, 'x-relay-token': token },
    body: JSON.stringify(payload),
  });
  const out = await res.json().catch(() => ({}));
  return res.ok && out.ok ? null : ('중계 ' + res.status + ': ' + JSON.stringify(out)).slice(0, 500);
}

async function sendTaskMails(admin, token, profiles) {
  const { data: rows, error } = await admin.rpc('claim_task_mails');
  if (error) return { error: error.message };
  if (!rows?.length) return { sent: 0 };

  const done = (ids, patch) => admin.from('task_mails').update(patch).in('id', ids);
  if (!token) {
    await done(rows.map(r => r.id), { status: 'skipped', error: '메일 중계 열쇠가 없습니다 (private_settings.mail_relay_token).' });
    return { skipped: rows.length };
  }
  const byId = new Map((profiles || []).map(p => [p.id, p]));
  const { data: tasks } = await admin.from('tasks')
    .select('id, group_id, sub_title, title, assignee_id, status, end_date, note, kpi_id, deleted_at')
    .in('id', [...new Set(rows.map(r => r.task_id))]);
  const taskById = new Map((tasks || []).map(t => [t.id, t]));
  const { data: groups } = await admin.from('task_groups').select('id, title')
    .in('id', [...new Set((tasks || []).map(t => t.group_id))]);
  const groupTitle = new Map((groups || []).map(g => [g.id, g.title]));

  // 회의록 할 일로 생긴 업무: 회의록 메일에 담당·기한이 이미 나가므로 따로 보내지 않는다.
  // 회의록이 아직 임시 저장 상태(최종 저장 중)이면 다음 차례로 미룬다.
  const { data: links } = await admin.from('meeting_items')
    .select('task_id, meeting_id, meetings(status, updated_at, deleted_at)')
    .in('task_id', [...taskById.keys()]);
  const meetingIds = [...new Set((links || []).map(l => l.meeting_id))];
  const { data: mmails } = meetingIds.length
    ? await admin.from('meeting_mails').select('meeting_id, created_at, status').in('meeting_id', meetingIds)
    : { data: [] };
  const WINDOW = 30 * 60_000;
  const viaMeeting = r => (links || []).some(l => l.task_id === r.task_id && (mmails || []).some(m =>
    m.meeting_id === l.meeting_id && m.status !== 'skipped' && Math.abs(new Date(m.created_at) - new Date(r.created_at)) < WINDOW));
  const meetingInProgress = r => (links || []).some(l => l.task_id === r.task_id && l.meetings && !l.meetings.deleted_at &&
    l.meetings.status === 'draft' && Date.now() - new Date(l.meetings.updated_at) < 5 * 60_000);

  // 확인 요청 (migration 0019): 요청이 걸린 업무의 배정 메일은 '확인 요청' 메일로 보낸다
  const { data: reqs } = await admin.from('task_requests').select('task_id, requested_by, done_at')
    .in('task_id', [...taskById.keys()]);
  const reqByTask = new Map((reqs || []).map(q => [q.task_id, q]));
  const isRequest = r => {
    const q = reqByTask.get(r.task_id);
    return !!q && !q.done_at && (r.kind === 'requested' || q.requested_by === r.actor_id);
  };

  const groupsToSend = new Map(); // 받는 사람 + 배정한 사람 + 종류 → 묶음
  let skipped = 0, deferred = 0;
  for (const r of rows) {
    const t = taskById.get(r.task_id);
    const to = byId.get(r.recipient_id);
    let why = '';
    if (!t || t.deleted_at) why = '업무가 삭제되었습니다.';
    else if (r.kind !== 'test' && t.assignee_id !== r.recipient_id) why = '그 사이 담당자가 바뀌었습니다.';
    else if (!to || !to.active || !to.email || to.role === 'viewer') why = '받을 사람이 없거나 메일 주소가 없습니다.';
    else if (r.kind === 'requested' && !isRequest(r)) why = '확인 요청이 취소되었거나 이미 완료되었습니다.';
    else if (r.kind === 'assigned' && !isRequest(r) && viaMeeting(r)) why = '회의록 메일에 포함되어 따로 보내지 않았습니다.';
    if (why) { await done([r.id], { status: 'skipped', error: why }); skipped++; continue; }
    if (r.kind !== 'test' && meetingInProgress(r)) {
      await done([r.id], { status: 'pending', claimed_at: null });
      deferred++;
      continue;
    }
    const key = r.recipient_id + '|' + (r.actor_id || '') + '|' + (r.kind === 'test' ? 'test' : isRequest(r) ? 'request' : 'assigned');
    if (!groupsToSend.has(key)) groupsToSend.set(key, []);
    groupsToSend.get(key).push(r);
  }

  let sent = 0, failed = 0;
  for (const list of groupsToSend.values()) {
    const ids = list.map(r => r.id);
    try {
      const to = byId.get(list[0].recipient_id);
      const actor = byId.get(list[0].actor_id);
      const test = list[0].kind === 'test';
      const request = !test && isRequest(list[0]);
      const items = list.map(r => taskById.get(r.task_id)).map(t => ({
        main: groupTitle.get(t.group_id) || '',
        sub: t.sub_title || t.title,
        due: t.end_date,
        status: t.status,
        kpi: t.kpi_id,
        note: t.note,
      }));
      const subject = (test ? '[시험 발송] ' : '') + (request ? '[확인 요청] ' : '[업무 배정] ') +
        (items.length > 1
          ? (actor?.name ? actor.name + '님이 ' : '') + '업무 ' + items.length + (request ? '건의 확인을 요청했습니다' : '건을 배정했습니다')
          : items[0].sub || items[0].main);
      const err = await relay(token, {
        to: [to.email.trim()],
        subject,
        html: buildTaskMail({ actor: actor?.name || '', tasks: items, test, request }),
        replyTo: actor?.email ? { email: actor.email, name: actor.name } : undefined,
      });
      if (err) { await done(ids, { status: 'failed', recipients: [to.email.trim()], error: err }); failed += ids.length; }
      else { await done(ids, { status: 'sent', recipients: [to.email.trim()], sent_at: new Date().toISOString(), error: null }); sent += ids.length; }
    } catch (e) {
      await done(ids, { status: 'failed', error: String(e?.message || e).slice(0, 500) });
      failed += ids.length;
    }
  }
  return { sent, failed, skipped, deferred };
}

Deno.serve(async req => {
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
  if (new URL(req.url).searchParams.get('kick') === '1') {
    await new Promise(r => setTimeout(r, KICK_SETTLE_MS));
  }

  const { data: setting } = await admin.from('private_settings').select('value').eq('key', 'mail_relay_token').maybeSingle();
  const { data: profiles } = await admin.from('profiles').select('id, name, email, active, role');
  // 경영기획TASK만 보시는 분(조회 권한 + 명단, 곧 대표님)께는 회의록·업무 메일을 보내지 않는다 (2026-12-31 팀장님 결정, 0024)
  const { data: deskRows } = await admin.from('exec_room_members').select('profile_id');
  const desk = new Set((deskRows || []).map(m => m.profile_id));
  const teamProfiles = (profiles || []).filter(p => !(p.role === 'viewer' && desk.has(p.id)));
  const tasks = await sendTaskMails(admin, setting?.value, teamProfiles);
  const meetings = await sendMeetingMails(admin, setting?.value, teamProfiles);
  const notices = await sendNoticeMails(admin, setting?.value, teamProfiles);
  // 실장·대표 공유 (0023). 표가 없는 DB(사내 사본 등)에서는 조용히 건너뛴다
  let exec = await sendExecMails(admin, setting?.value, profiles);
  if (exec.error && /claim_exec_mails|does not exist|Could not find/i.test(exec.error)) exec = { sent: 0, note: 'exec_mails 없음' };
  const bad = tasks.error || meetings.error || notices.error || exec.error;
  return json({ ok: !bad, meetings, tasks, notices, exec }, bad ? 500 : 200);
});

async function sendMeetingMails(admin, token, profiles) {
  const { data: rows, error } = await admin.rpc('claim_meeting_mails');
  if (error) return { error: error.message };
  if (!rows?.length) return { sent: 0 };

  const done = (id, patch) => admin.from('meeting_mails').update(patch).eq('id', id);
  const setting = { value: token };

  if (!setting?.value) {
    // 연결 전에 쌓인 것은 나중에 한꺼번에 보내지 않는다
    for (const r of rows) await done(r.id, { status: 'skipped', error: '메일 중계 열쇠가 없습니다 (private_settings.mail_relay_token).' });
    return { skipped: rows.length, reason: 'relay_not_configured' };
  }

  const byId = new Map((profiles || []).map(p => [p.id, p]));
  let sent = 0, failed = 0, skipped = 0;

  for (const r of rows) {
    try {
      const { data: meeting } = await admin.from('meetings').select('*').eq('id', r.meeting_id).maybeSingle();
      if (!meeting || meeting.deleted_at || meeting.status !== 'final') {
        await done(r.id, { status: 'skipped', error: '회의록이 삭제되었거나 임시 저장 상태입니다.' });
        skipped++;
        continue;
      }
      const to = (profiles || [])
        .filter(p => p.active && p.email && p.id !== r.actor_id)
        .map(p => p.email.trim());
      if (!to.length) {
        await done(r.id, { status: 'skipped', error: '받을 팀원이 없습니다.' });
        skipped++;
        continue;
      }
      const { data: itemRows } = await admin.from('meeting_items')
        .select('content, assignee_id, due_date, sort_order').eq('meeting_id', meeting.id).order('sort_order');
      let groupTitle = '';
      if (meeting.group_id) {
        const { data: g } = await admin.from('task_groups').select('title').eq('id', meeting.group_id).maybeSingle();
        groupTitle = g?.title || '';
      }
      const actor = byId.get(r.actor_id);
      const html = buildMail({
        meeting,
        items: (itemRows || []).map(i => ({ ...i, assignee: byId.get(i.assignee_id)?.name || '' })),
        actor: actor?.name || '',
        attendees: (meeting.attendee_ids || []).map(id => byId.get(id)?.name).filter(Boolean),
        groupTitle,
      });

      const res = await fetch(RELAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + RELAY_ANON_KEY, 'x-relay-token': setting.value },
        body: JSON.stringify({
          to,
          subject: '[회의록] ' + meeting.title + ' (' + kst(meeting.meeting_at).slice(5, 10).replace('-', '/') + ')',
          html,
          replyTo: actor?.email ? { email: actor.email, name: actor.name } : undefined,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.ok) {
        await done(r.id, { status: 'sent', recipients: to, sent_at: new Date().toISOString(), error: null });
        sent++;
      } else {
        await done(r.id, { status: 'failed', recipients: to, error: ('중계 ' + res.status + ': ' + JSON.stringify(out)).slice(0, 500) });
        failed++;
      }
    } catch (e) {
      await done(r.id, { status: 'failed', error: String(e?.message || e).slice(0, 500) });
      failed++;
    }
  }
  return { sent, failed, skipped };
}
