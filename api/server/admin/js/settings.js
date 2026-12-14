'use strict';

/** 설정 탭:
 * 1) 백엔드 채널 모델 (ai-api 런타임 오버라이드)
 * 2) 채팅 UI 모델 목록 (LibreChat 드롭다운)
 * 3) 시스템 점검 모드 (재시작 없이 즉시 반영)
 * 4) 비식별화(가명화) 정책 관리 (ai-api masking_policy CRUD)
 */
(function () {
  const A = window.BklAdmin;

  /* ── 1. 채팅 UI 모델 목록 ─────────────────────────────────── */
  function addModelRow(value) {
    const wrap = document.getElementById('settings-models');
    wrap.insertAdjacentHTML('beforeend', `<div class="model-row">
      <input type="text" placeholder="모델명 (예: azure-gpt-4.1)" value="${A.escHtml(value || '')}" />
      <button class="btn-refresh btn-danger m-remove">×</button>
    </div>`);
    const row = wrap.lastElementChild;
    row.querySelector('.m-remove').addEventListener('click', () => { row.remove(); syncDefaultSelect(); });
    row.querySelector('input').addEventListener('input', syncDefaultSelect);
  }

  function currentModels() {
    return [...document.querySelectorAll('#settings-models input')]
      .map((i) => i.value.trim())
      .filter(Boolean);
  }

  function syncDefaultSelect() {
    const sel = document.getElementById('settings-default-model');
    const prev = sel.value;
    const models = currentModels();
    sel.innerHTML = '<option value="">(첫 번째 모델)</option>' +
      models.map((m) => `<option value="${A.escHtml(m)}">${A.escHtml(m)}</option>`).join('');
    if (models.includes(prev)) sel.value = prev;
  }

  /* ── 2. 시스템 점검 모드 ──────────────────────────────────── */
  async function loadMaintenance() {
    const status = document.getElementById('maint-status');
    try {
      const j = await A.getJSON('/settings/maintenance');
      const eff = j.effective || {};
      document.getElementById('maint-enabled').checked = Boolean(eff.enabled);
      document.getElementById('maint-until').value = eff.until || '';
      document.getElementById('maint-message').value = eff.message || '';
      status.innerHTML = eff.enabled
        ? '<span class="badge badge-warn">점검 모드 ON</span> ' + (j.overridden ? '(어드민 설정 적용 중)' : '(환경변수 기본값)')
        : '<span class="badge badge-ok">정상 운영</span> ' + (j.overridden ? '(어드민 설정 적용 중)' : '(환경변수 기본값)');
    } catch (e) {
      status.innerHTML = '<span class="err-text">조회 실패: ' + A.escHtml(e.message) + '</span>';
    }
  }

  async function saveMaintenance() {
    const enabled = document.getElementById('maint-enabled').checked;
    const until = document.getElementById('maint-until').value.trim();
    const message = document.getElementById('maint-message').value.trim();
    if (enabled && !confirm('시스템 점검 모드를 활성화하면 일반 사용자의 신규 로그인이 차단됩니다. 계속할까요?')) return;
    try {
      await A.sendJSON('PUT', '/settings/maintenance', { enabled, until, message });
      await loadMaintenance();
      alert('점검 모드 설정이 저장되었습니다. 즉시 반영됩니다.');
    } catch (e) {
      alert('저장 실패: ' + e.message);
    }
  }

  async function resetMaintenance() {
    if (!confirm('어드민 점검 설정을 제거하고 환경변수 기본값으로 되돌릴까요?')) return;
    try {
      await A.sendJSON('DELETE', '/settings/maintenance');
      await loadMaintenance();
    } catch (e) {
      alert('초기화 실패: ' + e.message);
    }
  }

  /* ── 3. 비식별화(가명화) 정책 관리 ────────────────────────── */
  const LEVEL_LABEL = { 0: 'L0 (기본 Baseline만)', 1: 'L1 (+고유식별/연락처)', 2: 'L2 (+인명/사건/기관)', 3: 'L3 (최대 가명화)' };

  async function loadMasking() {
    const envEl = document.getElementById('masking-env-banner');
    const tbody = document.getElementById('masking-tbody');
    try {
      const j = await A.getJSON('/ops/masking');
      const env = j.env || {};
      envEl.innerHTML =
        `엔진: <b>${env.enabled ? '활성' : '비활성'}</b> · 기본 레벨: <b>L${env.default_level ?? 0}</b> · ` +
        `항상 마스킹(Baseline): <code>${A.escHtml((env.baseline || []).join(', ') || '없음')}</code>` +
        (j.table_available ? '' : ' · <span class="err-text">masking_policy 테이블 미생성(마이그레이션 021 필요)</span>');
      const rows = j.policies || [];
      if (!rows.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="6">등록된 스코프별 정책이 없습니다 (환경변수 기본값만 적용)</td></tr>';
        return;
      }
      tbody.innerHTML = rows.map((r) => `<tr>
        <td><code>${A.escHtml(r.scope)}</code></td>
        <td><code>${A.escHtml(r.scope_key)}</code></td>
        <td>${A.escHtml(LEVEL_LABEL[r.level] || 'L' + r.level)}</td>
        <td class="text-clip" title="${A.escHtml((r.custom_terms || []).join(', '))}">${A.escHtml((r.custom_terms || []).join(', ') || '—')}</td>
        <td class="text-clip">${A.escHtml(r.note || '—')}</td>
        <td style="white-space:nowrap">
          <button class="btn-link masking-edit" data-scope="${A.escHtml(r.scope)}" data-key="${A.escHtml(r.scope_key)}">편집</button>
          <button class="btn-link danger masking-del" data-scope="${A.escHtml(r.scope)}" data-key="${A.escHtml(r.scope_key)}">삭제</button>
        </td>
      </tr>`).join('');
      tbody.querySelectorAll('.masking-edit').forEach((btn) => {
        const row = rows.find((r) => r.scope === btn.dataset.scope && r.scope_key === btn.dataset.key);
        btn.addEventListener('click', () => {
          document.getElementById('masking-scope').value = row.scope;
          document.getElementById('masking-key').value = row.scope_key;
          document.getElementById('masking-level').value = String(row.level ?? 0);
          document.getElementById('masking-terms').value = (row.custom_terms || []).join(', ');
          document.getElementById('masking-note').value = row.note || '';
          document.getElementById('masking-key').focus();
        });
      });
      tbody.querySelectorAll('.masking-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm(`${btn.dataset.scope}/${btn.dataset.key} 가명화 정책을 삭제할까요?`)) return;
          try {
            await A.sendJSON('DELETE', '/ops/masking/' + encodeURIComponent(btn.dataset.scope) + '/' + encodeURIComponent(btn.dataset.key));
            await loadMasking();
          } catch (e) {
            alert('삭제 실패: ' + e.message);
          }
        });
      });
    } catch (e) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">조회 실패: ${A.escHtml(e.message)}</td></tr>`;
    }
  }

  async function saveMasking() {
    const scope = document.getElementById('masking-scope').value;
    const scope_key = document.getElementById('masking-key').value.trim();
    const level = Number(document.getElementById('masking-level').value);
    const termsRaw = document.getElementById('masking-terms').value;
    const custom_terms = termsRaw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    const note = document.getElementById('masking-note').value.trim() || null;
    const msg = document.getElementById('masking-msg');
    if (!scope_key) { msg.textContent = '대상 키를 입력하세요 (global 은 *).'; msg.classList.add('err'); return; }
    msg.classList.remove('err');
    msg.textContent = '저장 중...';
    try {
      await A.sendJSON('PUT', '/ops/masking', { scope, scope_key, level, custom_terms, note });
      msg.textContent = `저장됨: ${scope}/${scope_key} (L${level})`;
      await loadMasking();
    } catch (e) {
      msg.textContent = '저장 실패: ' + e.message;
      msg.classList.add('err');
    }
  }

  /* ── 탭 로드 ──────────────────────────────────────────────── */
  async function load() {
    A.backendModels?.renderEditable().catch(console.error);
    loadMaintenance().catch(console.error);
    loadMasking().catch(console.error);
    const status = document.getElementById('settings-status');
    try {
      const j = await A.getJSON('/settings/models');
      document.getElementById('settings-endpoint').value = j.data.endpoint || 'BKL DB AI';
      document.getElementById('settings-models').innerHTML = '';
      (j.data.models || []).forEach(addModelRow);
      if (!(j.data.models || []).length) addModelRow('');
      syncDefaultSelect();
      document.getElementById('settings-default-model').value = j.data.defaultModel || '';
      status.textContent = j.overridden
        ? '현재 어드민 설정이 librechat.yaml 값을 덮어쓰고 있습니다.'
        : '현재 librechat.yaml 기본값이 사용 중입니다. 저장하면 어드민 설정이 우선 적용됩니다.';
    } catch (e) {
      status.innerHTML = '<span class="err-text">' + A.escHtml(e.message) + '</span>';
    }
  }

  document.getElementById('btn-add-model').addEventListener('click', () => addModelRow(''));
  document.getElementById('btn-settings-save').addEventListener('click', async () => {
    const models = currentModels();
    if (!models.length) { alert('모델을 1개 이상 입력하세요.'); return; }
    try {
      await A.sendJSON('PUT', '/settings/models', {
        endpoint: document.getElementById('settings-endpoint').value.trim() || 'BKL DB AI',
        models,
        default_model: document.getElementById('settings-default-model').value || null,
      });
      load();
      alert('저장되었습니다. 사용자 화면에는 새 대화부터 반영됩니다.');
    } catch (e) {
      alert('저장 실패: ' + e.message);
    }
  });
  document.getElementById('btn-settings-reset').addEventListener('click', async () => {
    if (!confirm('어드민 모델 설정을 제거하고 librechat.yaml 값으로 되돌릴까요?')) return;
    try {
      await A.sendJSON('DELETE', '/settings/models');
      load();
    } catch (e) {
      alert('초기화 실패: ' + e.message);
    }
  });
  document.getElementById('btn-maint-save').addEventListener('click', saveMaintenance);
  document.getElementById('btn-maint-reset').addEventListener('click', resetMaintenance);
  document.getElementById('btn-masking-save').addEventListener('click', saveMasking);
  document.getElementById('masking-scope').addEventListener('change', (e) => {
    if (e.target.value === 'global' && !document.getElementById('masking-key').value.trim()) {
      document.getElementById('masking-key').value = '*';
    }
  });

  A.registerTab('settings', { load });
})();
