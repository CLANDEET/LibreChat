/**
 * iManage 라이브러리 범위 — 채팅 필터 / 문서검색 필터 / 인용 배지가 공유하는 값·라벨.
 *
 *   matter    M 라이브러리 (사건 문서)         source_library "M"
 *   knowledge DB 라이브러리 (지식DB)           source_library "DB"
 *   booklib   도서관 (단행본/간행물/논문)      source_library "LIB"
 *
 * 백엔드 파라미터명이 `library` 라 값으로 "library" 를 쓰면 `library=library` 가 되어
 * 혼동되므로 도서관은 "booklib" 이다. 도서관 문서는 iManage 문서가 아니라 열람
 * 링크(iM 파일/폴더)가 없고, 제목(bims_case_name)·저자(client_name)·분류(custom4)
 * 서지정보만 표시한다.
 */
export type LibraryFilter = 'all' | 'matter' | 'knowledge' | 'booklib';

/** `label` 은 문서검색 FilterBar·활성 칩용, `short` 는 채팅 드롭다운(4칸 한 줄)용. */
export const LIBRARY_FILTER_OPTIONS: { id: LibraryFilter; label: string; short: string }[] = [
  { id: 'all', label: '전체', short: '전체' },
  { id: 'matter', label: 'M 라이브러리', short: 'M' },
  { id: 'knowledge', label: 'DB 라이브러리', short: 'DB' },
  { id: 'booklib', label: '도서실', short: '도서실' },
];

export function libraryFilterLabel(value: string | null | undefined): string {
  const found = LIBRARY_FILTER_OPTIONS.find((o) => o.id === value);
  return found ? found.label : 'M 라이브러리';
}

/** 사건(매터) 선택이 의미 없는 범위 — 지식DB·도서관 문서에는 매터가 없다. */
export function libraryHasNoMatters(value: string | null | undefined): boolean {
  return value === 'knowledge' || value === 'booklib';
}

type MetaLike = Record<string, unknown> | null | undefined;

/** 인용 metadata[0] / 문서검색 hit 가 도서관 문서인지. */
export function isLibrarySource(meta: MetaLike): boolean {
  if (!meta) return false;
  if (meta.source_library === 'LIB') return true;
  const uid = typeof meta.matter_uid === 'string' ? meta.matter_uid : '';
  const wc = typeof meta.workspace_class === 'string' ? meta.workspace_class.toLowerCase() : '';
  return uid.startsWith('LIB_') && wc === 'library';
}

const CATEGORY_LABELS: Record<string, string> = {
  BOOK: '단행본',
  PUBLICATION: '간행물',
  THESIS: '논문',
};

export function libraryCategoryLabel(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const key = raw.trim().toUpperCase();
  return CATEGORY_LABELS[key] ?? raw.trim();
}

function metaStr(meta: MetaLike, ...keys: string[]): string | null {
  if (!meta) return null;
  for (const k of keys) {
    const v = meta[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

/** 전자파일 유무. 명시적으로 "없음"일 때만 false — 인덱스된 청크는 파일에서 왔으므로 기본 true. */
export function libraryHasFile(meta: MetaLike): boolean {
  const v = meta?.has_file;
  if (v === false || v === 0) return false;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'false' || s === 'n' || s === '0' || s === 'no') return false;
  }
  return true;
}

/** 폐기·분실 등 실물 부재 상태 판정. 명시적으로 false 이거나 상태가 폐기/분실일 때만 false. */
const GONE_STATES = new Set(['폐기', '분실']);

export function libraryIsAvailable(meta: MetaLike): boolean {
  const v = meta?.library_available;
  if (v === false || v === 0) return false;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'false' || s === 'n' || s === '0' || s === 'no') return false;
  }
  const st = metaStr(meta, 'library_state');
  if (st && GONE_STATES.has(st)) return false;
  return true;
}

export type LibraryFileInfo = {
  hasFile: boolean;
  /** 도서실 공유 루트 기준 상대 경로 ("BOOK/21837.pdf"). 없으면 null. */
  sourceRelPath: string | null;
  /** PG library_docs.source_rel_path 원본값(직접 다운로드 화이트리스트 일치용). 가공 금지. */
  downloadRelPath: string | null;
  title: string | null;
  author: string | null;
  category: string | null;
  ref: string | null;
  /** BIMS 도서 ID — payload library_id, 없으면 matter_uid "LIB_63342" 의 숫자 */
  libraryId: string | null;
  /** 이용자 안내용 도서등록번호 (library_reg_no) */
  regNo: string | null;
  /** 자료 상태 (보관|대출|폐기|분실|기증) */
  state: string | null;
  /** 대여 가능 여부 (폐기·분실이면 false) */
  available: boolean;
  fileName: string | null;
};

/**
 * 도서실 출처의 원문·대여 신청에 필요한 값. 백엔드(generate.py / document_search.py)가
 * library_* 와 source_rel_path/has_file 을 실어 주고, 없으면 raw payload 키로 폴백한다.
 */
export function libraryFileInfo(meta: MetaLike): LibraryFileInfo {
  const fileName = metaStr(meta, 'file_name', 'name');
  const rawSourceRelPath = metaStr(meta, 'source_rel_path');
  let sourceRelPath = rawSourceRelPath ?? metaStr(meta, 'file_path');
  if (!sourceRelPath && fileName) {
    // OCR 산출물 이름 "63342.pdf.md" → 원본 "63342.pdf"
    sourceRelPath = fileName.replace(/\.md$/i, '');
  }
  const uid = metaStr(meta, 'matter_uid') ?? '';
  const libraryId =
    metaStr(meta, 'library_id') ?? (uid.startsWith('LIB_') ? uid.slice(4) || null : null);
  return {
    hasFile: libraryHasFile(meta),
    sourceRelPath,
    downloadRelPath: rawSourceRelPath,
    title: metaStr(meta, 'library_title', 'bims_case_name'),
    author: metaStr(meta, 'library_author', 'client_name', 'custom1_description'),
    category: libraryCategoryLabel(meta?.library_category ?? meta?.custom4),
    ref: metaStr(meta, 'library_ref', 'ref'),
    libraryId,
    regNo: metaStr(meta, 'library_reg_no'),
    state: metaStr(meta, 'library_state'),
    available: libraryIsAvailable(meta),
    fileName,
  };
}

/** "저자 · 분류" 한 줄. 둘 다 없으면 null. */
export function libraryBiblioLine(meta: MetaLike): string | null {
  if (!meta) return null;
  const author =
    (typeof meta.library_author === 'string' && meta.library_author) ||
    (typeof meta.client_name === 'string' && meta.client_name) ||
    '';
  const category = libraryCategoryLabel(meta.library_category ?? meta.custom4);
  const parts = [author, category].filter(Boolean) as string[];
  return parts.length ? parts.join(' · ') : null;
}
