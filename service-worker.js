const LICENSE_API_URL =
  "https://ddcgobievxetikedcaqx.supabase.co/functions/v1/license-check";

const VERSION_API_URL =
  "https://ddcgobievxetikedcaqx.supabase.co/functions/v1/version-check";

const PUBLISHABLE_KEY =
  "sb_publishable_epJrMobGRr3fEFpEwFvSkw_ObgTMzYm";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;
const UPDATE_CHANNEL = "stable";

const OFFLINE_GRACE_MS = 12 * 60 * 60 * 1000;
const LICENSE_CHECK_INTERVAL_MINUTES = 30;
const VERSION_CHECK_INTERVAL_MINUTES = 180;

const STORAGE_KEYS = {
  licenseKey: "magicspaceLicenseKey",
  installId: "magicspaceInstallId",
  cachedResult: "magicspaceCachedLicenseResult",
  lastSuccessfulCheck: "magicspaceLastSuccessfulCheck",
  updateResult: "magicspaceUpdateResult",
  lastUpdateCheck: "magicspaceLastUpdateCheck"
};

async function getStored(keys) {
  return chrome.storage.local.get(keys);
}

async function ensureInstallId() {
  const stored = await getStored([STORAGE_KEYS.installId]);

  if (stored[STORAGE_KEYS.installId]) {
    return stored[STORAGE_KEYS.installId];
  }

  const installId = crypto.randomUUID();

  await chrome.storage.local.set({
    [STORAGE_KEYS.installId]: installId
  });

  return installId;
}

async function getDeviceName() {
  try {
    const platform = await chrome.runtime.getPlatformInfo();
    return `${platform.os || "unknown"} / ${platform.arch || "unknown"}`;
  } catch {
    return "Неизвестное устройство";
  }
}

function normalizeLicenseKey(value) {
  return String(value || "").trim().toUpperCase();
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function callLicenseApi(licenseKey) {
  const installId = await ensureInstallId();
  const deviceName = await getDeviceName();

  const response = await fetch(LICENSE_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": PUBLISHABLE_KEY
    },
    body: JSON.stringify({
      licenseKey,
      installId,
      deviceName,
      extensionVersion: EXTENSION_VERSION
    })
  });

  const body = await readJsonResponse(response) || {
    allowed: false,
    reason: "invalid_server_response",
    message: "Сервер вернул непонятный ответ."
  };

  if (!response.ok && !body.reason) {
    body.allowed = false;
    body.reason = `http_${response.status}`;
  }

  return body;
}

async function callVersionApi() {
  const response = await fetch(VERSION_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": PUBLISHABLE_KEY
    },
    body: JSON.stringify({
      currentVersion: EXTENSION_VERSION,
      channel: UPDATE_CHANNEL
    })
  });

  const body = await readJsonResponse(response);

  if (!response.ok || !body?.ok) {
    throw new Error(
      body?.detail ||
      body?.error ||
      `version_http_${response.status}`
    );
  }

  const result = {
    ...body,
    checkedAt: Date.now()
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.updateResult]: result,
    [STORAGE_KEYS.lastUpdateCheck]: Date.now()
  });

  return result;
}

async function checkVersion({ forceOnline = false } = {}) {
  try {
    return await callVersionApi();
  } catch (error) {
    console.error("[MagicSpace] Ошибка проверки версии:", error);

    const stored = await getStored([STORAGE_KEYS.updateResult]);

    if (!forceOnline && stored[STORAGE_KEYS.updateResult]) {
      return {
        ...stored[STORAGE_KEYS.updateResult],
        offline: true
      };
    }

    return {
      ok: false,
      updateAvailable: false,
      updateRequired: false,
      reason: "version_network_error",
      message: "Не удалось проверить обновление."
    };
  }
}

