/** 상단 배너 검색 기준일 — 서버 값 사용, 실패 시 2026-10-31 폴백, "yyyy. mm. dd." 표기 */
import {
  __resetSearchCoverageCache,
  fetchSearchCoverage,
  formatCoverageDate,
} from '../bklSearchCoverage';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  __resetSearchCoverageCache();
});

describe('bklSearchCoverage', () => {
  it('formatCoverageDate: yyyy. mm. dd.', () => {
    expect(formatCoverageDate('2026-11-01')).toBe('2026. 11. 01.');
    expect(formatCoverageDate('2026-10-31')).toBe('2026. 10. 31.');
    expect(formatCoverageDate('bad')).toBe('bad');
  });

  it('서버 값을 그대로 쓰고 한 번만 왕복한다', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        closed_until: '2026-11-01',
        display: '2026. 11. 01.',
        source: 'daily_sync',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const a = await fetchSearchCoverage();
    const b = await fetchSearchCoverage();
    expect(a).toEqual({
      closedUntil: '2026-11-01',
      display: '2026. 11. 01.',
      source: 'daily_sync',
    });
    expect(b).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/bkl/v1/public/search-coverage');
  });

  it('응답 실패·형식 오류면 클라이언트 폴백 2026. 10. 31.', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch;
    expect((await fetchSearchCoverage()).display).toBe('2026. 10. 31.');
    __resetSearchCoverageCache();
    global.fetch = jest
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({ closed_until: 'x' }),
      }) as unknown as typeof fetch;
    const v = await fetchSearchCoverage();
    expect(v.source).toBe('client_fallback');
  });
});
