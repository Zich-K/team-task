import type { QuickLink } from './types';

/**
 * 상단 바로가기 기본값. 관리 > 바로가기에서 저장한 적이 없으면 이것을 보인다.
 * 저장값은 app_settings 의 'quick_links' 한 줄 (사내 사본에도 그대로 복사된다).
 */
export const DEFAULT_QUICK_LINKS: QuickLink[] = [
  { name: 'Mega Deal Desk', short: 'MDD', url: 'https://mega-deal-desk.mega-deal-desk.workers.dev/dashboard' },
  { name: '재고리스크 위원회', short: '재고리스크', url: 'https://dwcts-inventory-risk.netlify.app/' },
  { name: 'KPI WEB', short: 'KPI', url: 'http://apps.computer.co.kr/kpi-web/' },
];

/** 휴대폰에서도 한 줄에 들어가도록 최대 개수 */
export const MAX_QUICK_LINKS = 5;

/** http:// 또는 https:// 로 시작하는 주소만 링크로 쓴다 (다른 형식은 눌렀을 때 엉뚱하게 동작할 수 있어서) */
export const isValidUrl = (u: string) => /^https?:\/\/[^\s]+$/i.test(u.trim());

/** 저장값을 화면에 쓸 수 있는 형태로 (이상한 값은 버린다). 저장값이 없으면(null) 기본값 */
export function readQuickLinks(value: unknown): QuickLink[] {
  if (!Array.isArray(value)) return DEFAULT_QUICK_LINKS;
  return value
    .filter((x): x is QuickLink => !!x && typeof x === 'object' && typeof (x as any).name === 'string' && typeof (x as any).url === 'string')
    .map(x => ({ name: x.name.trim(), short: (typeof x.short === 'string' ? x.short : '').trim(), url: x.url.trim() }))
    .filter(x => x.name && isValidUrl(x.url))
    .slice(0, MAX_QUICK_LINKS);
}
