const { isEnabled } = require('@librechat/api');
const { getMaintenanceSettings } = require('~/server/services/bklAppSettings');

/**
 * BKL 시스템 점검 모드 설정.
 *
 * `localStrategy.js` 와 `/api/config` 가 동기 호출하므로 메모리 캐시를 두고,
 * 서버 기동 시 및 어드민 PUT/DELETE 시 `refreshMaintenanceCache()` 로 갱신한다.
 * 다중 인스턴스 간 동기화를 위해 60초마다 백그라운드 갱신(unref)한다.
 *
 * 우선순위: MongoDB `bkl_app_settings` (`key: 'maintenance'`) → 환경변수(`BKL_MAINTENANCE_*`).
 */
let cachedOverride = null; // null = 환경변수 사용
let refreshTimer = null;

function envFallback() {
  const until = process.env.BKL_MAINTENANCE_UNTIL || '';
  const defaultMsg = until
    ? `시스템 점검 중입니다. ${until} 이후 이용 가능합니다.`
    : '시스템 점검 중입니다. 잠시 후 다시 이용해 주세요.';
  return {
    enabled: isEnabled(process.env.BKL_MAINTENANCE_MODE),
    until,
    message: process.env.BKL_MAINTENANCE_MESSAGE || defaultMsg,
    source: 'env',
  };
}

function getBklMaintenanceConfig() {
  if (cachedOverride) {
    const until = cachedOverride.until || '';
    const defaultMsg = until
      ? `시스템 점검 중입니다. ${until} 이후 이용 가능합니다.`
      : '시스템 점검 중입니다. 잠시 후 다시 이용해 주세요.';
    return {
      enabled: Boolean(cachedOverride.enabled),
      until,
      message: cachedOverride.message || defaultMsg,
      source: 'admin',
      updatedAt: cachedOverride.updatedAt || null,
    };
  }
  return envFallback();
}

async function refreshMaintenanceCache() {
  const doc = await getMaintenanceSettings();
  cachedOverride = doc;
  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      getMaintenanceSettings()
        .then((d) => {
          cachedOverride = d;
        })
        .catch(() => {});
    }, 60_000);
    if (typeof refreshTimer.unref === 'function') {
      refreshTimer.unref();
    }
  }
  return getBklMaintenanceConfig();
}

module.exports = {
  getBklMaintenanceConfig,
  refreshMaintenanceCache,
};