async function checkLicense({ forceOnline = false } = {}) {
  const stored = await getStored([
    STORAGE_KEYS.licenseKey,
    STORAGE_KEYS.cachedResult,
    STORAGE_KEYS.lastSuccessfulCheck
  ]);

  const licenseKey = normalizeLicenseKey(
    stored[STORAGE_KEYS.licenseKey]
  );

  if (!licenseKey) {
    return {
      allowed: false,
      reason: "license_required",
      message: "Введите лицензионный ключ."
    };
  }

  try {
    const result = await callLicenseApi(licenseKey);

    await chrome.storage.local.set({
      [STORAGE_KEYS.cachedResult]: result
    });

    if (result.allowed) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.lastSuccessfulCheck]: Date.now()
      });
    }

    return result;
  } catch (error) {
    console.error("[MagicSpace] Сервер лицензий недоступен:", error);

    if (forceOnline) {
      return {
        allowed: false,
        reason: "network_error",
        message: "Не удалось связаться с сервером лицензий."
      };
    }

    const cached = stored[STORAGE_KEYS.cachedResult];
    const lastSuccessfulCheck =
      Number(stored[STORAGE_KEYS.lastSuccessfulCheck]) || 0;

    if (
      cached?.allowed &&
      Date.now() - lastSuccessfulCheck <= OFFLINE_GRACE_MS
    ) {
      return {
        ...cached,
        offline: true,
        reason: "offline_grace"
      };
    }

    return {
      allowed: false,
      reason: "network_error",
      message: "Лицензию давно не удавалось проверить."
    };
  }
}

async function checkAccess() {
  const [license, update] = await Promise.all([
    checkLicense(),
    checkVersion()
  ]);

  if (!license?.allowed) {
    return {
      ...license,
      update
    };
  }

  if (update?.updateRequired) {
    return {
      allowed: false,
      reason: "update_required",
      message: "Эта версия расширения больше не поддерживается.",
      license,
      update
    };
  }

  return {
    ...license,
    update
  };
}

async function activateLicense(rawKey) {
  const licenseKey = normalizeLicenseKey(rawKey);

  if (!licenseKey) {
    return {
      allowed: false,
      reason: "empty_license",
      message: "Введите лицензионный ключ."
    };
  }

  const result = await callLicenseApi(licenseKey);

  if (result.allowed) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.licenseKey]: licenseKey,
      [STORAGE_KEYS.cachedResult]: result,
      [STORAGE_KEYS.lastSuccessfulCheck]: Date.now()
    });
  }

  const update = await checkVersion();

  if (result.allowed && update?.updateRequired) {
    return {
      allowed: false,
      reason: "update_required",
      message: "Перед началом работы установите новую версию.",
      license: result,
      update
    };
  }

  return {
    ...result,
    update
  };
}

async function removeLicense() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.licenseKey,
    STORAGE_KEYS.cachedResult,
    STORAGE_KEYS.lastSuccessfulCheck
  ]);

  return { ok: true };
}

function createAlarms() {
  chrome.alarms.create("magicspace-license-check", {
    periodInMinutes: LICENSE_CHECK_INTERVAL_MINUTES
  });

  chrome.alarms.create("magicspace-version-check", {
    periodInMinutes: VERSION_CHECK_INTERVAL_MINUTES
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureInstallId();
  createAlarms();
  await checkVersion();
});

chrome.runtime.onStartup.addListener(async () => {
  createAlarms();
  await checkVersion();
});

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === "magicspace-license-check") {
    await checkLicense();
  }

  if (alarm.name === "magicspace-version-check") {
    await checkVersion();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "MAGICSPACE_ACTIVATE_LICENSE") {
    activateLicense(message.licenseKey)
      .then(sendResponse)
      .catch(error => {
        console.error(error);
        sendResponse({
          allowed: false,
          reason: "activation_error",
          message: "Ошибка активации лицензии."
        });
      });

    return true;
  }

  if (message?.type === "MAGICSPACE_CHECK_LICENSE") {
    checkAccess()
      .then(sendResponse)
      .catch(error => {
        console.error(error);
        sendResponse({
          allowed: false,
          reason: "check_error",
          message: "Ошибка проверки доступа."
        });
      });

    return true;
  }

  if (message?.type === "MAGICSPACE_CHECK_VERSION") {
    checkVersion({ forceOnline: Boolean(message.forceOnline) })
      .then(sendResponse)
      .catch(error => {
        console.error(error);
        sendResponse({
          ok: false,
          updateAvailable: false,
          updateRequired: false,
          reason: "version_check_error"
        });
      });

    return true;
  }

  if (message?.type === "MAGICSPACE_REMOVE_LICENSE") {
    removeLicense().then(sendResponse);
    return true;
  }

  if (message?.type === "MAGICSPACE_GET_LOCAL_STATE") {
    getStored([
      STORAGE_KEYS.licenseKey,
      STORAGE_KEYS.cachedResult,
      STORAGE_KEYS.installId,
      STORAGE_KEYS.lastSuccessfulCheck,
      STORAGE_KEYS.updateResult,
      STORAGE_KEYS.lastUpdateCheck
    ]).then(sendResponse);

    return true;
  }
});
