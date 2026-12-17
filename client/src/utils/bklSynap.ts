/**
 * 사이냅(Synap) 문서 뷰어 — 도서실(bkl_library) 원문 열기.
 *
 * 도서실 원문은 iManage 가 아니라 파일서버(\\bklfile\library\…)에 있다. ai-api 의
 * /v1/source-files 는 그 경로를 못 읽으므로, 사내 사이냅 변환 서버에 UNC 경로를
 * 주고 html 로 변환한 뒤 BIMS 의 뷰어 페이지로 연다 (도서실 담당 콜리그 제공 흐름).
 *
 *   버튼 클릭 → 빈 창 먼저 열기(팝업 차단 회피) → 변환 API(최대 ~35초)
 *   → 받은 key 로 뷰어 URL 조립 → 빈 창의 주소를 바꾼다.
 *
 * 주의
 * - UNC 경로는 변환 서버 앱 풀 계정이 읽을 수 있어야 한다 (도서실 공유는 가능).
 * - 변환 서버는 사내망 주소라 사내망/VPN 브라우저에서만 동작한다.
 * - 변환 API 를 브라우저가 직접 호출한다(CORS 허용 확인됨 — 콜리그 Next.js 샘플과 동일).
 */

export const SYNAP_API_URL = 'https://synapview.bkl.co.kr/synap/Synap';
export const SYNAP_VIEWER_URL = 'https://bims.bkl.co.kr/bims/synap_skin_html/doc.html';
/** 변환 결과 저장 위치(NAS) — 변환 서버 기준 UNC */
export const SYNAP_OUTPUT_DIR = '\\\\bklnas2\\bklsynap\\bims';
/** 뷰어가 위 폴더를 읽는 웹 경로 */
export const SYNAP_OUTPUT_WEB_DIR = '/bims/bklsynap/bims';
/** 도서실 원문 공유 루트 */
export const LIBRARY_UNC_ROOT = '\\\\bklfile\\library';
export const SYNAP_TIMEOUT_MS = 60_000;

/**
 * 도서실 원문 직접 다운로드.
 * 브라우저엔 ai-api 토큰이 없으므로 LibreChat 프록시(/bkl)를 거친다.
 * bklProxy 가 Authorization: Bearer <IRE_API_TOKEN> 과 X-BKL-User-* 를 주입한다.
 */
export const LIBRARY_DOWNLOAD_URL = '/bkl/v1/library/download';

export function libraryDownloadUrl(sourceRelPath: string): string {
  return `${LIBRARY_DOWNLOAD_URL}?rel=${encodeURIComponent(sourceRelPath)}`;
}

/** 사이냅이 html 로 변환할 수 있는 확장자 */
export const SYNAP_SUPPORTED_EXTS: ReadonlySet<string> = new Set([
  'pdf',
  'hwp',
  'hwpx',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
  'txt',
  'rtf',
]);

export function fileExtOf(path: string | null | undefined): string {
  if (!path) return '';
  const base = path.split(/[\\/]/).pop() ?? '';
  const idx = base.lastIndexOf('.');
  return idx < 0 ? '' : base.slice(idx + 1).toLowerCase();
}

export function isSynapSupported(path: string | null | undefined): boolean {
  return SYNAP_SUPPORTED_EXTS.has(fileExtOf(path));
}

/** "63342.pdf" / "BOOK/63342.pdf" → "\\bklfile\library\BOOK\63342.pdf" */
export function libraryUncPath(sourceRelPath: string): string {
  const rel = sourceRelPath.replace(/\//g, '\\').replace(/^\\+/, '');
  return `${LIBRARY_UNC_ROOT}\\${rel}`;
}

export function synapViewerUrl(key: string): string {
  return `${SYNAP_VIEWER_URL}?fn=${encodeURIComponent(key)}&rs=${SYNAP_OUTPUT_WEB_DIR}/`;
}

export function synapConvertUrl(filePath: string): string {
  const params = new URLSearchParams({
    Original_FileFullPath: filePath,
    Convert_Type: 'html',
    DropImage_FolderPath: SYNAP_OUTPUT_DIR,
  });
  return `${SYNAP_API_URL}?${params}`;
}

export function synapErrorMessage(e: unknown): string {
  const err = e as { name?: string; message?: string } | null;
  if (err?.name === 'AbortError') return '변환 시간이 초과되었습니다.';
  if (err?.message === 'Failed to fetch' || err?.name === 'TypeError') {
    return '변환 서버에 연결하지 못했습니다. 사내망 연결을 확인하세요.';
  }
  return err?.message || '문서를 열지 못했습니다.';
}

/**
 * 변환 후 뷰어를 새 창에 연다. 실패하면 Error 를 던진다(메시지는 synapErrorMessage).
 * 반드시 클릭 핸들러 안에서 호출할 것 — 빈 창을 먼저 열어야 팝업 차단에 안 걸린다.
 */
export async function openSynapViewer(
  filePath: string,
  { timeoutMs = SYNAP_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<string> {
  const win = window.open('about:blank', '_blank');
  if (win) {
    try {
      win.document.title = '문서 변환 중...';
      win.document.body.innerHTML =
        '<p style="font:14px sans-serif;padding:24px;color:#444">문서를 변환하고 있습니다. 최대 30초 정도 걸릴 수 있습니다…</p>';
    } catch {
      /* cross-origin 등으로 못 써도 무방 */
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(synapConvertUrl(filePath), { signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `변환 실패 (${res.status})`);
    let key = '';
    try {
      key = (JSON.parse(text) as { key?: string }).key ?? '';
    } catch {
      throw new Error('변환 서버 응답을 해석하지 못했습니다.');
    }
    if (!key) throw new Error('변환 결과 키가 비어 있습니다.');
    const url = synapViewerUrl(key);
    if (win) win.location.href = url;
    else window.open(url, '_blank');
    return url;
  } catch (e) {
    win?.close();
    throw new Error(synapErrorMessage(e));
  } finally {
    clearTimeout(timer);
  }
}
