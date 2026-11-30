/**
 * 상단 배너의 "검색 가능 기준일" — ai-api `/v1/public/search-coverage` 에서 읽는다.
 *
 * 값은 PG `daily_sync_jobs` 의 MAX(sync_date) WHERE status='completed' (그 날짜
 * 기준 변경사항까지 인덱스에 반영됨). 서버가 없거나 응답 전에는 폴백 날짜를
 * 그려 배너가 비지 않게 한다. 표기는 "yyyy. mm. dd." 하나만 쓴다.
 */
import { useEffect, useState } from 'react';

/** 서버 응답 실패 시 표시할 기준일 (ai-api BKL_SEARCH_COVERAGE_DATE 와 같은 값) */
export const SEARCH_COVERAGE_FALLBACK = '2026-10-31';
export const SEARCH_COVERAGE_URL = '/bkl/v1/public/search-coverage';

export type SearchCoverage = {
  /** ISO yyyy-mm-dd */
  closedUntil: string;
  /** "2026. 11. 01." */
  display: string;
  source: 'daily_sync' | 'fallback' | 'client_fallback';
};

/** "2026-11-01" → "2026. 11. 01." ; 형식이 어긋나면 입력 그대로 */
export function formatCoverageDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return iso;
  return `${m[1]}. ${m[2]}. ${m[3]}.`;
}

export function clientFallbackCoverage(): SearchCoverage {
  return {
    closedUntil: SEARCH_COVERAGE_FALLBACK,
    display: formatCoverageDate(SEARCH_COVERAGE_FALLBACK),
    source: 'client_fallback',
  };
}

let cached: SearchCoverage | null = null;
let inflight: Promise<SearchCoverage> | null = null;

export function fetchSearchCoverage(): Promise<SearchCoverage> {
  if (cached) return Promise.resolve(cached);
  if (inflight) return inflight;
  if (typeof fetch !== 'function') return Promise.resolve(clientFallbackCoverage());
  inflight = fetch(SEARCH_COVERAGE_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((body: { closed_until?: string; display?: string; source?: string } | null) => {
      const iso = typeof body?.closed_until === 'string' ? body.closed_until : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return clientFallbackCoverage();
      const value: SearchCoverage = {
        closedUntil: iso,
        display:
          typeof body?.display === 'string' && body.display
            ? body.display
            : formatCoverageDate(iso),
        source: body?.source === 'fallback' ? 'fallback' : 'daily_sync',
      };
      cached = value;
      return value;
    })
    .catch(() => clientFallbackCoverage())
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** 테스트용 */
export function __resetSearchCoverageCache(): void {
  cached = null;
  inflight = null;
}

export function useSearchCoverage(): SearchCoverage {
  const [value, setValue] = useState<SearchCoverage>(() => cached ?? clientFallbackCoverage());
  useEffect(() => {
    let alive = true;
    fetchSearchCoverage().then((v) => {
      if (alive) setValue(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return value;
}
