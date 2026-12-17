import React, { useState } from 'react';
import { Ban, BookOpen, Download, Loader2, Mail } from 'lucide-react';
import { request } from 'librechat-data-provider';
import { NotificationSeverity } from '~/common';
import { useToastContext } from '@librechat/client';
import { cn } from '~/utils';
import { libraryFileInfo, type LibraryFileInfo } from '~/utils/bklLibrary';
import {
  fileExtOf,
  isSynapSupported,
  libraryDownloadUrl,
  libraryUncPath,
  openSynapViewer,
} from '~/utils/bklSynap';

/**
 * 도서실(LIB) 출처의 행동 버튼 — 코퍼스별 링크 세트에서 LIB 자리.
 *
 *   전자파일 있음 + 사이냅 지원 확장자  → "원문 보기" (사이냅 변환 → 뷰어 새 창)
 *   전자파일 있음 + 미지원 확장자        → ai-api 뷰어 링크(fallbackViewer) 가 있으면 그걸로
 *   전자파일 없음 (has_file === false)   → "대여 신청" (BIMS 메일 큐로 도서실 담당자에게)
 *
 * variant: 'icon' 목록 행(7px 아이콘), 'label' 패널 헤더/청크 모달(텍스트 버튼)
 */
export type LibraryActionVariant = 'icon' | 'label';

type Props = {
  meta: Record<string, unknown> | null | undefined;
  /** 사이냅으로 못 열 때 쓸 기존 뷰어 URL (/v1/source-files/…) */
  fallbackViewer?: string | null;
  variant?: LibraryActionVariant;
  className?: string;
};

function btnClass(variant: LibraryActionVariant, extra?: string) {
  return cn(
    variant === 'icon'
      ? 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md'
      : 'inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs',
    'text-text-tertiary hover:bg-surface-tertiary hover:text-text-primary',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-medium',
    'disabled:cursor-wait disabled:opacity-60',
    extra,
  );
}

export function SynapViewButton({
  info,
  variant,
  className,
}: {
  info: LibraryFileInfo;
  variant: LibraryActionVariant;
  className?: string;
}) {
  const { showToast } = useToastContext();
  const [loading, setLoading] = useState(false);
  const size = variant === 'icon' ? 13 : 14;
  const title = loading ? '문서 변환 중… (최대 30초)' : '도서실 원문 보기';

  const onClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (loading || !info.sourceRelPath) return;
    setLoading(true);
    try {
      await openSynapViewer(libraryUncPath(info.sourceRelPath));
    } catch (err) {
      showToast({
        message: (err as Error).message || '문서를 열지 못했습니다.',
        severity: NotificationSeverity.ERROR,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      disabled={loading}
      onClick={onClick}
      className={btnClass(variant, className)}
      data-library-action="synap"
    >
      {loading ? (
        <Loader2 size={size} className="animate-spin" aria-hidden="true" />
      ) : (
        <BookOpen size={size} aria-hidden="true" />
      )}
      {variant === 'label' ? <span>{loading ? '변환 중…' : '원문 보기'}</span> : null}
    </button>
  );
}

export function LoanRequestButton({
  info,
  variant,
  className,
}: {
  info: LibraryFileInfo;
  variant: LibraryActionVariant;
  className?: string;
}) {
  const { showToast } = useToastContext();
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const size = variant === 'icon' ? 13 : 14;
  const title =
    state === 'done'
      ? '대여 신청 완료'
      : state === 'sending'
        ? '대여 신청 보내는 중…'
        : '전자파일 없음 — 도서실에 대여 신청';

  const onClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state !== 'idle') return;
    setState('sending');
    try {
      await request.post('/api/bkl-library/request-loan', {
        library_id: info.libraryId,
        title: info.title,
        author: info.author,
        category: info.category,
        ref: info.ref,
        file_name: info.fileName,
      });
      setState('done');
      showToast({
        message: `대여 신청을 보냈습니다${info.title ? ` — ${info.title}` : ''}`,
        severity: NotificationSeverity.SUCCESS,
      });
    } catch (err) {
      setState('idle');
      const detail =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        (err as Error)?.message;
      showToast({
        message: `대여 신청에 실패했습니다${detail ? `: ${detail}` : ''}`,
        severity: NotificationSeverity.ERROR,
      });
    }
  };

  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      disabled={state !== 'idle'}
      onClick={onClick}
      className={btnClass(variant, cn(state === 'done' && 'text-green-600', className))}
      data-library-action="loan"
    >
      {state === 'sending' ? (
        <Loader2 size={size} className="animate-spin" aria-hidden="true" />
      ) : (
        <Mail size={size} aria-hidden="true" />
      )}
      {variant === 'label' ? <span>{state === 'done' ? '신청 완료' : '대여 신청'}</span> : null}
    </button>
  );
}

