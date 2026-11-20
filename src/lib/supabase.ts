import { createClient } from '@supabase/supabase-js';

// 사내 웹호스팅(DW) 빌드(VITE_DW=1)에서는 이 사이트 자신의 서버를 씀 — 같은 주소 규칙(/auth/v1, /rest/v1, /functions/v1)을 사내 서버가 받음
const DW = import.meta.env.VITE_DW === '1';
export const SUPABASE_URL = DW ? new URL('.', location.href).href.replace(/\/$/, '') : (import.meta.env.VITE_SUPABASE_URL as string);
export const SUPABASE_KEY = DW ? 'dw-public' : (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string);

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

/** 주소에 ?demo 가 붙으면 가상 데이터로 화면만 보여준다 (실제 DB 접근 없음) */
export const IS_DEMO = new URLSearchParams(location.search).has('demo');
