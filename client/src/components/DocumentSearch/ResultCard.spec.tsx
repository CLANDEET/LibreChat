/**
 * 문서검색 ResultCard 도서실(LIB) 액션 버튼 테스트:
 *   - has_file: true + source_rel_path: "THESIS/84138.pdf" → 사이냅 "원문 보기"
 *   - has_file: false → "대여 신청" + "실물" 배지 ("원문 보기" 미노출)
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import ResultCard from './ResultCard';
import type { DocumentHit } from '~/data-provider/DocumentSearch';

jest.mock('~/hooks', () => ({
  __esModule: true,
  useLocalize: () => (key: string) => key,
}));

jest.mock('@librechat/client', () => ({
  __esModule: true,
  useToastContext: () => ({ showToast: jest.fn() }),
}));

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    request: { ...actual.request, post: jest.fn().mockResolvedValue({ ok: true }) },
  };
});

function makeLibHit(over: Partial<DocumentHit> = {}): DocumentHit {
  return {
    doc_id: 'lib_84138',
    file_name: '84138.pdf.md',
    display_name: '상법연구',
    imanage_create_date: null,
    document_date: null,
    matter_uid: 'LIB_84138',
    client_name: '홍길동',
    workspace_class: 'library',
    file_extension: 'pdf',
    work_type: null,
    document_type: null,
    practice_area_primary: null,
    score: 5.0,
    chunk_count: 1,
    source_library: 'LIB',
    bims_case_name: '상법연구',
    source_rel_path: 'THESIS/84138.pdf',
    has_file: true,
    library_title: '상법연구',
    library_author: '홍길동',
    library_category: 'THESIS',
    library_ref: '법학논총',
    library_id: '84138',
    top_chunks: [],
    ...over,
  };
}

describe('ResultCard 도서실 액션', () => {
  it('전자파일 있음(has_file=true) → 사이냅 "원문 보기" 버튼을 렌더한다', () => {
    render(<ResultCard hit={makeLibHit({ has_file: true })} query="상법" />);
    const btn = screen.getByLabelText('도서실 원문 보기');
    expect(btn).toHaveAttribute('data-library-action', 'synap');
    expect(btn).toHaveTextContent('원문 보기');
  });

  it('전자파일 없음(has_file=false) → "대여 신청" 버튼과 "실물" 배지를 렌더하고 원문 보기는 숨긴다', () => {
    render(
      <ResultCard
        hit={makeLibHit({
          file_name: 'LIB_84138',
          source_rel_path: null,
          has_file: false,
        })}
        query="상법"
      />,
    );
    const btn = screen.getByLabelText(/대여 신청/);
    expect(btn).toHaveAttribute('data-library-action', 'loan');
    expect(btn).toHaveTextContent('대여 신청');
    expect(screen.getByText('실물')).toBeInTheDocument();
    expect(screen.queryByLabelText('도서실 원문 보기')).toBeNull();
  });
});
