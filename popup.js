const activationView = document.getElementById("activation-view");
const activeView = document.getElementById("active-view");
const blockedView = document.getElementById("blocked-view");
const updateView = document.getElementById("update-view");

const licenseInput = document.getElementById("license-input");
const activateButton = document.getElementById("activate-button");
const activationMessage = document.getElementById("activation-message");

const employeeName = document.getElementById("employee-name");
const expiresAt = document.getElementById("expires-at");
const maxDevices = document.getElementById("max-devices");
const activeMessage = document.getElementById("active-message");
const blockedMessage = document.getElementById("blocked-message");

const updateTitle = document.getElementById("update-title");
const updateChangelog = document.getElementById("update-changelog");
const updateButton = document.getElementById("update-button");
const laterButton = document.getElementById("later-button");
const updateMessage = document.getElementById("update-message");

let lastLicenseResult = null;
let lastUpdateResult = null;

document.getElementById("version").textContent =
  `Версия ${chrome.runtime.getManifest().version}`;

function showOnly(view) {
  for (const item of [
    activationView,
    activeView,
    blockedView,
    updateView
  ]) {
    item.classList.toggle("hidden", item !== view);
  }
}

function formatDate(value) {
  if (!value) {
    return "Без ограничения";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString("ru-RU");
}

function messageText(result) {
  const known = {
    invalid_license: "Такой ключ не найден.",
    license_disabled: "Лицензия отключена владельцем.",
    license_expired: "Срок действия лицензии закончился.",
    device_blocked: "Это устройство заблокировано.",
    device_limit: "Ключ уже привязан к максимальному числу устройств.",
    network_error: "Не удалось связаться с сервером лицензий.",
    empty_license: "Введите лицензионный ключ.",
    license_required: "Введите лицензионный ключ.",
    update_required: "Требуется установить новую версию расширения."
  };

  return result?.message ||
    known[result?.reason] ||
    "Лицензия не прошла проверку.";
}

function renderUpdate(update, license) {
  lastUpdateResult = update;
  lastLicenseResult = license || lastLicenseResult;

  updateTitle.textContent =
    `Версия ${update.latestVersion || "—"}`;

  updateChangelog.textContent =
    update.changelog ||
    "Доступна новая версия MagicSpace Counter.";

  updateButton.disabled = !update.downloadUrl;
  updateMessage.textContent = update.downloadUrl
    ? ""
    : "Владелец ещё не добавил ссылку на скачивание.";

  laterButton.classList.toggle(
    "hidden",
    Boolean(update.updateRequired)
  );

  showOnly(updateView);
}

function renderResult(result) {
  const license = result?.license || result;
  const update = result?.update;

  if (result?.reason === "update_required" && update) {
    renderUpdate(update, license);
    return;
  }

  if (result?.allowed) {
    lastLicenseResult = result;

    if (update?.updateAvailable) {
      renderUpdate(update, result);
      return;
    }

    showOnly(activeView);

    employeeName.textContent = result.employeeName || "—";
    expiresAt.textContent = formatDate(result.expiresAt);
    maxDevices.textContent = String(result.maxDevices || 1);

    activeMessage.textContent = result.offline
      ? "Работа разрешена по последней успешной проверке."
      : "Сервер подтвердил лицензию.";

    activeMessage.className =
      `message ${result.offline ? "" : "success"}`;

    return;
  }

  if (result?.reason === "license_required") {
    showOnly(activationView);
    return;
  }

  showOnly(blockedView);
  blockedMessage.textContent = messageText(result);
}

async function checkCurrentLicense() {
  const result = await chrome.runtime.sendMessage({
    type: "MAGICSPACE_CHECK_LICENSE"
  });

  renderResult(result);
}

activateButton.addEventListener("click", async () => {
  activateButton.disabled = true;
  activationMessage.textContent = "Проверяю ключ…";
  activationMessage.className = "message";

  try {
    const result = await chrome.runtime.sendMessage({
      type: "MAGICSPACE_ACTIVATE_LICENSE",
      licenseKey: licenseInput.value
    });

    if (result?.allowed) {
      activationMessage.textContent =
        "Лицензия активирована. Обновите страницу Chat Space.";
      activationMessage.className = "message success";
      setTimeout(() => renderResult(result), 700);
    } else if (result?.reason === "update_required") {
      renderResult(result);
    } else {
      activationMessage.textContent = messageText(result);
      activationMessage.className = "message error";
    }
  } catch {
    activationMessage.textContent =
      "Не удалось выполнить активацию.";
    activationMessage.className = "message error";
  } finally {
    activateButton.disabled = false;
  }
});

licenseInput.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    activateButton.click();
  }
});

document
  .getElementById("open-chatspace")
  .addEventListener("click", () => {
    chrome.tabs.create({
      url: "https://app.chat-space.ai/#/correspondence/history"
    });
  });

document
  .getElementById("recheck-button")
  .addEventListener("click", async () => {
    activeMessage.textContent = "Проверяю…";
    activeMessage.className = "message";

    const result = await chrome.runtime.sendMessage({
      type: "MAGICSPACE_CHECK_LICENSE"
    });

    renderResult(result);
  });

document
  .getElementById("remove-button")
  .addEventListener("click", async () => {
    await chrome.runtime.sendMessage({
      type: "MAGICSPACE_REMOVE_LICENSE"
    });

    licenseInput.value = "";
    activationMessage.textContent = "";
    showOnly(activationView);
  });

document
  .getElementById("change-key-button")
  .addEventListener("click", async () => {
    await chrome.runtime.sendMessage({
      type: "MAGICSPACE_REMOVE_LICENSE"
    });

    licenseInput.value = "";
    activationMessage.textContent = "";
    showOnly(activationView);
  });

updateButton.addEventListener("click", () => {
  if (!lastUpdateResult?.downloadUrl) {
    return;
  }

  chrome.tabs.create({
    url: lastUpdateResult.downloadUrl
  });
});

laterButton.addEventListener("click", () => {
  if (lastLicenseResult?.allowed) {
    showOnly(activeView);
    employeeName.textContent =
      lastLicenseResult.employeeName || "—";
    expiresAt.textContent =
      formatDate(lastLicenseResult.expiresAt);
    maxDevices.textContent =
      String(lastLicenseResult.maxDevices || 1);
    activeMessage.textContent =
      "Обновление можно установить позже.";
    activeMessage.className = "message";
  }
});

checkCurrentLicense().catch(() => {
  showOnly(activationView);
});
