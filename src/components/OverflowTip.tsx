/**
 * 칸보다 글씨가 길어 잘린 곳에 마우스를 올리면 전체 내용을 반투명 팝업으로 보여 준다 (2026-11 사용자 요청).
 * 마우스를 옮기면(칸 밖으로 나가거나 스크롤·클릭·입력하면) 바로 사라진다.
 *
 * 화면 전체에 한 번만 붙인다 — 표마다 따로 손대지 않아도 입력 칸(글자·숫자)·선택 칸·말줄임(…) 글자 모두에 적용된다.
 * 잘리지 않은 칸에는 뜨지 않는다. 휴대폰처럼 마우스가 없는 기기에서는 동작하지 않는다.
 */
import { useEffect, useRef, useState } from 'react';

interface Tip {
  text: string;
  x: number;
  y: number;
  below: boolean;
}

const MAX_W = 420;
let canvas: HTMLCanvasElement | null = null;

/** 칸에 보이는 글자 (입력 칸은 값, 없으면 안내 문구는 띄우지 않는다. 선택 칸은 고른 항목 이름) */
function shownText(el: Element): string {
  if (el instanceof HTMLInputElement) return el.value;
  if (el instanceof HTMLTextAreaElement) return '';
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? '';
  return (el.textContent ?? '').trim();
}

/** 글자 폭 — 입력 칸은 브라우저마다 scrollWidth 가 달라 직접 잰다 */
function textWidth(el: Element, text: string): number {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return 0;
  const cs = getComputedStyle(el);
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return ctx.measureText(text).width;
}

function isClipped(el: Element, text: string): boolean {
  if (!text) return false;
  const cs = getComputedStyle(el);
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
    // 선택 칸은 오른쪽 화살표 자리만큼 덜 보인다
    const room = el.clientWidth - pad - (el instanceof HTMLSelectElement ? 18 : 0);
    return textWidth(el, text) > room + 1;
  }
  const h = el as HTMLElement;
  return h.scrollWidth > h.clientWidth + 1;
}

/** 마우스 아래에서 잘렸을 수 있는 칸을 찾는다 */
function candidate(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  if (target.closest('.overflow-tip')) return null;
  if (target instanceof HTMLInputElement) {
    return ['text', 'search', 'email', 'tel', 'url', ''].includes(target.type) ? target : null;
  }
  if (target instanceof HTMLSelectElement) return target;
  // 말줄임(…)으로 자른 글자 — 표 칸·이름표 등
  let el: Element | null = target;
  for (let depth = 0; el && depth < 3; depth++, el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis' && cs.overflow !== 'visible') return el;
  }
  return null;
}

export function OverflowTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const current = useRef<Element | null>(null);

  useEffect(() => {
    // 마우스가 있는 기기에서만
    if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;

    const hide = () => {
      current.current = null;
      setTip(null);
    };

    const onOver = (e: MouseEvent) => {
      const el = candidate(e.target);
      if (!el) {
        if (current.current) hide();
        return;
      }
      if (el === current.current) return;
      const text = shownText(el);
      if (!isClipped(el, text)) {
        if (current.current) hide();
        return;
      }
      current.current = el;
      const r = el.getBoundingClientRect();
      // 칸 바로 아래에 띄우고, 아래 자리가 모자라면 위로
      const below = r.bottom + 60 < window.innerHeight;
      const x = Math.max(8, Math.min(r.left, window.innerWidth - MAX_W - 8));
      setTip({ text, x, y: below ? r.bottom + 6 : r.top - 6, below });
    };

    const onOut = (e: MouseEvent) => {
      if (!current.current) return;
      const to = e.relatedTarget as Node | null;
      if (to && current.current.contains(to)) return;
      hide();
    };

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mouseout', onOut, true);
    // 칸 안에서 움직이지 않아도 화면이 바뀌면 지운다
    window.addEventListener('scroll', hide, true);
    window.addEventListener('mousedown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('mouseover', onOver, true);
      document.removeEventListener('mouseout', onOut, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('mousedown', hide, true);
      window.removeEventListener('keydown', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  if (!tip) return null;
  return (
    <div
      className="overflow-tip"
      role="tooltip"
      style={{ left: tip.x, top: tip.y, maxWidth: MAX_W, transform: tip.below ? undefined : 'translateY(-100%)' }}
    >
      {tip.text}
    </div>
  );
}
