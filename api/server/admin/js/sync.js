'use strict';

/** 일배치 동기화 & 분산 작업 큐 탭:
 * 1) Pull 워커 클러스터 상태(aw03/aw04/aw05) + 전역 일시정지 토글 (/tasks/control)
 * 2) 계열별(matter/dblib/library) 날짜 범위 작업 등록 → bkl_ops.task_runs / task_shards
 * 3) 분산 큐 목록 + 샤드별 로그 tail 조회 + 중단(abort)/취소(delete)
 * 4) 기존 1일 동기 미리보기(/sync/daily dry_run=true) + daily_sync_jobs 실행 이력/검증(Phase E)
 */
(function () {
  const A = window.BklAdmin;

  const PHASE_LABELS = {
    metadata: 'A. 메타데이터 업데이트',
    files: 'B. 파일 변경 처리',
    new_cases: 'C. 신규 사건 인덱싱',
    wiki: 'D. Wiki Rebuild',
  };
  let pollTimer = null;
  let currentJobId = null;
  let tqPollTimer = null;
  let currentLogRunId = null;
  let currentPaused = false;

  /* ── 입력값 ─────────────────────────────────────────────── */
  function selectedTypes() {
    const types = [];
    if (document.getElementById('sync-type-new').checked) types.push('new_cases');
    if (document.getElementById('sync-type-meta').checked) types.push('metadata');
    if (document.getElementById('sync-type-files').checked) types.push('files');
    return types;
  }

  function setMsg(text, isError) {
    const el = document.getElementById('sync-msg');
    el.textContent = text || '';
    el.style.color = isError ? '#b91c1c' : '#6b7280';
  }

  /* ── 분산 작업 큐 (bkl_ops.task_runs / task_shards) ─────── */
  const TQ_STATUS_BADGE = {
    pending: '<span class="badge">대기</span>',
    running: '<span class="badge badge-warn">실행 중</span>',
    abort_requested: '<span class="badge badge-warn">중단 요청</span>',
    succeeded: '<span class="badge badge-ok">완료</span>',
    failed: '<span class="badge badge-err">실패</span>',
    aborted: '<span class="badge">중단됨</span>',
  };

  function targetLabel(run) {
    const p = run.params || {};
    if (run.kind === 'matter') {
      return `${p.date || ''}${p.dry_run ? ' (dry-run)' : ''}`;
    }
    if (run.kind === 'dblib' || run.kind === 'library') {
      return `${p.from || ''} ~ ${p.to || ''}${p.dry_run ? ' (dry-run)' : ''}`;
    }
    if (run.kind === 'legacy') {
      return `batch ${p.batch_from}~${p.batch_to} (${p.collection || ''})`;
    }
    return JSON.stringify(p);
  }

  async function loadTasks(silent) {
    const tbody = document.getElementById('tq-runs-tbody');
    const wBar = document.getElementById('tq-workers-bar');
    const ctrlEl = document.getElementById('tq-control-status');
    const pauseBtn = document.getElementById('btn-tq-toggle-pause');
    try {
      const j = await A.getJSON('/tasks?limit=50', silent ? { silent: true } : undefined);
      const ctrl = j.control || {};
      currentPaused = Boolean(ctrl.paused);
      ctrlEl.innerHTML = currentPaused
        ? `<span class="badge badge-warn">일시정지 중</span>${ctrl.pause_reason ? ' · ' + A.escHtml(ctrl.pause_reason) : ''}`
        : '<span class="badge badge-ok">정상 폴링 허용</span>';
      pauseBtn.textContent = currentPaused ? '워커 재개' : '워커 일시정지';
      pauseBtn.classList.toggle('btn-danger', !currentPaused);

      const workers = j.workers || [];
      if (!workers.length) {
        wBar.innerHTML = '<span class="user-email">등록된 Pull 워커가 없습니다. 각 노드(.3/.4/.5)에서 <code>python3 -m src.worker.poller</code> 기동 후 표시됩니다.</span>';
      } else {
        wBar.innerHTML = workers.map((w) => {
          const stBadge = !w.online
            ? '<span class="badge badge-err">오프라인</span>'
            : w.status === 'busy'
              ? '<span class="badge badge-warn">실행 중</span>'
              : w.status === 'paused'
                ? '<span class="badge">일시정지</span>'
                : '<span class="badge badge-ok">유휴</span>';
          return `<div class="ops-health-card" style="padding:6px 10px; min-width:170px;">
            <div class="ops-health-head"><code>${A.escHtml(w.worker_id)}</code>${stBadge}</div>
            <div class="ops-health-sub">최근 신호 ${A.fmtKST(w.last_seen_at)}${w.current_shard_id ? ' · shard #' + w.current_shard_id : ''}</div>
          </div>`;
        }).join('');
      }

      const runs = j.runs || [];
      if (!runs.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="9">등록된 분산 작업이 없습니다</td></tr>';
        stopTqPolling();
        return;
      }
      let hasActive = false;
      tbody.innerHTML = runs.map((r) => {
        const active = r.status === 'running' || r.status === 'abort_requested';
        if (active) hasActive = true;
        const done = Number(r.shards_succeeded || 0);
        const fail = Number(r.shards_failed || 0);
        const tot = Number(r.total_shards || 1);
        const shardTxt = `${done}/${tot}` + (fail ? ` (실패 ${fail})` : '');
        const wTxt = (r.workers || []).join(', ') || '—';
        let act = '<button class="btn-link tq-log-btn" data-id="' + r.id + '">로그</button>';
        if (r.status === 'pending') {
          act += ` <button class="btn-link danger tq-del-btn" data-id="${r.id}">취소</button>`;
        } else if (active) {
          act += ` <button class="btn-link danger tq-abort-btn" data-id="${r.id}">중단</button>`;
        }
        return `<tr class="tq-run-row" data-id="${r.id}" style="cursor:pointer;">
          <td>#${r.id}</td>
          <td><code>${A.escHtml(r.kind)}</code></td>
          <td>${A.escHtml(targetLabel(r))}</td>
          <td>${TQ_STATUS_BADGE[r.status] || A.escHtml(r.status)}</td>
          <td style="white-space:nowrap;">${shardTxt}</td>
          <td><code>${A.escHtml(wTxt)}</code></td>
          <td>${A.escHtml(r.requested_by || '—')}</td>
          <td style="white-space:nowrap;">${A.fmtKST(r.started_at || r.created_at)}</td>
          <td style="white-space:nowrap;">${act}</td>
        </tr>`;
      }).join('');

      if (hasActive && !tqPollTimer) {
        tqPollTimer = setInterval(() => loadTasks(true), 10000);
      } else if (!hasActive) {
        stopTqPolling();
      }
    } catch (e) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="9">작업 큐 조회 실패: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  function stopTqPolling() {
    if (tqPollTimer) { clearInterval(tqPollTimer); tqPollTimer = null; }
  }

  async function loadFamilyStatus() {
    const el = document.getElementById('tq-family-status');
    try {
      const ov = await A.getJSON('/ops/overview', { silent: true });
      const f = ov.families || {};
      const m = f.daily_sync?.last_completed_date || '—';
      const l = f.library?.last_updated ? A.fmtDate(f.library.last_updated) : '—';
      const d = f.dblib?.last_updated ? A.fmtDate(f.dblib.last_updated) : '—';
      el.textContent = `최근 실측 — matter: ${m} · dblib: ${d} · library: ${l}`;
    } catch (_) {
      el.textContent = '';
    }
  }

  async function togglePause() {
    const nextPaused = !currentPaused;
    let reason = null;
    if (nextPaused) {
      reason = prompt('워커 일시정지 사유를 입력하세요 (예: legacy autopilot 실행 중)', 'manual legacy indexing');
      if (reason === null) return;
    }
    try {
      await A.sendJSON('PUT', '/tasks/control', { paused: nextPaused, pause_reason: reason });
      await loadTasks(false);
    } catch (e) {
      alert('상태 변경 실패: ' + e.message);
    }
  }

  async function enqueueTask() {
    const kind = document.getElementById('tq-kind').value;
    const dateFrom = document.getElementById('sync-date').value;
    const dateTo = document.getElementById('sync-date-to').value || dateFrom;
    const dryRun = document.getElementById('tq-dry-run').checked;
    const shardVal = document.getElementById('tq-shards').value;
    const targetWorker = document.getElementById('tq-target-worker').value || null;
    const onError = document.getElementById('tq-on-error').value;

    if (!dateFrom) { setMsg('시작일을 선택하세요.', true); return; }
    const params = { from: dateFrom, to: dateTo, dry_run: dryRun };
    if (kind === 'matter') {
      const types = selectedTypes();
      if (!types.length) { setMsg('처리 유형을 하나 이상 선택하세요.', true); return; }
      params.types = types;
    }
    const label = `${kind} (${dateFrom} ~ ${dateTo}${dryRun ? ', dry-run' : ''})`;
    if (!confirm(`분산 작업 큐에 등록할까요?\n${label}`)) return;

    setMsg('큐에 등록 중...');
    try {
      const body = {
        kind,
        params,
        on_error: onError,
        trigger_source: 'admin-ui',
      };
      if (shardVal) body.shard_total = Number(shardVal);
      if (targetWorker) body.target_worker = targetWorker;
      const res = await A.sendJSON('POST', '/tasks', body);
      const count = (res.runs || []).length;
      setMsg(`등록 완료: ${count}건 (${kind}, ${dateFrom} ~ ${dateTo}). 유휴 워커가 30초 내 자동 착수합니다.`);
      await loadTasks(false);
    } catch (e) {
      setMsg('등록 실패: ' + e.message, true);
    }
  }

  async function openTaskLog(runId) {
    currentLogRunId = runId;
    if (A.state.currentTab === 'sync') A.setUrlState({ run: runId, job: null });
    const panel = document.getElementById('tq-log-panel');
    const sub = document.getElementById('tq-log-sub');
    const body = document.getElementById('tq-log-body');
    panel.style.display = '';
    sub.textContent = `#${runId} 조회 중...`;
    body.innerHTML = '<div class="user-email">로딩 중...</div>';
    try {
      const data = await A.getJSON('/tasks/' + encodeURIComponent(runId) + '/log');
      const r = data.run || {};
      sub.textContent = `#${r.id} · ${r.kind} · ${r.status} · ${targetLabel(r)}`;
      const shards = data.shards || [];
      if (!shards.length) {
        body.innerHTML = '<div class="user-email">샤드 정보 없음</div>';
        return;
      }
      body.innerHTML = shards.map((s) => `
        <div style="border:1px solid #e5e7eb; border-radius:8px; margin-bottom:10px; overflow:hidden;">
          <div style="background:#f9fafb; padding:8px 12px; display:flex; gap:10px; align-items:center; font-size:12px;">
            <b>shard ${s.shard_id}/${s.shard_total}</b>
            ${TQ_STATUS_BADGE[s.status] || A.escHtml(s.status)}
            <span>워커: <code>${A.escHtml(s.claimed_by || s.target_worker || '자동')}</code></span>
            ${s.exit_code != null ? `<span>exit=${s.exit_code}</span>` : ''}
            ${s.heartbeat_at ? `<span>HB ${A.fmtKST(s.heartbeat_at)}</span>` : ''}
            ${s.error ? `<span class="err-text">${A.escHtml(s.error)}</span>` : ''}
          </div>
          <pre style="margin:0; padding:10px 12px; max-height:240px; overflow:auto; font-size:11px; background:#111827; color:#e5e7eb; white-space:pre-wrap;">${A.escHtml(s.log_tail || '(로그 없음)')}</pre>
        </div>`).join('');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      body.innerHTML = `<div class="err-text">로그 조회 실패: ${A.escHtml(e.message)}</div>`;
    }
  }

  /* ── 미리보기 (기존 1일 동기 dry_run) ────────────────────── */
  async function preview() {
    setMsg('시작일 변경사항 조회 중...');
    try {
      const j = await A.sendJSON('POST', '/sync/daily', {
        date: document.getElementById('sync-date').value || null,
        dry_run: true,
        types: selectedTypes(),
        triggered_by: 'admin-ui',
      });
      const s = j.changes_summary || {};
      document.getElementById('sync-preview-sub').textContent =
        `${j.date} · 신규 ${s.new_cases || 0} / 메타 ${s.metadata_changes || 0} / 파일 ${s.file_changes || 0} (source: ${j.source})`;
      const rows = [];
      const c = j.changes || {};
      (c.new_closed_cases || []).forEach((x) => rows.push(
        `<tr><td>신규 종결사건</td><td>${A.escHtml(x.matter_uid)}</td><td class="text-clip">${A.escHtml(x.case_name || x.case_no || '')}</td></tr>`));
      (c.metadata_changes || []).forEach((x) => rows.push(
        `<tr><td>메타데이터</td><td>${A.escHtml(x.matter_uid)}</td><td class="text-clip">${A.escHtml((x.changed_fields || []).join(', '))}</td></tr>`));
      (c.file_changes || []).forEach((m) => (m.changes || []).forEach((f) => rows.push(
        `<tr><td>파일 ${A.escHtml(f.action)}</td><td>${A.escHtml(m.matter_uid)}</td><td class="text-clip">${A.escHtml(f.file_name || f.imanage_doc_id)}</td></tr>`)));
      document.getElementById('sync-preview-tbody').innerHTML =
        rows.length ? rows.join('') : '<tr class="empty-row"><td colspan="3">변경사항이 없습니다</td></tr>';
      document.getElementById('sync-preview-panel').style.display = '';
      setMsg('');
    } catch (e) {
      setMsg('미리보기 실패: ' + e.message, true);
    }
  }

  /* ── 기존 daily_sync_jobs 진행 polling / 이력 / 검증 ─────── */
  function startPolling(jobId) {
    currentJobId = jobId;
    stopPolling();
    document.getElementById('sync-progress-panel').style.display = '';
    pollTimer = setInterval(pollOnce, 3000);
    pollOnce();
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  async function pollOnce() {
    if (!currentJobId) return;
    try {
      const job = await A.getJSON('/sync/daily/' + encodeURIComponent(currentJobId), { silent: true });
      renderProgress(job);
      if (job.status === 'completed' || job.status === 'failed') {
        stopPolling();
        loadHistory();
      }
    } catch (e) {
      console.warn('sync poll error', e);
    }
  }

  function renderProgress(job) {
    document.getElementById('sync-progress-sub').textContent =
      `${job.job_id} · ${job.status}` + (job.date ? ` · 기준일 ${job.date}` : '');
    const p = job.progress || {};
    const rows = Object.keys(PHASE_LABELS).map((k) => {
      const v = p[k] || { total: 0, done: 0, failed: 0 };
      const pct = v.total ? Math.round((v.done / v.total) * 100) : 0;
      return `<tr>
        <td style="text-align:left; white-space:nowrap;">${PHASE_LABELS[k]}</td>
        <td style="white-space:nowrap;">${v.done}/${v.total} (${pct}%)</td>
        <td>${v.failed || 0}</td>
        <td class="text-clip">${A.escHtml(v.current || '')}</td>
      </tr>`;
    });
    document.getElementById('sync-progress-tbody').innerHTML = rows.join('');
    const errs = job.errors || [];
    document.getElementById('sync-progress-errors').innerHTML = errs.length
      ? '오류 ' + errs.length + '건:<br>' + errs.slice(0, 10).map((e) =>
          `${A.escHtml(e.matter_uid || '')} ${A.escHtml(e.type || '')} — ${A.escHtml(String(e.error || '').slice(0, 160))}`
        ).join('<br>')
      : '';
  }

  const STATUS_LABELS = { completed: '완료', failed: '실패', running: '실행 중', accepted: '대기', pending: '대기' };

  function verifyBadge(rs) {
    const v = (rs || {}).verification;
    if (!v || !v.status) return '<span style="color:#9ca3af;">미검증</span>';
    if (v.status === 'ok') return '<span style="color:#047857; font-weight:600;">일치</span>';
    if (v.status === 'inconsistent') {
      const n = v.mismatch_count != null ? v.mismatch_count : (v.mismatches || []).length;
      return `<span style="color:#b91c1c; font-weight:600;">불일치 ${n}</span>`;
    }
    return '<span style="color:#9ca3af;">항목 없음</span>';
  }

  async function loadHistory() {
    const tbody = document.getElementById('sync-history-tbody');
    try {
      const j = await A.getJSON('/sync/daily/history?limit=30');
      const syncs = j.syncs || [];
      if (!syncs.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="11">실행 이력이 없습니다</td></tr>';
        return;
      }
      tbody.innerHTML = syncs.map((s) => {
        const cs = s.changes_summary || {};
        const rs = s.result_summary || {};
        const running = s.status === 'running' || s.status === 'accepted' || s.status === 'pending';
        const dur = rs.duration_seconds != null ? Math.round(rs.duration_seconds) + 's' : '—';
        const abortBtn = running
          ? `<button class="btn-link danger sync-abort-btn" data-job="${A.escHtml(s.job_id)}" title="고착된 잡을 failed 처리">중단/정리</button>`
          : '—';
        return `<tr class="sync-row${running ? ' sync-running' : ''}" data-job="${A.escHtml(s.job_id)}" style="cursor:pointer;">
          <td style="white-space:nowrap;">${A.fmtKST(s.started_at || s.created_at)}</td>
          <td>${A.escHtml(s.date || '')}</td>
          <td>${A.escHtml(STATUS_LABELS[s.status] || s.status)}</td>
          <td>${A.fmtNum(cs.new_cases)}</td>
          <td>${A.fmtNum(cs.metadata_changes)}</td>
          <td>${A.fmtNum(cs.file_changes)}</td>
          <td>${rs.success != null ? A.fmtNum(rs.success) : '—'}</td>
          <td>${rs.failed != null ? A.fmtNum(rs.failed) : '—'}</td>
          <td>${dur}</td>
          <td style="white-space:nowrap;">${verifyBadge(rs)}</td>
          <td style="white-space:nowrap;">${abortBtn}</td>
        </tr>`;
      }).join('');
      const runningRow = tbody.querySelector('tr.sync-running');
      if (runningRow && !pollTimer) startPolling(runningRow.dataset.job);
    } catch (e) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="11">이력 조회 실패: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  let detailJobId = null;
  const LOG_STATUS_LABELS = { success: '성공', failed: '실패', skipped: '건너뜀', partial: '부분' };
  const LOG_TYPE_LABELS = {
    new_case: '신규 사건', metadata: '메타데이터', file_add: '파일 추가',
    file_modify: '파일 수정', file_delete: '파일 삭제', wiki_rebuild: 'Wiki',
  };

  function renderVerifyReport(v) {
    const el = document.getElementById('sync-verify-report');
    if (!v || !v.status) {
      el.innerHTML = '<span style="color:#9ca3af;">아직 검증되지 않았습니다. "검증 실행"을 눌러 스토리지(Qdrant · OpenSearch · PostgreSQL · grep) 반영 상태를 대조할 수 있습니다.</span>';
      return null;
    }
    const byType = Object.entries(v.by_type || {}).map(([k, s]) =>
      `${LOG_TYPE_LABELS[k] || k} ${s.checked}건${s.mismatch ? ` (불일치 ${s.mismatch})` : ''}`).join(' · ');
    const head = v.status === 'ok'
      ? '<span style="color:#047857; font-weight:600;">✓ 스토리지 일치</span>'
      : v.status === 'inconsistent'
        ? `<span style="color:#b91c1c; font-weight:600;">✗ 불일치 ${v.mismatch_count}건</span>`
        : '<span style="color:#9ca3af;">검증 대상 항목 없음</span>';
    let html = `<div>${head} — 검사 ${v.checked}건, 제외 ${v.skipped || 0}건`
      + (v.checked_at ? ` · ${A.fmtKST(v.checked_at)}` : '') + '</div>';
    if (byType) html += `<div style="margin-top:4px; color:#6b7280; font-size:12px;">${A.escHtml(byType)}</div>`;
    if (v.note) html += `<div style="margin-top:4px; color:#9ca3af; font-size:12px;">${A.escHtml(v.note)}</div>`;
    const mm = v.mismatches || [];
    if (mm.length) {
      html += '<div style="margin-top:8px; font-size:12px; color:#b91c1c;">'
        + mm.slice(0, 20).map((m) =>
            `${A.escHtml(LOG_TYPE_LABELS[m.change_type] || m.change_type || '')} `
            + `${A.escHtml(m.matter_uid || '')} ${A.escHtml(m.file_name || m.doc_id || '')} — `
            + `기대: ${A.escHtml(m.expected || '')} / 실제: ${A.escHtml(JSON.stringify(m.actual || {}))}`
          ).join('<br>')
        + (mm.length > 20 ? `<br>… 외 ${mm.length - 20}건` : '')
        + '</div>';
    }
    el.innerHTML = html;
    const keys = new Set();
    mm.forEach((m) => { if (m.doc_id) keys.add('d:' + m.doc_id); else if (m.matter_uid) keys.add('m:' + (m.change_type || '') + ':' + m.matter_uid); });
    return keys;
  }

  function renderDetailLog(entries, mismatchKeys) {
    const tbody = document.getElementById('sync-detail-tbody');
    if (!entries.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="6">처리 항목이 없습니다</td></tr>';
      return;
    }
    tbody.innerHTML = entries.map((e) => {
      const d = e.detail || {};
      const label = d.file_name || e.imanage_doc_id || '';
      const info = e.status === 'failed'
        ? (d.error || d.reason || '')
        : (d.error || d.reason || d.warning || (d.chunks != null ? `chunks ${d.chunks}` : '') || (d.wiki_status || ''));
      const isMismatch = mismatchKeys && (
        (e.doc_id && mismatchKeys.has('d:' + e.doc_id)) ||
        (e.matter_uid && mismatchKeys.has('m:' + (e.change_type || '') + ':' + e.matter_uid))
      );
      const color = e.status === 'failed' ? '#b91c1c' : e.status === 'skipped' ? '#9ca3af' : e.status === 'partial' ? '#b45309' : '#047857';
      return `<tr${isMismatch ? ' style="background:#fef2f2;"' : ''}>
        <td>${e.id != null ? e.id : ''}</td>
        <td style="white-space:nowrap;">${A.escHtml(LOG_TYPE_LABELS[e.change_type] || e.change_type || '')}</td>
        <td>${A.escHtml(e.matter_uid || '')}</td>
        <td class="text-clip" title="${A.escHtml(e.doc_id || '')}">${A.escHtml(label || e.doc_id || '')}</td>
        <td style="color:${color}; white-space:nowrap;">${A.escHtml(LOG_STATUS_LABELS[e.status] || e.status)}${isMismatch ? ' ⚠' : ''}</td>
        <td class="text-clip">${A.escHtml(String(info).slice(0, 200))}</td>
      </tr>`;
    }).join('');
  }

  async function openDetail(jobId) {
    detailJobId = jobId;
    if (A.state.currentTab === 'sync') A.setUrlState({ job: jobId, run: null });
    const panel = document.getElementById('sync-detail-panel');
    panel.style.display = '';
    document.getElementById('sync-detail-sub').textContent = jobId;
    document.getElementById('sync-detail-tbody').innerHTML = '<tr class="empty-row"><td colspan="6">로딩 중...</td></tr>';
    document.getElementById('sync-verify-report').innerHTML = '';
    try {
      const [job, log] = await Promise.all([
        A.getJSON('/sync/daily/' + encodeURIComponent(jobId)),
        A.getJSON('/sync/daily/' + encodeURIComponent(jobId) + '/log?limit=500'),
      ]);
      const keys = renderVerifyReport((job.result_summary || {}).verification);
      renderDetailLog(log.entries || [], keys);
      const total = log.total != null ? log.total : (log.entries || []).length;
      document.getElementById('sync-detail-sub').textContent =
        `${jobId} · 항목 ${total}건` + ((log.entries || []).length < total ? ` (${log.entries.length}건 표시)` : '');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      document.getElementById('sync-detail-tbody').innerHTML =
        `<tr class="empty-row"><td colspan="6">상세 조회 실패: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  async function runVerify() {
    if (!detailJobId) return;
    const btn = document.getElementById('btn-sync-verify');
    btn.disabled = true;
    btn.textContent = '검증 중...';
    try {
      const v = await A.sendJSON('POST', '/sync/daily/' + encodeURIComponent(detailJobId) + '/verify', {});
      const keys = renderVerifyReport(v);
      const log = await A.getJSON('/sync/daily/' + encodeURIComponent(detailJobId) + '/log?limit=500');
      renderDetailLog(log.entries || [], keys);
      loadHistory();
    } catch (e) {
      document.getElementById('sync-verify-report').innerHTML =
        `<span style="color:#b91c1c;">검증 실패: ${A.escHtml(e.message)}</span>`;
    } finally {
      btn.disabled = false;
      btn.textContent = '검증 실행';
    }
  }

  /* ── 탭 로드 & 이벤트 바인딩 ─────────────────────────────── */
  async function load() {
    const yesterday = A.toYMD(new Date(Date.now() - 24 * 3600 * 1000));
    const dateFrom = document.getElementById('sync-date');
    const dateTo = document.getElementById('sync-date-to');
    if (!dateFrom.value) dateFrom.value = yesterday;
    if (!dateTo.value) dateTo.value = yesterday;
    await Promise.all([
      loadTasks(false),
      loadFamilyStatus(),
      loadHistory(),
    ]);
    const urlRun = A.getUrlParam('run');
    const urlJob = A.getUrlParam('job');
    if (urlRun) await openTaskLog(urlRun);
    else if (urlJob) await openDetail(urlJob);
  }

  document.getElementById('tq-kind').addEventListener('change', (e) => {
    const k = e.target.value;
    document.getElementById('tq-matter-types-row').style.display = k === 'matter' ? '' : 'none';
    if (k === 'library') {
      document.getElementById('tq-target-worker').value = 'aw03';
      document.getElementById('tq-shards').value = '1';
    } else {
      document.getElementById('tq-target-worker').value = '';
      document.getElementById('tq-shards').value = '';
    }
  });
  document.getElementById('btn-tq-toggle-pause').addEventListener('click', togglePause);
  document.getElementById('btn-tq-refresh').addEventListener('click', () => loadTasks(false));
  document.getElementById('btn-tq-enqueue').addEventListener('click', enqueueTask);
  document.getElementById('tq-runs-tbody').addEventListener('click', async (ev) => {
    const delBtn = ev.target.closest('.tq-del-btn');
    if (delBtn) {
      ev.stopPropagation();
      const id = delBtn.dataset.id;
      if (!confirm(`대기 작업 #${id} 을(를) 취소할까요?`)) return;
      try {
        await A.sendJSON('DELETE', '/tasks/' + encodeURIComponent(id));
        await loadTasks(false);
      } catch (e) { alert('취소 실패: ' + e.message); }
      return;
    }
    const abortBtn = ev.target.closest('.tq-abort-btn');
    if (abortBtn) {
      ev.stopPropagation();
      const id = abortBtn.dataset.id;
      if (!confirm(`실행 중 작업 #${id} 에 중단을 요청할까요? 워커가 15초 내 프로세스 그룹을 종료합니다.`)) return;
      try {
        await A.sendJSON('POST', '/tasks/' + encodeURIComponent(id) + '/abort', { reason: 'aborted from admin-ui' });
        await loadTasks(false);
      } catch (e) { alert('중단 실패: ' + e.message); }
      return;
    }
    const row = ev.target.closest('tr.tq-run-row');
    if (row && row.dataset.id) openTaskLog(row.dataset.id);
  });
  document.getElementById('tq-log-refresh').addEventListener('click', () => {
    if (currentLogRunId) openTaskLog(currentLogRunId);
  });
  document.getElementById('tq-log-close').addEventListener('click', () => {
    document.getElementById('tq-log-panel').style.display = 'none';
    currentLogRunId = null;
    if (A.state.currentTab === 'sync') A.setUrlState({ run: null });
  });

  document.getElementById('btn-sync-preview').addEventListener('click', preview);
  document.getElementById('sync-preview-close').addEventListener('click', () => {
    document.getElementById('sync-preview-panel').style.display = 'none';
  });
  document.getElementById('sync-history-refresh').addEventListener('click', loadHistory);
  document.getElementById('sync-history-tbody').addEventListener('click', async (ev) => {
    const abortBtn = ev.target.closest('.sync-abort-btn');
    if (abortBtn) {
      ev.stopPropagation();
      const jobId = abortBtn.dataset.job;
      if (!confirm(`동기화 작업 ${jobId} 을(를) 중단(failed) 처리할까요?`)) return;
      try {
        await A.sendJSON('POST', '/sync/daily/' + encodeURIComponent(jobId) + '/abort', { reason: 'aborted from admin-ui' });
        if (currentJobId === jobId) stopPolling();
        await loadHistory();
      } catch (e) { alert('중단 실패: ' + e.message); }
      return;
    }
    const row = ev.target.closest('tr.sync-row');
    if (row && row.dataset.job) openDetail(row.dataset.job);
  });
  document.getElementById('btn-sync-verify').addEventListener('click', runVerify);
  document.getElementById('sync-detail-close').addEventListener('click', () => {
    document.getElementById('sync-detail-panel').style.display = 'none';
    detailJobId = null;
    if (A.state.currentTab === 'sync') A.setUrlState({ job: null });
  });

  A.registerTab('sync', { load });
})();