export function LibraryDownloadLink({
  sourceRelPath,
  variant,
  className,
}: {
  sourceRelPath: string;
  variant: LibraryActionVariant;
  className?: string;
}) {
  const size = variant === 'icon' ? 13 : 14;
  return (
    <a
      href={libraryDownloadUrl(sourceRelPath)}
      download
      aria-label="원문 내려받기"
      title="원문 내려받기"
      onClick={(e) => e.stopPropagation()}
      className={btnClass(variant, className)}
      data-library-action="download"
    >
      <Download size={size} aria-hidden="true" />
      {variant === 'label' ? <span>{'내려받기'}</span> : null}
    </a>
  );
}

export default function LibrarySourceActions({
  meta,
  fallbackViewer = null,
  variant = 'icon',
  className,
}: Props) {
  const info = libraryFileInfo(meta);
  const size = variant === 'icon' ? 13 : 14;

  if (!info.hasFile) {
    if (!info.available) {
      const stateLabel = info.state || '대여 불가';
      const goneTitle = `도서실 ${stateLabel} 자료 — 대여 신청 불가`;
      return (
        <span
          aria-label={goneTitle}
          title={goneTitle}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            variant === 'icon'
              ? 'inline-flex h-7 shrink-0 items-center justify-center rounded-md px-1.5 text-[10px] font-medium'
              : 'inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium',
            'border border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300',
            className,
          )}
          data-library-action="gone"
        >
          <Ban size={size} aria-hidden="true" />
          <span>{stateLabel}</span>
        </span>
      );
    }
    return <LoanRequestButton info={info} variant={variant} className={className} />;
  }

  let primary: React.ReactNode;
  if (info.sourceRelPath && isSynapSupported(info.sourceRelPath)) {
    primary = <SynapViewButton info={info} variant={variant} className={className} />;
  } else {
    // /v1/source-files/* 는 ai-api 가 도서실 NAS(\\bklfile\library\)를 읽지 못하고
    // ACL 미매핑으로 403 FORBIDDEN raw JSON 을 반환한다 — LIB 에서는 절대 폴백 링크로 쓰지 않는다.
    const usableFallback =
      fallbackViewer && !/\/v1\/source-files\//.test(fallbackViewer) ? fallbackViewer : null;
    if (usableFallback) {
      primary = (
        <a
          href={usableFallback}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="도서실 원문 보기"
          title="도서실 원문 보기"
          onClick={(e) => e.stopPropagation()}
          className={btnClass(variant, className)}
        >
          <BookOpen size={size} aria-hidden="true" />
          {variant === 'label' ? <span>{'원문 보기'}</span> : null}
        </a>
      );
    } else {
      const hasExt = Boolean(fileExtOf(info.sourceRelPath));
      const unavailableTitle = hasExt
        ? '원문 보기 불가 — 웹 뷰어에서 지원하지 않는 파일 형식입니다'
        : '전자 파일이 등록되어 있지 않은 도서입니다';
      const unavailableLabel = hasExt ? '열람 불가' : '전자파일 없음';
      primary = (
        <button
          type="button"
          disabled
          aria-label={unavailableTitle}
          title={unavailableTitle}
          onClick={(e) => e.stopPropagation()}
          className={btnClass(variant, cn('cursor-not-allowed opacity-50', className))}
          data-library-action="unavailable"
        >
          <BookOpen size={size} aria-hidden="true" />
          {variant === 'label' ? <span>{unavailableLabel}</span> : null}
        </button>
      );
    }
  }

  if (!info.downloadRelPath) {
    return <>{primary}</>;
  }

  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {primary}
      <LibraryDownloadLink
        sourceRelPath={info.downloadRelPath}
        variant={variant}
        className={className}
      />
    </span>
  );
}
