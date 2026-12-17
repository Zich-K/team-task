import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_LINKS, MAX_QUICK_LINKS, isValidUrl, readQuickLinks } from './quickLinks';

describe('상단 바로가기', () => {
  it('저장한 적 없으면 기본값 (KPI WEB 은 사내 주소)', () => {
    expect(readQuickLinks(undefined)).toEqual(DEFAULT_QUICK_LINKS);
    expect(readQuickLinks(null)).toEqual(DEFAULT_QUICK_LINKS);
    expect(DEFAULT_QUICK_LINKS.find(l => l.name === 'KPI WEB')?.url).toBe('http://apps.computer.co.kr/kpi-web/');
  });
  it('저장값은 그대로, 다 지웠으면 빈 목록', () => {
    const v = [{ name: ' KPI ', short: '', url: ' http://a.b/ ' }];
    expect(readQuickLinks(v)).toEqual([{ name: 'KPI', short: '', url: 'http://a.b/' }]);
    expect(readQuickLinks([])).toEqual([]);
  });
  it('이름 없거나 주소 형식이 틀린 것은 버리고, 최대 개수까지만', () => {
    const v = [{ name: '', url: 'http://a' }, { name: 'x', url: 'javascript:alert(1)' }, { name: 'y', url: 'ftp://a' }, 5, null];
    expect(readQuickLinks(v)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `L${i}`, short: '', url: `https://e.com/${i}` }));
    expect(readQuickLinks(many)).toHaveLength(MAX_QUICK_LINKS);
  });
  it('주소는 http(s) 만', () => {
    expect(isValidUrl('https://x.y')).toBe(true);
    expect(isValidUrl('http://apps.computer.co.kr/kpi-web/')).toBe(true);
    expect(isValidUrl('apps.computer.co.kr')).toBe(false);
    expect(isValidUrl('http://a b')).toBe(false);
  });
});
