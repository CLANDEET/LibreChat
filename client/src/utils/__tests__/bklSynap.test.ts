/**
 * 도서실 원문 — 사이냅 변환 요청 URL·UNC 경로 조립, libraryFileInfo 폴백.
 */
import {
  fileExtOf,
  isSynapSupported,
  libraryUncPath,
  openSynapViewer,
  synapConvertUrl,
  synapViewerUrl,
} from '../bklSynap';
import { libraryFileInfo, libraryHasFile } from '../bklLibrary';

describe('bklSynap', () => {
  it('UNC 경로: 루트 + 상대경로, / 는 \\ 로', () => {
    expect(libraryUncPath('63342.pdf')).toBe('\\\\bklfile\\library\\63342.pdf');
    expect(libraryUncPath('BOOK/2024/63342.pdf')).toBe(
      '\\\\bklfile\\library\\BOOK\\2024\\63342.pdf',
    );
    expect(libraryUncPath('/63342.pdf')).toBe('\\\\bklfile\\library\\63342.pdf');
  });

  it('확장자 판정', () => {
    expect(fileExtOf('a/b/63342.PDF')).toBe('pdf');
    expect(isSynapSupported('x.hwp')).toBe(true);
    expect(isSynapSupported('x.epub')).toBe(false);
    expect(isSynapSupported(null)).toBe(false);
  });

  it('변환 API URL 에 UNC 경로·html·출력 폴더가 실린다', () => {
    const u = new URL(synapConvertUrl('\\\\bklfile\\library\\63342.pdf'));
    expect(u.origin + u.pathname).toBe('https://synapview.bkl.co.kr/synap/Synap');
    expect(u.searchParams.get('Original_FileFullPath')).toBe('\\\\bklfile\\library\\63342.pdf');
    expect(u.searchParams.get('Convert_Type')).toBe('html');
    expect(u.searchParams.get('DropImage_FolderPath')).toBe('\\\\bklnas2\\bklsynap\\bims');
    expect(synapViewerUrl('k 1')).toBe(
      'https://bims.bkl.co.kr/bims/synap_skin_html/doc.html?fn=k%201&rs=/bims/bklsynap/bims/',
    );
  });

  it('openSynapViewer: 빈 창 먼저 열고 변환 후 주소를 바꾼다', async () => {
    const win = {
      document: { title: '', body: { innerHTML: '' } },
      location: { href: '' },
      close: jest.fn(),
    };
    const open = jest.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ key: 'abc' }),
    }) as unknown as typeof fetch;
    const url = await openSynapViewer('\\\\bklfile\\library\\63342.pdf');
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(url).toContain('fn=abc');
    expect(win.location.href).toBe(url);
    expect(win.close).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('openSynapViewer: 실패하면 빈 창을 닫고 한글 메시지로 던진다', async () => {
    const win = {
      document: { title: '', body: { innerHTML: '' } },
      location: { href: '' },
      close: jest.fn(),
    };
    const open = jest.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    global.fetch = jest
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
    await expect(openSynapViewer('\\\\x\\y.pdf')).rejects.toThrow('사내망');
    expect(win.close).toHaveBeenCalled();
    open.mockRestore();
  });
});

describe('libraryFileInfo', () => {
  it('source_rel_path 없으면 file_name 의 .md 를 벗긴다, library_id 는 matter_uid 숫자', () => {
    const info = libraryFileInfo({
      file_name: '63342.pdf.md',
      matter_uid: 'LIB_63342',
      library_title: '민법총칙',
      library_author: '곽윤직',
      library_category: 'BOOK',
    });
    expect(info.sourceRelPath).toBe('63342.pdf');
    expect(info.libraryId).toBe('63342');
    expect(info.title).toBe('민법총칙');
    expect(info.author).toBe('곽윤직');
    expect(info.category).toBe('단행본');
    expect(info.hasFile).toBe(true);
  });

  it('source_rel_path / library_id / has_file 이 있으면 그대로', () => {
    const info = libraryFileInfo({
      source_rel_path: 'BOOK/63342.pdf',
      library_id: 99,
      has_file: 'N',
      file_name: '63342.pdf.md',
    });
    expect(info.sourceRelPath).toBe('BOOK/63342.pdf');
    expect(info.libraryId).toBe('99');
    expect(info.hasFile).toBe(false);
  });

  it('libraryHasFile: 명시적 false 류만 false', () => {
    expect(libraryHasFile({})).toBe(true);
    expect(libraryHasFile({ has_file: true })).toBe(true);
    expect(libraryHasFile({ has_file: false })).toBe(false);
    expect(libraryHasFile({ has_file: 'false' })).toBe(false);
    expect(libraryHasFile({ has_file: 0 })).toBe(false);
    expect(libraryHasFile(null)).toBe(true);
  });
});
