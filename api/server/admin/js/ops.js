'use strict';

/** 운영 현황 탭 — 인프라 헬스 + 4계열 실측 현황 + 색인 실패 원장 & 재처리 큐.
 *
 * 로그 파싱 대신 실제 저장소(Qdrant points, OpenSearch docs, PG bkl_meta/bkl_ops)를
 * 직접 실측해 표시한다.
 */
(function () {
  const A = window.BklAdmin;

  function statusBadge(st) {
    if (st === 'ok' || st === 'healthy' || st === 'green') return '<span class="badge badge-ok">정상</span>';
    if (st === 'degraded' || st === 'yellow') return '<span class="badge badge-warn">주의</span>';
    if (st === 'disabled' || st === 'not_configured') return '<span class="badge">미설정</span>';
    return '<span class="badge badge-err">오류</span>';
  }

  /* ── 1. 인프라 헬스 ─────────────────────────────────────── */
  async function loadHealth() {
    const grid = document.getElementById('ops-health-grid');
    const summaryEl = document.getElementById('ops-health-summary');
    try {
      const [h, mongoRes] = await Promise.all([
        A.getJSON('/ops/health', { section: '#ops-health-grid' }),
        fetch('/admin-api/health').then((r) => r.json()).catch((e) => ({ status: 'error', detail: e.message })),
      ]);
      const c = h.components || {};
      const items = [
        { name: 'PostgreSQL (bkl_meta)', st: c.postgres_meta?.status, sub: c.postgres_meta?.latency_ms != null ? c.postgres_meta.latency_ms + 'ms' : (c.postgres_meta?.error || '') },
        { name: 'PostgreSQL (bkl_ops)', st: c.postgres_ops?.status, sub: c.postgres_ops?.latency_ms != null ? c.postgres_ops.latency_ms + 'ms' : (c.postgres_ops?.error || '') },
        { name: 'MongoDB (LibreChat)', st: mongoRes?.status === 'ok' ? 'ok' : 'error', sub: mongoRes?.detail || 'ping ok' },
        { name: 'Qdrant', st: c.qdrant?.status, sub: c.qdrant?.latency_ms != null ? c.qdrant.latency_ms + 'ms' : (c.qdrant?.error || '') },
        { name: 'OpenSearch', st: c.opensearch?.status, sub: c.opensearch?.latency_ms != null ? c.opensearch.latency_ms + 'ms' : (c.opensearch?.error || '') },
        { name: 'Redis', st: c.redis?.status, sub: c.redis?.latency_ms != null ? c.redis.latency_ms + 'ms' : (c.redis?.error || '') },
        { name: 'OCR 서비스', st: c.ocr?.status, sub: c.ocr?.latency_ms != null ? c.ocr.latency_ms + 'ms' : (c.ocr?.error || '') },
      ];
      (c.embeddings || []).forEach((e, idx) => {
        items.push({
          name: '임베딩 노드 #' + (idx + 1),
          st: e.status,
          sub: (e.latency_ms != null ? e.latency_ms + 'ms · ' : '') + (e.url || e.error || ''),
        });
      });

      const gt = h.gemini_transport || {};
      items.push({
        name: 'Gemini 전송 경로',
        st: gt.mode ? 'ok' : 'degraded',
        sub: `${gt.mode || 'unknown'}${gt.vertex_key ? ' · Vertex 키 설정됨' : ''}`,
      });
      const px = h.llm_proxy || {};
      items.push({
        name: 'LLM 프록시 (/v1/proxy)',
        st: px.configured ? 'ok' : 'not_configured',
        sub: px.configured ? `소스 ${(px.sources || []).join(', ')}` : 'BKL_USAGE_INGEST_KEYS 미설정',
      });
      const mk = h.masking || {};
      items.push({
        name: '비식별화(가명화)',
        st: mk.enabled ? 'ok' : 'degraded',
        sub: `기본 L${mk.default_level ?? 0} · ${(mk.baseline || []).join(',')}`,
      });

      summaryEl.innerHTML = statusBadge(h.status) + ' · ' + A.fmtKST(h.checked_at);
      grid.innerHTML = items.map((it) => `
        <div class="ops-health-card ops-st-${A.escHtml(it.st || 'error')}">
          <div class="ops-health-head"><span>${A.escHtml(it.name)}</span>${statusBadge(it.st)}</div>
          <div class="ops-health-sub" title="${A.escHtml(it.sub || '')}">${A.escHtml(it.sub || '—')}</div>
        </div>`).join('');
    } catch (e) {
      summaryEl.innerHTML = '<span class="err-text">헬스 조회 실패</span>';
      grid.innerHTML = `<div class="err-text">${A.escHtml(e.message)}</div>`;
    }
  }

  /* ── 2. 4계열 & 저장소 실측 현황 ───────────────────────── */
  async function loadOverview() {
    const j = await A.getJSON('/ops/overview', { section: '#ops-families-cards' });
    const f = j.families || {};

    // Legacy (bkl_ops)
    const leg = f.legacy || {};
    const legEl = document.getElementById('ops-c-legacy');
    const legSub = document.getElementById('ops-c-legacy-sub');
    if (leg.available) {
      const stages = leg.by_stage || {};
      legEl.textContent = `${leg.progress_pct ?? 0}%`;
      legSub.textContent = `색인 ${A.fmtNum(leg.indexed)} / 전체 ${A.fmtNum(leg.total)} (대기 ${A.fmtNum(stages.pending)} · 제외 ${A.fmtNum(stages.skipped)})`;
    } else {
      legEl.textContent = '미연결';
      legSub.textContent = leg.error || 'bkl_ops DB 접근 불가';
    }

    // Legacy 상세 배너 (경고 + 진행률 바)
    const legPanel = document.getElementById('ops-legacy-detail');
    if (leg.available) {
      const warns = (leg.warnings || []).map((w) => `<li>${A.escHtml(w)}</li>`).join('');
      const pct = Math.min(100, Math.max(0, Number(leg.progress_pct || 0)));
      const byPass = (leg.by_pass_stage || []).map((r) => `Pass ${r.pass_no} · ${r.stage}: ${A.fmtNum(r.count)}건 (청크 ${A.fmtNum(r.chunks_sum)})`).join(' / ');
      legPanel.innerHTML = `
        <div class="ops-progress-wrap">
          <div class="ops-progress-bar"><div class="ops-progress-fill" style="width:${pct}%"></div></div>
          <div class="ops-progress-meta">PK: <code>${A.escHtml((leg.pk_columns || []).join(', ') || 'unknown')}</code> · 마지막 갱신: ${A.fmtKST(leg.last_updated)} · ${A.escHtml(byPass || '')}</div>
        </div>
        ${warns ? `<ul class="ops-warn-list">${warns}</ul>` : ''}`;
    } else {
      legPanel.innerHTML = `<div class="user-email">bkl_ops 조회 불가: ${A.escHtml(leg.error || 'BKL_OPS_POSTGRES_DB 확인 필요')}</div>`;
    }

    // Daily Sync
    const ds = f.daily_sync || {};
    document.getElementById('ops-c-sync').textContent = ds.last_completed_date || '—';
    document.getElementById('ops-c-sync-sub').textContent = ds.error
      ? ds.error
      : `최근 완료 기준일` + (ds.stale_running > 0 ? ` · ⚠ 장기 실행/고착 ${ds.stale_running}건` : ' · 고착 잡 없음');

    // Library
    const lib = f.library || {};
    document.getElementById('ops-c-library').textContent = lib.total != null ? A.fmtNum(lib.total) : '—';
    document.getElementById('ops-c-library-sub').textContent = lib.error
      ? lib.error
      : `청크 보유 ${A.fmtNum(lib.with_chunks)}건 · 총 청크 ${A.fmtNum(lib.chunks_sum)}`;

    // DB-Lib
    const dbl = f.dblib || {};
    document.getElementById('ops-c-dblib').textContent = dbl.total_docs != null ? A.fmtNum(dbl.total_docs) : '—';
    const lastRun = (dbl.recent_runs || [])[0];
    document.getElementById('ops-c-dblib-sub').textContent = dbl.error
      ? dbl.error
      : lastRun ? `최근 실행: ${lastRun.status} (${A.fmtKST(lastRun.started_at)})` : 'db_library_docs 실측';

    // 미해결 색인 실패
    const fail = j.failures || {};
    document.getElementById('ops-c-failures').textContent = fail.unresolved_total != null ? A.fmtNum(fail.unresolved_total) : '—';
    const rj = fail.retry_jobs_by_status || {};
    document.getElementById('ops-c-failures-sub').textContent = fail.error
      ? fail.error
      : `재처리 큐 대기 ${A.fmtNum(rj.queued)} · 실행 중 ${A.fmtNum(rj.running)}`;

    // Qdrant 표
    const qBody = document.getElementById('ops-qdrant-tbody');
    const qCols = (j.qdrant && j.qdrant.collections) || [];
    if (!qCols.length) {
      qBody.innerHTML = `<tr class="empty-row"><td colspan="4">${A.escHtml(j.qdrant?.error || '컬렉션 없음')}</td></tr>`;
    } else {
      qBody.innerHTML = qCols.map((x) => `<tr>
        <td><code>${A.escHtml(x.name)}</code></td>
        <td>${statusBadge(x.status)}</td>
        <td class="num"><b>${A.fmtNum(x.points)}</b></td>
        <td class="num">${A.fmtNum(x.indexed_vectors)}</td>
      </tr>`).join('');
    }

    // OpenSearch 표
    const oBody = document.getElementById('ops-os-tbody');
    const oIdx = (j.opensearch && j.opensearch.indices) || [];
    if (!oIdx.length) {
      oBody.innerHTML = `<tr class="empty-row"><td colspan="4">${A.escHtml(j.opensearch?.error || '인덱스 없음')}</td></tr>`;
    } else {
      oBody.innerHTML = oIdx.map((x) => `<tr>
        <td><code>${A.escHtml(x.index)}</code></td>
        <td>${statusBadge(x.health)}</td>
        <td class="num"><b>${A.fmtNum(x.docs)}</b></td>
        <td class="num">${A.escHtml(x.store_size || '—')}</td>
      </tr>`).join('');
    }
  }

  /* ── 3. 색인 실패 목록 & 재처리 큐 ──────────────────────── */
  async function loadFailures() {
    const tbody = document.getElementById('ops-fail-tbody');
    const col = document.getElementById('ops-fail-collection').value.trim();
    const stage = document.getElementById('ops-fail-stage').value;
    const q = document.getElementById('ops-fail-q').value.trim();
    const resolved = document.getElementById('ops-fail-resolved').value;
    const params = ['limit=100'];
    if (col) params.push('collection=' + encodeURIComponent(col));
    if (stage) params.push('stage=' + encodeURIComponent(stage));
    if (q) params.push('q=' + encodeURIComponent(q));
    if (resolved !== 'all') params.push('resolved=' + resolved);
    try {
      const j = await A.getJSON('/indexing/failures?' + params.join('&'), { section: '#ops-fail-tbody' });
      const rows = j.items || j.rows || [];
      document.getElementById('ops-fail-count').textContent = `총 ${A.fmtNum(j.total ?? rows.length)}건 (최대 100건 표시)`;
      if (!rows.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="7">조건에 맞는 실패 내역이 없습니다</td></tr>';
        return;
      }
      tbody.innerHTML = rows.map((r) => `<tr>
        <td><input type="checkbox" class="ops-fail-chk" value="${r.id}" data-col="${A.escHtml(r.collection || '')}" /></td>
        <td style="white-space:nowrap">${A.fmtKST(r.failed_at || r.updated_at)}</td>
        <td><code>${A.escHtml(r.collection || '—')}</code></td>
        <td><span class="badge">${A.escHtml(r.stage || '—')}</span></td>
        <td>${A.escHtml(r.fail_type || '—')}</td>
        <td class="text-clip" title="${A.escHtml(r.file_path || '')}">${A.escHtml(r.file_name || r.file_path || '—')}</td>
        <td class="text-clip" title="${A.escHtml(r.error_summary || '')}">${A.escHtml(String(r.error_summary || '').slice(0, 120))}</td>
      </tr>`).join('');
    } catch (e) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">실패 원장 조회 오류: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  async function loadRetryJobs() {
    const tbody = document.getElementById('ops-retry-tbody');
    try {
      const j = await A.getJSON('/indexing/retry?limit=30', { section: '#ops-retry-tbody' });
      const jobs = j.jobs || [];
      if (!jobs.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="7">등록된 재처리 작업이 없습니다</td></tr>';
        return;
      }
      tbody.innerHTML = jobs.map((job) => {
        const st = job.status || '';
        const canCancel = st === 'queued';
        return `<tr>
          <td><code>${A.escHtml(job.job_id || '')}</code></td>
          <td><code>${A.escHtml(job.collection || '—')}</code></td>
          <td>${A.escHtml(st)}</td>
          <td class="num">${A.fmtNum(job.total_files ?? (job.file_paths || []).length)}</td>
          <td class="text-clip" title="${A.escHtml(JSON.stringify(job.overrides || {}))}"><code>${A.escHtml(JSON.stringify(job.overrides || {}))}</code></td>
          <td style="white-space:nowrap">${A.fmtKST(job.created_at)}</td>
          <td>${canCancel ? `<button class="btn-link danger ops-retry-cancel" data-id="${A.escHtml(job.job_id)}">취소</button>` : '—'}</td>
        </tr>`;
      }).join('');
      tbody.querySelectorAll('.ops-retry-cancel').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm(`재처리 작업 ${btn.dataset.id} 을(를) 취소할까요?`)) return;
          try {
            await A.sendJSON('POST', '/indexing/retry/' + encodeURIComponent(btn.dataset.id) + '/cancel', {});
            await Promise.all([loadRetryJobs(), loadOverview()]);
          } catch (e) {
            alert('취소 실패: ' + e.message);
          }
        });
      });
    } catch (e) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">재처리 큐 조회 오류: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  async function enqueueSelectedRetry() {
    const chks = [...document.querySelectorAll('.ops-fail-chk:checked')];
    const msgEl = document.getElementById('ops-retry-msg');
    if (!chks.length) {
      msgEl.textContent = '재처리할 실패 행을 먼저 선택하세요.';
      msgEl.classList.add('err');
      return;
    }
    const ids = chks.map((c) => Number(c.value)).filter((n) => Number.isFinite(n));
    const col = document.getElementById('ops-fail-collection').value.trim() || chks[0].dataset.col || undefined;
    const overrides = {};
    const maxPages = document.getElementById('ops-ov-max-pages').value.trim();
    const engine = document.getElementById('ops-ov-engine').value.trim();
    const model = document.getElementById('ops-ov-model').value.trim();
    if (maxPages) overrides.max_pdf_pages = Number(maxPages);
    if (engine) overrides.ocr_engine = engine;
    if (model) overrides.model = model;
    const note = document.getElementById('ops-ov-note').value.trim() || null;

    if (!confirm(`선택한 ${ids.length}건을 재처리 큐에 등록할까요?`)) return;
    msgEl.classList.remove('err');
    msgEl.textContent = '등록 중...';
    try {
      const res = await A.sendJSON('POST', '/indexing/retry', {
        failure_ids: ids,
        collection: col,
        overrides,
        note,
      });
      msgEl.textContent = `등록 완료: ${res.job_id} (${res.how_to_run || '워커에서 처리'})`;
      await Promise.all([loadRetryJobs(), loadOverview()]);
    } catch (e) {
      msgEl.textContent = '등록 실패: ' + e.message;
      msgEl.classList.add('err');
    }
  }

  async function load() {
    await Promise.all([
      loadHealth().catch(console.error),
      loadOverview().catch(console.error),
      loadFailures().catch(console.error),
      loadRetryJobs().catch(console.error),
    ]);
  }

  document.getElementById('ops-fail-search-btn').addEventListener('click', () => loadFailures().catch(console.error));
  document.getElementById('ops-fail-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadFailures().catch(console.error); });
  document.getElementById('ops-fail-check-all').addEventListener('change', (e) => {
    document.querySelectorAll('.ops-fail-chk').forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById('ops-retry-enqueue-btn').addEventListener('click', () => enqueueSelectedRetry().catch(console.error));
  document.getElementById('ops-retry-refresh').addEventListener('click', () => loadRetryJobs().catch(console.error));

  A.registerTab('ops', { load });
})();
