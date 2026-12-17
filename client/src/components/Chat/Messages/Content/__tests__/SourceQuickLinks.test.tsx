/**
 * 인용 청크 목록 행의 3단 링크 (iM 뷰어 · iM 폴더 · BIMS) — 2026-11-24.
 * 청크를 열지 않고도 세 링크가 바로 보이고, 빠진 링크는 doc_id 로 보강한다.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import SourceQuickLinks from '../SourceQuickLinks';
import { __resetImanageDetailsCache } from '~/utils/bklSourceLinks';
import type { BklSource } from '../ChunkModal';

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => ({
  useToastContext: () => ({ showToast: mockShowToast }),
}));
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    request: { ...actual.request, post: jest.fn().mockResolvedValue({ ok: true }) },
  };
});

function src(meta: Record<string, unknown>, source?: Record<string, string>): BklSource {
  return { document: ['x'], metadata: [meta], source } as unknown as BklSource;
}

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  __resetImanageDetailsCache();
});

describe('SourceQuickLinks', () => {
  it('M 코퍼스: 세 링크를 한 행에 모두 렌더', () => {
    render(
      <SourceQuickLinks
        source={src(
          { doc_id: 'd1', bims_url: 'https://bims/1' },
          { imanage_url: 'https://im/f', imanage_folder_url: 'https://im/folder' },
        )}
      />,
    );
    expect(screen.getByLabelText('iManage 원문 열기')).toHaveAttribute('href', 'https://im/f');
    expect(screen.getByLabelText('iManage 폴더 열기')).toHaveAttribute('href', 'https://im/folder');
    expect(screen.getByLabelText('BIMS 사건 열기')).toBeInTheDocument();
  });

  it('DB 코퍼스: BIMS 자리 없음', () => {
    render(
      <SourceQuickLinks
        source={src(
          { doc_id: 'd2', source_library: 'DB' },
          { imanage_url: 'https://im/f', imanage_folder_url: 'https://im/folder' },
        )}
      />,
    );
    expect(screen.getByLabelText('iManage 원문 열기')).toBeInTheDocument();
    expect(screen.getByLabelText('iManage 폴더 열기')).toBeInTheDocument();
    expect(screen.queryByLabelText(/BIMS/)).toBeNull();
  });

  it('LIB 코퍼스: 사이냅 "원문 보기" 버튼 하나만 (pdf, 전자파일 있음)', () => {
    render(
      <SourceQuickLinks
        source={src(
          {
            doc_id: 'd3',
            source_library: 'LIB',
            file_name: '63342.pdf.md',
            matter_uid: 'LIB_63342',
          },
          { url: '/v1/source-files/d3' },
        )}
      />,
    );
    const btn = screen.getByLabelText('도서실 원문 보기');
    expect(btn.tagName).toBe('BUTTON');
    expect(btn).toHaveAttribute('data-library-action', 'synap');
    expect(screen.queryByLabelText(/iManage/)).toBeNull();
    expect(screen.queryByLabelText(/BIMS/)).toBeNull();
  });

  it('LIB 코퍼스: source_rel_path 가 있으면 원문 보기 + /bkl/v1/library/download 내려받기를 나란히 렌더', () => {
    render(
      <SourceQuickLinks
        source={src({
          doc_id: 'd3b',
          source_library: 'LIB',
          source_rel_path: 'BOOK/21837.pdf',
          file_name: '21837.pdf.md',
          matter_uid: 'LIB_21837',
        })}
      />,
    );
    expect(screen.getByLabelText('도서실 원문 보기')).toHaveAttribute('data-library-action', 'synap');
    const dl = screen.getByLabelText('원문 내려받기');
    expect(dl.tagName).toBe('A');
    expect(dl).toHaveAttribute('href', '/bkl/v1/library/download?rel=BOOK%2F21837.pdf');
    expect(dl).toHaveAttribute('download');
    expect(dl).toHaveAttribute('data-library-action', 'download');
  });

  it('LIB 코퍼스: 전자파일 없음(has_file=false) → 대여 신청 버튼', () => {
    render(
      <SourceQuickLinks
        source={src({ source_library: 'LIB', has_file: false, library_title: '민법총칙' })}
      />,
    );
    const btn = screen.getByLabelText(/대여 신청/);
    expect(btn).toHaveAttribute('data-library-action', 'loan');
    expect(screen.queryByLabelText('도서실 원문 보기')).toBeNull();
    expect(screen.queryByLabelText('원문 내려받기')).toBeNull();
  });

  it('LIB 코퍼스: 폐기·분실(library_available=false) → 대여 신청 대신 상태 배지 표시', () => {
    render(
      <SourceQuickLinks
        source={src({
          source_library: 'LIB',
          has_file: false,
          library_title: '구 민법',
          library_state: '폐기',
          library_available: false,
        })}
      />,
    );
    const badge = screen.getByLabelText(/폐기 자료/);
    expect(badge).toHaveAttribute('data-library-action', 'gone');
    expect(badge).toHaveTextContent('폐기');
    expect(screen.queryByLabelText(/대여 신청$/)).toBeNull();
    expect(screen.queryByLabelText('원문 내려받기')).toBeNull();
  });

  it('LIB 코퍼스: 사이냅 미지원 확장자여도 /v1/source-files 폴백은 403 방지를 위해 비활성화한다', () => {
    render(
      <SourceQuickLinks
        source={src(
          { source_library: 'LIB', source_rel_path: 'x/63342.epub' },
          { url: '/v1/source-files/d3' },
        )}
      />,
    );
    const btn = screen.getByLabelText(/지원하지 않는 파일 형식/);
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('data-library-action', 'unavailable');
  });

  it('LIB 코퍼스: 확장자 없는 placeholder + /bkl/v1/source-files 폴백도 403 링크 대신 전자파일 없음 비활성', () => {
    render(
      <SourceQuickLinks
        source={src(
          { source_library: 'LIB', file_name: 'LIB_84058', matter_uid: 'LIB_84058' },
          { url: '/bkl/v1/source-files/d3' },
        )}
      />,
    );
    const btn = screen.getByLabelText(/전자 파일이 등록되어 있지 않은 도서/);
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('data-library-action', 'unavailable');
  });

  it('LIB 코퍼스: 사이냅 미지원 확장자 + 외부 뷰어 URL 은 폴백 링크로 연다', () => {
    render(
      <SourceQuickLinks
        source={src(
          { source_library: 'LIB', source_rel_path: 'x/63342.epub' },
          { url: 'https://library.bkl.co.kr/viewer/63342' },
        )}
      />,
    );
    expect(screen.getByLabelText('도서실 원문 보기')).toHaveAttribute(
      'href',
      'https://library.bkl.co.kr/viewer/63342',
    );
  });

  it('폴더·BIMS 가 비어 있으면 /bkl/v1/imanage-links 로 보강한다', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        imanage_url: 'https://im/f',
        imanage_folder_url: 'https://im/folder',
        bims_url: 'https://bims/4',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<SourceQuickLinks source={src({ doc_id: 'd4' }, { imanage_url: 'https://im/f' })} />);
    // 조회 전: 폴더·BIMS 는 비활성 자리 유지
    expect(screen.getByLabelText(/iM 폴더 — 링크 확인 중/)).toBeDisabled();
    await waitFor(() =>
      expect(screen.getByLabelText('iManage 폴더 열기')).toHaveAttribute(
        'href',
        'https://im/folder',
      ),
    );
    expect(screen.getByLabelText('BIMS 사건 열기')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/bkl/v1/imanage-links/d4');
  });

  it('워크스페이스 폴백은 라벨로 구분한다 (404 면 폴백 유지)', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch;
    render(
      <SourceQuickLinks
        source={src(
          {
            doc_id: 'd5',
            imanage_folder_url: 'https://im/ws',
            imanage_folder_url_kind: 'workspace',
            bims_url: 'b',
          },
          { imanage_url: 'https://im/f' },
        )}
      />,
    );
    expect(screen.getByLabelText(/iManage 워크스페이스 열기/)).toHaveAttribute(
      'href',
      'https://im/ws',
    );
    await waitFor(() => expect(screen.getByLabelText('BIMS 사건 열기')).toBeInTheDocument());
    expect(screen.getByLabelText(/iManage 워크스페이스 열기/)).toHaveAttribute(
      'href',
      'https://im/ws',
    );
  });
});
