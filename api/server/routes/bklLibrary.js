/**
 * BKL 도서실 — 대여 신청 (전자파일이 없는 도서)
 *
 * 프런트(LibrarySourceActions)가 도서실 출처의 has_file === false 일 때 "대여 신청"
 * 버튼을 보여 주고, 여기로 POST 한다. 서버가 BIMS 메일 큐 API 에 메일을 넣어
 * 도서실 담당자에게 보낸다. 브라우저가 BIMS API 를 직접 치면 CORS 에 막히고,
 * 발신자(현재 로그인 사용자 이메일)는 req.user 에서 읽어야 하므로 서버 경유.
 *
 * env (librechat 컨테이너)
 *   BKL_LIBRARY_REQUEST_EMAIL       수신자 — 도서실 담당자 이메일 (필수, 없으면 503)
 *   BKL_BIMS_MAIL_QUEUE_URL         BIMS 메일 큐 API 전체 URL
 *                                   (기본 https://bims.bkl.co.kr/bims/api/mail/queue)
 *   BKL_BIMS_MAIL_RECIPIENT_FIELD   큐 API 의 수신자 필드명 (기본 receiverEmail —
 *                                   swagger 와 다르면 여기만 바꾼다)
 *   BKL_LIBRARY_REQUEST_CC          선택 — 신청자 본인에게도 사본 (1 이면 senderEmail 을 cc)
 */
const express = require('express');
const axios = require('axios');
const { logger } = require('@librechat/data-schemas');
const requireJwtAuth = require('~/server/middleware/requireJwtAuth');

const router = express.Router();
router.use(requireJwtAuth);

const MAIL_QUEUE_URL =
  process.env.BKL_BIMS_MAIL_QUEUE_URL || 'https://bims.bkl.co.kr/bims/api/mail/queue';
const RECIPIENT_FIELD = process.env.BKL_BIMS_MAIL_RECIPIENT_FIELD || 'receiverEmail';

function str(v, max = 500) {
  if (v == null) return '';
  const s = String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

function buildMail({ user, body, recipient }) {
  const title = str(body.title) || str(body.file_name) || '(제목 없음)';
  const author = str(body.author);
  const category = str(body.category);
  const ref = str(body.ref);
  const libraryId = str(body.library_id, 64);
  const fileName = str(body.file_name, 255);
  const requester = [str(user.name), str(user.email)].filter(Boolean).join(' ');

  const lines = [
    `도서명: ${title}`,
    author && `저자: ${author}`,
    category && `분류: ${category}`,
    ref && `참조: ${ref}`,
    `신청자: ${requester || '(알 수 없음)'}`,
    libraryId && `BIMS 도서 ID: ${libraryId}`,
    fileName && `파일: ${fileName}`,
    '',
    '— Prism 도서실 출처에서 자동 생성된 대여 신청입니다.',
  ].filter((l) => l !== undefined && l !== false && l !== null);

  const mail = {
    subject: `[도서실] 대여 신청 — ${title}`,
    content: lines.join('\n'),
    senderEmail: str(user.email),
    isHtml: false,
  };
  mail[RECIPIENT_FIELD] = recipient;
  if (process.env.BKL_LIBRARY_REQUEST_CC === '1' && user.email) {
    mail.ccEmail = str(user.email);
  }
  return mail;
}

router.post('/request-loan', async (req, res) => {
  const recipient = process.env.BKL_LIBRARY_REQUEST_EMAIL || '';
  if (!recipient) {
    logger.warn('[bklLibrary] BKL_LIBRARY_REQUEST_EMAIL not set — loan request rejected');
    return res
      .status(503)
      .json({ error: '도서실 담당자 이메일이 설정되지 않았습니다. 관리자에게 문의하세요.' });
  }
  const user = req.user || {};
  if (!user.email) {
    return res.status(400).json({ error: '로그인 계정에 이메일이 없어 신청할 수 없습니다.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const mail = buildMail({ user, body, recipient });

  try {
    const resp = await axios.post(MAIL_QUEUE_URL, mail, {
      timeout: 15_000,
      validateStatus: () => true,
      headers: { 'Content-Type': 'application/json' },
    });
    if (resp.status < 200 || resp.status >= 300) {
      logger.error('[bklLibrary] mail queue rejected', {
        status: resp.status,
        data: typeof resp.data === 'string' ? resp.data.slice(0, 300) : resp.data,
      });
      return res.status(502).json({ error: `메일 큐 응답 ${resp.status}` });
    }
    logger.info('[bklLibrary] loan request queued', {
      user: user.email,
      library_id: mail.content.match(/BIMS 도서 ID: (\S+)/)?.[1] ?? null,
    });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('[bklLibrary] mail queue unreachable', err?.message || err);
    return res.status(502).json({ error: '메일 서버에 연결하지 못했습니다.' });
  }
});

module.exports = router;
module.exports._buildMail = buildMail;
