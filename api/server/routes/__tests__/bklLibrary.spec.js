const express = require('express');
const request = require('supertest');

jest.mock('axios');
jest.mock('~/server/middleware/requireJwtAuth', () => (req, _res, next) => next());

const load = ({ env = {}, user } = {}) => {
  jest.resetModules();
  for (const k of [
    'BKL_LIBRARY_REQUEST_EMAIL',
    'BKL_BIMS_MAIL_QUEUE_URL',
    'BKL_BIMS_MAIL_RECIPIENT_FIELD',
    'BKL_LIBRARY_REQUEST_CC',
  ]) {
    delete process.env[k];
  }
  Object.assign(process.env, env);
  const axios = require('axios');
  axios.post = jest.fn().mockResolvedValue({ status: 200, data: { ok: true } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use('/api/bkl-library', require('../bklLibrary'));
  return { app, axios };
};

describe('POST /api/bkl-library/request-loan', () => {
  const user = { email: 'hong@bkl.co.kr', name: '홍길동' };

  it('BIMS 메일 큐에 subject/content/senderEmail/수신자 를 넣는다', async () => {
    const { app, axios } = load({
      env: { BKL_LIBRARY_REQUEST_EMAIL: 'library@bkl.co.kr' },
      user,
    });
    const res = await request(app).post('/api/bkl-library/request-loan').send({
      library_id: '63342',
      title: '민법총칙',
      author: '곽윤직',
      category: '단행본',
      file_name: '63342.pdf',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, mail] = axios.post.mock.calls[0];
    expect(url).toBe('https://bims.bkl.co.kr/bims/api/mail/queue');
    expect(mail.subject).toBe('[도서실] 대여 신청 — 민법총칙');
    expect(mail.senderEmail).toBe('hong@bkl.co.kr');
    expect(mail.receiverEmail).toBe('library@bkl.co.kr');
    expect(mail.isHtml).toBe(false);
    expect(mail.content).toContain('도서명: 민법총칙');
    expect(mail.content).toContain('저자: 곽윤직');
    expect(mail.content).toContain('신청자: 홍길동 hong@bkl.co.kr');
    expect(mail.content).toContain('BIMS 도서 ID: 63342');
  });

  it('수신자 필드명·큐 URL 은 env 로 바꿀 수 있다', async () => {
    const { app, axios } = load({
      env: {
        BKL_LIBRARY_REQUEST_EMAIL: 'library@bkl.co.kr',
        BKL_BIMS_MAIL_QUEUE_URL: 'https://nb.bkl.co.kr/x/mail/queue',
        BKL_BIMS_MAIL_RECIPIENT_FIELD: 'toEmail',
      },
      user,
    });
    await request(app).post('/api/bkl-library/request-loan').send({ title: 't' });
    const [url, mail] = axios.post.mock.calls[0];
    expect(url).toBe('https://nb.bkl.co.kr/x/mail/queue');
    expect(mail.toEmail).toBe('library@bkl.co.kr');
    expect(mail.receiverEmail).toBeUndefined();
  });

  it('담당자 이메일 미설정이면 503, 메일 안 보냄', async () => {
    const { app, axios } = load({ user });
    const res = await request(app).post('/api/bkl-library/request-loan').send({ title: 't' });
    expect(res.status).toBe(503);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('사용자 이메일 없으면 400', async () => {
    const { app } = load({
      env: { BKL_LIBRARY_REQUEST_EMAIL: 'library@bkl.co.kr' },
      user: { name: 'x' },
    });
    const res = await request(app).post('/api/bkl-library/request-loan').send({ title: 't' });
    expect(res.status).toBe(400);
  });

  it('큐 API 가 2xx 아니면 502', async () => {
    const { app, axios } = load({
      env: { BKL_LIBRARY_REQUEST_EMAIL: 'library@bkl.co.kr' },
      user,
    });
    axios.post.mockResolvedValue({ status: 500, data: 'boom' });
    const res = await request(app).post('/api/bkl-library/request-loan').send({ title: 't' });
    expect(res.status).toBe(502);
  });
});
