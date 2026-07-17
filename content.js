(async () => {
  try {
    const access = await chrome.runtime.sendMessage({
      type: "MAGICSPACE_CHECK_LICENSE"
    });

    if (!access?.allowed) {
      console.warn(
        "[MagicSpace] Счётчик не запущен:",
        access?.reason || "license_required"
      );
      return;
    }

(function () {
    'use strict';

    /*
    ============================================================
    НАСТРОЙКИ
    ============================================================
    */

    const AUTO_CHECK_MS = 20_000;
    const HISTORY_LOAD_MS = 2_000;
    const HISTORY_OPEN_TIMEOUT_MS = 3_000;
    const SITE_DETECTION_TIMEOUT_MS = 20_000;

    const MANUAL_HOVER_PAUSE_MS = 3_000;
    const MANUAL_CLICK_PAUSE_MS = 8_000;

    const STORAGE_KEY = 'chatSpaceShiftStats_v11';
    const SEEN_KEY = 'chatSpaceShiftSeen_v11';

    const DEFAULT_STATS = {
        video: 0,
        post: 0,
        audio: 0,
        photo: 0,
        startedAt: Date.now()
    };

    const EVENT_TYPES = {
        post: [
            'chat post read',
            'chat post opened',
            'chat post view',
            'chat post viewed'
        ],

        audio: [
            'chat audio',
            'chat audio read',
            'chat audio opened',
            'chat audio played',
            'chat voice',
            'chat voice played'
        ],

        video: [
            'chat video',
            'chat video read',
            'chat video opened',
            'chat video played',
            'chat video viewed'
        ],

        photo: [
            'chat photo',
            'chat image',
            'chat picture'
        ]
    };

    const DAILY_GOALS = {
        video: 8,
        post: 14,
        audio: 16,
        photo: 14
    };

    const PANEL_COLLAPSED_KEY =
        'chatSpaceShiftPanelCollapsed_v11';


    const HOURLY_EVENTS_KEY =
        'chatSpaceShiftHourlyEvents_v11';

    const GOAL_NOTIFIED_KEY =
        'chatSpaceShiftGoalNotified_v11';

    const SIGNATURE_COUNTS_KEY =
        'chatSpaceShiftSignatureCounts_v13';

    let stats = loadJSON(STORAGE_KEY, DEFAULT_STATS);
    let seenRows = new Set(loadJSON(SEEN_KEY, []));

    let hourlyEvents = loadJSON(HOURLY_EVENTS_KEY, []);
    let goalNotified = loadJSON(GOAL_NOTIFIED_KEY, {
        video: false,
        post: false,
        audio: false,
        photo: false
    });

    let signatureCounts = loadJSON(
        SIGNATURE_COUNTS_KEY,
        {}
    );

    let ready = false;
    let checkingHistory = false;
    let autoCheckTimer = null;
    let panelRestoreTimer = null;

    let scriptClickInProgress = false;
    let manualPauseUntil = 0;
    let userTookHistoryControl = false;

    /*
    ============================================================
    ХРАНЕНИЕ
    ============================================================
    */

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function loadJSON(key, fallback) {
        try {
            const saved = localStorage.getItem(key);

            return saved
                ? JSON.parse(saved)
                : clone(fallback);
        } catch (error) {
            console.error(
                '[Авто-Смена] Ошибка чтения:',
                error
            );

            return clone(fallback);
        }
    }

    function saveData() {
        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify(stats)
            );

            localStorage.setItem(
                SEEN_KEY,
                JSON.stringify(
                    Array.from(seenRows).slice(-20_000)
                )
            );


            localStorage.setItem(
                HOURLY_EVENTS_KEY,
                JSON.stringify(
                    hourlyEvents.slice(-5_000)
                )
            );

            localStorage.setItem(
                GOAL_NOTIFIED_KEY,
                JSON.stringify(goalNotified)
            );

            localStorage.setItem(
                SIGNATURE_COUNTS_KEY,
                JSON.stringify(signatureCounts)
            );
        } catch (error) {
            console.error(
                '[Авто-Смена] Ошибка сохранения:',
                error
            );
        }
    }

    /*
    ============================================================
    ОБЩИЕ ФУНКЦИИ
    ============================================================
    */

    function wait(milliseconds) {
        return new Promise(resolve => {
            setTimeout(resolve, milliseconds);
        });
    }

    function normalize(value) {
        return String(value || '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    function hashString(text) {
        let hash = 2166136261;

        for (let index = 0; index < text.length; index++) {
            hash ^= text.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }

        return (hash >>> 0).toString(36);
    }

    /*
    ============================================================
    ПРОВЕРКА, ЧТО ЭТО ИМЕННО CHAT SPACE

    Панель создаётся только в том случае, если на странице есть:

    #balance-block
    div.balance-log
    img alt="Balance logs"

    Поэтому в ChatGPT и на других сайтах окно не появится.
    ============================================================
    */

    function findBalanceImage() {
        return (
            document.querySelector(
                '#balance-block .balance-log img[alt="Balance logs"]'
            ) ||
            document.querySelector(
                '#balance-block img[alt="Balance logs"]'
            ) ||
            document.querySelector(
                'div.balance-log > img[alt="Balance logs"]'
            ) ||
            document.querySelector(
                'img[alt*="Balance log" i]'
            ) ||
            document.querySelector(
                '#balance-block img[src*="backdoor" i]'
            )
        );
    }

    function isChatSpacePage() {
        return Boolean(
            document.querySelector('#balance-block') &&
            findBalanceImage()
        );
    }

    async function waitForChatSpacePage() {
        const startedAt = Date.now();

        while (
            Date.now() - startedAt <
            SITE_DETECTION_TIMEOUT_MS
        ) {
            if (isChatSpacePage()) {
                return true;
            }

            await wait(500);
        }

        return false;
    }

    /*
    ============================================================
    ТИП СОБЫТИЯ
    ============================================================
    */

    function getEventType(sourceText) {
        const text = normalize(sourceText);

        for (const [type, variants] of Object.entries(EVENT_TYPES)) {
            if (variants.includes(text)) {
                return type;
            }
        }

        if (!text.startsWith('chat ')) {
            return null;
        }

        if (text.includes('video')) {
            return 'video';
        }

        if (
            text.includes('audio') ||
            text.includes('voice')
        ) {
            return 'audio';
        }

        if (text.includes('post')) {
            return 'post';
        }

        if (
            text.includes('photo') ||
            text.includes('image') ||
            text.includes('picture')
        ) {
            return 'photo';
        }

        return null;
    }

    /*
    ============================================================
    ВРЕМЯ ЗАПИСИ
    ============================================================
    */

    function getEventTimestamp(timeText) {
        const match = String(timeText || '').match(
            /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/
        );

        if (!match) {
            return null;
        }

        const hours = Number(match[1]);
        const minutes = Number(match[2]);
        const seconds = Number(match[3] || 0);

        const now = new Date();
        const eventDate = new Date(now);

        eventDate.setHours(
            hours,
            minutes,
            seconds,
            0
        );

        /*
        Например сейчас 02:20, а строка показывает 23:50.
        Значит строка относится к предыдущему дню.
        */

        if (
            eventDate.getTime() >
            now.getTime() + 5 * 60 * 1000
        ) {
            eventDate.setDate(
                eventDate.getDate() - 1
            );
        }

        return eventDate.getTime();
    }

    function getShiftMinuteStart() {
        const date = new Date(stats.startedAt);

        date.setSeconds(0, 0);

        return date.getTime();
    }

    /*
    ============================================================
    НАСТОЯЩАЯ КНОПКА BALANCE LOGS
    ============================================================
    */


    function isBalanceButtonTarget(target) {
        if (!(target instanceof Element)) {
            return false;
        }

        const button = findBalanceButton();

        return Boolean(
            button &&
            (
                target === button ||
                button.contains(target)
            )
        );
    }

    function pauseAutomaticHistory(milliseconds) {
        manualPauseUntil = Math.max(
            manualPauseUntil,
            Date.now() + milliseconds
        );
    }

    function isManualHistoryPauseActive() {
        return Date.now() < manualPauseUntil;
    }

    function installManualHistoryProtection() {
        document.addEventListener(
            'pointerover',
            event => {
                if (
                    !scriptClickInProgress &&
                    isBalanceButtonTarget(event.target)
                ) {
                    pauseAutomaticHistory(
                        MANUAL_HOVER_PAUSE_MS
                    );
                }
            },
            true
        );

        document.addEventListener(
            'pointerdown',
            event => {
                if (
                    scriptClickInProgress ||
                    !isBalanceButtonTarget(event.target)
                ) {
                    return;
                }

                userTookHistoryControl = true;

                pauseAutomaticHistory(
                    MANUAL_CLICK_PAUSE_MS
                );

                showNativeHistory();

                setStatus(
                    'Ручное управление журналом'
                );

                console.log(
                    '[Авто-Смена] Пользователь нажал кнопку журнала'
                );
            },
            true
        );

        document.addEventListener(
            'click',
            event => {
                if (
                    scriptClickInProgress ||
                    !isBalanceButtonTarget(event.target)
                ) {
                    return;
                }

                pauseAutomaticHistory(
                    MANUAL_CLICK_PAUSE_MS
                );

                setTimeout(() => {
                    if (!isHistoryOpen()) {
                        userTookHistoryControl = false;
                    }
                }, 350);
            },
            true
        );
    }

    function findBalanceButton() {
        const image = findBalanceImage();

        if (!image) {
            return null;
        }

        return (
            image.closest('#balance-block .balance-log') ||
            image.closest('div.balance-log') ||
            image.parentElement ||
            image
        );
    }

    function clickBalanceButton() {
        const button = findBalanceButton();

        if (!button) {
            console.warn(
                '[Авто-Смена] Кнопка Balance logs не найдена'
            );

            return false;
        }

        try {
            scriptClickInProgress = true;

            button.dispatchEvent(
                new MouseEvent('click', {
                    bubbles: true,
                    cancelable: true,
                    composed: true,
                    view: window,
                    button: 0
                })
            );

            console.log(
                '[Авто-Смена] Клик по Balance logs'
            );

            return true;
        } catch (error) {
            console.error(
                '[Авто-Смена] Ошибка клика:',
                error
            );

            return false;
        } finally {
            setTimeout(() => {
                scriptClickInProgress = false;
            }, 0);
        }
    }

    /*
    ============================================================
    ПОИСК ЖУРНАЛА

    Здесь не проверяем визуальную видимость, потому что журнал
    на время проверки специально уводится за пределы экрана.
    ============================================================
    */

    function getBalanceContainer() {
        const directContainer =
            document.querySelector('#balance-log-list') ||
            document.querySelector('sc-balance-log');

        if (directContainer) {
            return directContainer;
        }

        const sourceElement = document.querySelector(
            '.balance-log .source-type'
        );

        if (!sourceElement) {
            return null;
        }

        const row = sourceElement.closest('.balance-log');

        return (
            row?.closest('#balance-log-list') ||
            row?.closest('sc-balance-log') ||
            row?.parentElement ||
            null
        );
    }

    function isHistoryOpen() {
        return Boolean(getBalanceContainer());
    }

    async function waitForHistoryToOpen() {
        const startedAt = Date.now();

        while (
            Date.now() - startedAt <
            HISTORY_OPEN_TIMEOUT_MS
        ) {
            if (isHistoryOpen()) {
                return true;
            }

            await wait(100);
        }

        return false;
    }

    async function waitForHistoryToClose() {
        const startedAt = Date.now();

        while (
            Date.now() - startedAt < 2_000
        ) {
            if (!isHistoryOpen()) {
                return true;
            }

            await wait(100);
        }

        return false;
    }

    /*
    ============================================================
    СКРЫТИЕ ШТАТНОГО ЖУРНАЛА

    Он реально открывается, но перемещается далеко за экран.
    Данные продолжают загружаться, а пользователь его не видит.
    ============================================================
    */

    function hideNativeHistory() {
        document.documentElement.classList.add(
            'csc-hide-native-history'
        );
    }

    function showNativeHistory() {
        document.documentElement.classList.remove(
            'csc-hide-native-history'
        );
    }

    /*
    ============================================================
    СТРОКИ ЖУРНАЛА
    ============================================================
    */

    function getBalanceRows() {
        const container = getBalanceContainer();

        if (!container) {
            return [];
        }

        const rows = Array.from(
            container.querySelectorAll('.balance-log')
        ).filter(row => {
            return row.querySelector('.source-type');
        });

        /*
        Не берём общий внешний блок, если внутри него имеются
        отдельные настоящие строки.
        */

        return rows.filter(row => {
            const nestedRows = Array.from(
                row.querySelectorAll('.balance-log')
            ).filter(child => {
                return (
                    child !== row &&
                    child.querySelector('.source-type')
                );
            });

            return nestedRows.length === 0;
        });
    }

    function readRow(row) {
        if (!(row instanceof HTMLElement)) {
            return null;
        }

        const sourceElement =
            row.querySelector('.source-type');

        if (!sourceElement) {
            return null;
        }

        const sourceType = normalize(
            sourceElement.textContent
        );

        const eventType = getEventType(sourceType);

        if (!eventType) {
            return null;
        }

        const children = Array.from(row.children);

        const profileElement =
            row.querySelector('.profile');

        const profile = normalize(
            profileElement?.innerText ||
            profileElement?.textContent ||
            ''
        );

        const amountElement = children.find(element => {
            if (element === sourceElement) {
                return false;
            }

            if (element.classList.contains('profile')) {
                return false;
            }

            return /^\d+(?:[.,]\d+)?$/.test(
                normalize(element.textContent)
            );
        });

        const timeElement = children.find(element => {
            return /^\d{1,2}:\d{2}(?::\d{2})?$/.test(
                normalize(element.textContent)
            );
        });

        const amount = normalize(
            amountElement?.textContent || ''
        );

        const time = normalize(
            timeElement?.textContent || ''
        );

        const avatar =
            row.querySelector('.profile img')?.src ||
            row.querySelector('img')?.src ||
            '';

        const nativeId =
            row.getAttribute('data-id') ||
            row.getAttribute('data-log-id') ||
            row.getAttribute('data-transaction-id') ||
            row.getAttribute('data-message-id') ||
            '';

        const signatureSource = nativeId
            ? `native:${nativeId}`
            : [
                profile,
                sourceType,
                amount,
                time,
                avatar,
                normalize(row.innerText)
            ].join('|');

        return {
            eventType,
            sourceType,
            profile,
            amount,
            time,
            eventTimestamp: getEventTimestamp(time),
            baseKey: hashString(signatureSource)
        };
    }

    /*
    ============================================================
    ФОРМИРОВАНИЕ СПИСКА
    ============================================================
    */

    function buildCurrentRows() {
        const occurrenceMap = new Map();
        const result = [];

        for (const row of getBalanceRows()) {
            const data = readRow(row);

            if (!data) {
                continue;
            }

            const occurrence =
                (occurrenceMap.get(data.baseKey) || 0) + 1;

            occurrenceMap.set(
                data.baseKey,
                occurrence
            );

            result.push({
                ...data,
                uniqueKey:
                    `${data.baseKey}#${occurrence}`
            });
        }

        return result;
    }

    /*
    ============================================================
    СТАРАЯ ИСТОРИЯ
    ============================================================
    */

    function groupRowsBySignature(rows) {
        const groups = new Map();

        for (const row of rows) {
            const existing = groups.get(row.baseKey);

            if (existing) {
                existing.count++;
                existing.rows.push(row);
            } else {
                groups.set(row.baseKey, {
                    count: 1,
                    rows: [row],
                    sample: row
                });
            }
        }

        return groups;
    }

    function markCurrentRowsAsOld() {
        const rows = buildCurrentRows();
        const groups = groupRowsBySignature(rows);

        for (const [baseKey, group] of groups) {
            signatureCounts[baseKey] = Math.max(
                Number(signatureCounts[baseKey]) || 0,
                group.count
            );

            for (const row of group.rows) {
                seenRows.add(row.uniqueKey);
            }
        }

        saveData();

        console.log(
            `[Авто-Смена] Старых строк: ${rows.length}`
        );
    }

    /*
    ============================================================
    ПОДСЧЁТ
    ============================================================
    */

    function scanRows() {
        if (!ready) {
            return;
        }

        const previousStats = { ...stats };
        const rows = buildCurrentRows();
        const groups = groupRowsBySignature(rows);
        const addedEvents = [];

        for (const [baseKey, group] of groups) {
            const sample = group.sample;
            const previousCount =
                Number(signatureCounts[baseKey]) || 0;

            /*
            Если в журнале одновременно появились две полностью
            одинаковые записи, например два chat audio от одного
            человека в 06:55, прибавляется разница количества.

            Было 0, стало 2 — счётчик получает +2.
            Было 1, стало 2 — счётчик получает +1.
            */
            const newCount = Math.max(
                0,
                group.count - previousCount
            );

            signatureCounts[baseKey] = Math.max(
                previousCount,
                group.count
            );

            for (const row of group.rows) {
                seenRows.add(row.uniqueKey);
            }

            if (newCount === 0) {
                continue;
            }

            if (
                sample.eventTimestamp === null ||
                sample.eventTimestamp <
                getShiftMinuteStart()
            ) {
                console.log(
                    '[Авто-Смена] Старая группа пропущена:',
                    sample,
                    'Количество:',
                    newCount
                );

                continue;
            }

            if (
                !Object.prototype.hasOwnProperty.call(
                    stats,
                    sample.eventType
                )
            ) {
                continue;
            }

            stats[sample.eventType] += newCount;

            for (let index = 0; index < newCount; index++) {
                hourlyEvents.push({
                    type: sample.eventType,
                    time: Date.now()
                });

                addedEvents.push(sample);
            }

            console.log(
                `[Авто-Смена] +${newCount} ${sample.eventType}`,
                sample
            );
        }

        saveData();

        if (addedEvents.length === 0) {
            return;
        }

        updatePanel();
        showLastEvent(addedEvents.at(-1));
        notifyCompletedGoals(previousStats);
        flashPanel();
    }

    /*
    ============================================================
    АВТОМАТИЧЕСКАЯ СКРЫТАЯ ПРОВЕРКА
    ============================================================
    */

    async function checkHistory(baselineOnly = false) {
        if (
            checkingHistory ||
            isManualHistoryPauseActive()
        ) {
            return;
        }

        checkingHistory = true;
        userTookHistoryControl = false;

        let openedByScript = false;

        try {
            setStatus(
                baselineOnly
                    ? 'Подготовка истории…'
                    : 'Проверяю журнал…'
            );

            const historyWasAlreadyOpen =
                isHistoryOpen();

            if (!historyWasAlreadyOpen) {
                hideNativeHistory();

                if (isManualHistoryPauseActive()) {
                    showNativeHistory();
                    return;
                }

                const clicked = clickBalanceButton();

                if (!clicked) {
                    setStatus('Кнопка журнала не найдена');
                    return;
                }

                openedByScript = true;

                let opened = await waitForHistoryToOpen();

                if (userTookHistoryControl) {
                    openedByScript = false;
                    showNativeHistory();
                }

                if (
                    !opened &&
                    !userTookHistoryControl
                ) {
                    const image = findBalanceImage();

                    if (
                        image &&
                        typeof image.click === 'function'
                    ) {
                        scriptClickInProgress = true;

                        try {
                            image.click();
                        } finally {
                            setTimeout(() => {
                                scriptClickInProgress = false;
                            }, 0);
                        }

                        opened =
                            await waitForHistoryToOpen();
                    }
                }

                if (!opened) {
                    console.warn(
                        '[Авто-Смена] Журнал не открылся'
                    );

                    setStatus('Журнал не открылся');
                    return;
                }
            } else {
                userTookHistoryControl = true;

                pauseAutomaticHistory(
                    MANUAL_CLICK_PAUSE_MS
                );

                showNativeHistory();
            }

            await wait(HISTORY_LOAD_MS);

            if (userTookHistoryControl) {
                openedByScript = false;
                showNativeHistory();
            }

            await wait(150);

            if (baselineOnly) {
                markCurrentRowsAsOld();
            } else {
                scanRows();
            }

            await wait(100);

            if (
                openedByScript &&
                !userTookHistoryControl &&
                !isManualHistoryPauseActive() &&
                isHistoryOpen()
            ) {
                clickBalanceButton();
                await waitForHistoryToClose();
            }

            setStatus(
                userTookHistoryControl
                    ? 'Журнал открыт вручную'
                    : baselineOnly
                        ? 'Счётчик готов'
                        : 'Проверка завершена'
            );
        } catch (error) {
            console.error(
                '[Авто-Смена] Ошибка проверки:',
                error
            );

            setStatus('Ошибка проверки');
        } finally {
            showNativeHistory();
            checkingHistory = false;
        }
    }

    /*
    ============================================================
    НАША ПАНЕЛЬ
    ============================================================
    */

    function goalCard(type, icon, title, goal) {
        return `
            <div class="csc-goal-row" id="csc-card-${type}">
                <div class="csc-goal-top">
                    <span class="csc-goal-name"><span class="csc-goal-icon">${icon}</span>${title}</span>
                    <span class="csc-goal-result"><b id="csc-${type}">0</b><small>/ ${goal}</small></span>
                </div>
                <div class="csc-progress"><div id="csc-${type}-bar" class="csc-progress-fill"></div></div>
                <div class="csc-goal-bottom">
                    <span id="csc-${type}-remaining">осталось ${goal}</span>
                    <span id="csc-${type}-percent">0%</span>
                </div>
            </div>
        `;
    }

    function createPanel() {
        if (!isChatSpacePage()) {
            return;
        }

        if (
            !document.body ||
            !document.head ||
            document.getElementById('chatspace-shift-panel')
        ) {
            return;
        }

        const panel = document.createElement('section');
        panel.id = 'chatspace-shift-panel';

        panel.innerHTML = `
            <div class="csc-tools">
                <button id="csc-refresh" class="csc-tool-button" type="button" title="Обновить сейчас">↻</button>
                <button id="csc-collapse" class="csc-tool-button" type="button" title="Свернуть панель">−</button>
            </div>

            <div id="csc-panel-content">
                <div class="csc-overall">
                    <div class="csc-ring" id="csc-overall-ring">
                        <div class="csc-ring-inner">
                            <strong id="csc-overall-percent">0%</strong>
                            <span>общий прогресс</span>
                        </div>
                    </div>

                    <div class="csc-overall-info">
                        <div class="csc-shift-timer" id="csc-shift-timer">00:00:00</div>
                        <div class="csc-overall-caption">время смены</div>
                    </div>
                </div>

                ${goalCard('video', '🎬', 'Видео', DAILY_GOALS.video)}
                ${goalCard('post', '💌', 'Посты', DAILY_GOALS.post)}
                ${goalCard('audio', '🎧', 'Аудио', DAILY_GOALS.audio)}
                ${goalCard('photo', '🖼️', 'Полученные фото', DAILY_GOALS.photo)}

                <div id="csc-last-event" class="csc-last">Подготовка…</div>
                <div id="csc-time" class="csc-time"></div>

                <button id="csc-reset" class="csc-reset" type="button">Новая смена</button>
            </div>
        `;

        document.body.appendChild(panel);
        createStyles();

        document.getElementById('csc-reset').addEventListener('click', resetShift);
        document.getElementById('csc-collapse').addEventListener('click', togglePanel);
        document.getElementById('csc-refresh').addEventListener('click', refreshNow);

        const collapsed = localStorage.getItem(PANEL_COLLAPSED_KEY) === '1';
        setPanelCollapsed(collapsed);
        updatePanel();
        updateShiftTimer();
    }

    function createStyles() {
        if (document.getElementById('csc-style-v12')) {
            return;
        }

        const style = document.createElement('style');
        style.id = 'csc-style-v12';

        style.textContent = `
            html.csc-hide-native-history sc-balance-log,
            html.csc-hide-native-history #balance-log-list,
            html.csc-hide-native-history .balance-log-list {
                position: fixed !important;
                left: -10000px !important;
                top: -10000px !important;
                right: auto !important;
                bottom: auto !important;
                opacity: 0.001 !important;
                pointer-events: none !important;
                transition: none !important;
            }

            #chatspace-shift-panel {
                position: fixed !important;
                right: 7px !important;
                bottom: 7px !important;
                left: auto !important;
                top: auto !important;
                z-index: 2147483647 !important;
                width: 248px !important;
                box-sizing: border-box !important;
                padding: 6px !important;
                color: #eef7ff !important;
                background: linear-gradient(155deg, rgba(5,18,34,.985), rgba(7,31,54,.985)) !important;
                border: 1px solid rgba(44,155,255,.85) !important;
                border-radius: 15px !important;
                font-family: Arial,sans-serif !important;
                box-shadow: 0 14px 38px rgba(0,0,0,.72), 0 0 20px rgba(30,144,255,.18) !important;
                transition: width .2s ease,height .2s ease,transform .2s ease,box-shadow .2s ease !important;
            }

            #chatspace-shift-panel.csc-flash {
                transform: translateY(-2px) !important;
                box-shadow: 0 0 30px rgba(56,168,255,.78),0 14px 38px rgba(0,0,0,.75) !important;
            }

            #chatspace-shift-panel.csc-celebrate {
                animation: cscCelebrate 1.4s ease;
            }

            @keyframes cscCelebrate {
                0%,100% { box-shadow: 0 14px 38px rgba(0,0,0,.72),0 0 20px rgba(30,144,255,.18); }
                35% { box-shadow: 0 0 38px rgba(54,220,255,.95),0 0 70px rgba(37,134,255,.5); transform: translateY(-3px) scale(1.015); }
            }

            #chatspace-shift-panel.csc-collapsed {
                width: 46px !important;
                height: 46px !important;
                padding: 0 !important;
                border-radius: 50% !important;
            }

            #chatspace-shift-panel.csc-collapsed #csc-panel-content,
            #chatspace-shift-panel.csc-collapsed #csc-refresh {
                display: none !important;
            }

            #chatspace-shift-panel .csc-tools {
                position: absolute !important;
                top: 7px !important;
                right: 7px !important;
                display: flex !important;
                gap: 3px !important;
                z-index: 4 !important;
            }

            #chatspace-shift-panel .csc-tool-button {
                width: 25px !important;
                height: 25px !important;
                padding: 0 !important;
                margin: 0 !important;
                color: #dff3ff !important;
                background: rgba(35,137,220,.18) !important;
                border: 1px solid rgba(69,171,255,.48) !important;
                border-radius: 50% !important;
                font-size: 16px !important;
                font-weight: 800 !important;
                line-height: 22px !important;
                cursor: pointer !important;
            }

            #chatspace-shift-panel .csc-tool-button:hover { background: rgba(39,159,255,.34) !important; }
            #chatspace-shift-panel .csc-tool-button:disabled { opacity: .45 !important; cursor: wait !important; }
            #chatspace-shift-panel .csc-tool-button.csc-spinning { animation: cscSpin .8s linear infinite; }
            @keyframes cscSpin { to { transform: rotate(360deg); } }

            #chatspace-shift-panel.csc-collapsed .csc-tools { position: static !important; display: block !important; }
            #chatspace-shift-panel.csc-collapsed #csc-collapse {
                width: 46px !important;
                height: 46px !important;
                background: linear-gradient(145deg,#168fff,#075fb9) !important;
                border: 0 !important;
                font-size: 21px !important;
                box-shadow: 0 0 20px rgba(31,151,255,.55) !important;
            }

            #chatspace-shift-panel #csc-panel-content { padding-top: 24px !important; }

            #chatspace-shift-panel .csc-overall {
                display: flex !important;
                align-items: center !important;
                gap: 12px !important;
                padding: 8px 9px !important;
                margin-bottom: 7px !important;
                background: rgba(255,255,255,.035) !important;
                border: 1px solid rgba(94,185,255,.12) !important;
                border-radius: 11px !important;
            }

            #chatspace-shift-panel .csc-ring {
                width: 68px !important;
                height: 68px !important;
                flex: 0 0 68px !important;
                border-radius: 50% !important;
                display: grid !important;
                place-items: center !important;
                background: conic-gradient(#2da8ff 0deg,rgba(255,255,255,.08) 0deg) !important;
                box-shadow: 0 0 15px rgba(45,168,255,.22) !important;
            }

            #chatspace-shift-panel .csc-ring-inner {
                width: 54px !important;
                height: 54px !important;
                display: flex !important;
                flex-direction: column !important;
                align-items: center !important;
                justify-content: center !important;
                border-radius: 50% !important;
                background: #071a2b !important;
            }

            #chatspace-shift-panel .csc-ring-inner strong { color:#58c3ff !important;font-size:17px !important;font-weight:900 !important; }
            #chatspace-shift-panel .csc-ring-inner span { color:#718da3 !important;font-size:6px !important;text-transform:uppercase !important; }
            #chatspace-shift-panel .csc-overall-info { flex:1 !important;text-align:center !important; }
            #chatspace-shift-panel .csc-shift-timer { color:#e9f7ff !important;font-size: 19px !important;font-weight:900 !important;letter-spacing:.5px !important; }
            #chatspace-shift-panel .csc-overall-caption { color:#718da3 !important;font-size:8px !important;text-transform:uppercase !important;margin-top:2px !important; }

            #chatspace-shift-panel .csc-goal-row {
                margin-top: 7px !important;
                padding: 8px 9px 7px !important;
                background: linear-gradient(145deg,rgba(255,255,255,.045),rgba(255,255,255,.015)) !important;
                border: 1px solid rgba(85,180,255,.11) !important;
                border-radius: 10px !important;
                transition: border-color .25s ease,box-shadow .25s ease !important;
            }

            #chatspace-shift-panel .csc-goal-row.csc-complete-card {
                border-color: rgba(49,220,255,.7) !important;
                box-shadow: inset 0 0 16px rgba(31,183,255,.1),0 0 10px rgba(43,199,255,.12) !important;
            }

            #chatspace-shift-panel .csc-goal-top,#chatspace-shift-panel .csc-goal-bottom { display:flex !important;align-items:center !important;justify-content:space-between !important;gap:7px !important; }
            #chatspace-shift-panel .csc-goal-top { margin-bottom:6px !important; }
            #chatspace-shift-panel .csc-goal-name { display:flex !important;align-items:center !important;gap:7px !important;color:#edf8ff !important;font-size:12px !important;font-weight:800 !important; }
            #chatspace-shift-panel .csc-goal-icon { width:20px !important;text-align:center !important;font-size:15px !important; }
            #chatspace-shift-panel .csc-goal-result { display:flex !important;align-items:baseline !important;gap:3px !important;color:#55bfff !important; }
            #chatspace-shift-panel .csc-goal-result b { font-size:19px !important;font-weight:900 !important; }
            #chatspace-shift-panel .csc-goal-result small { color:#728da2 !important;font-size:9px !important;font-weight:700 !important; }
            #chatspace-shift-panel .csc-progress { width:100% !important;height: 5px !important;overflow:hidden !important;background:rgba(255,255,255,.08) !important;border-radius:999px !important; }
            #chatspace-shift-panel .csc-progress-fill { width:0%;height:100% !important;background:linear-gradient(90deg,#147ed1,#48bdff) !important;border-radius:999px !important;box-shadow:0 0 9px rgba(54,176,255,.5) !important;transition:width .35s ease !important; }
            #chatspace-shift-panel .csc-progress-fill.csc-complete { background:linear-gradient(90deg,#19cfe2,#63efff) !important;box-shadow:0 0 11px rgba(58,227,255,.7) !important; }
            #chatspace-shift-panel .csc-goal-bottom { margin-top: 3px !important;color:#718b9f !important;font-size:8px !important;font-weight:800 !important; }
            #chatspace-shift-panel .csc-overachieved { color:#60eaff !important; }

            #chatspace-shift-panel .csc-last { min-height:12px !important;margin-top:7px !important;color:#94adc0 !important;text-align:center !important;font-size:9px !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important; }
            #chatspace-shift-panel .csc-time { margin-top:3px !important;color:#607b91 !important;text-align:center !important;font-size:8px !important; }
            #chatspace-shift-panel .csc-reset { width:100% !important;margin-top: 3px !important;padding: 6px !important;color:#fff !important;background:linear-gradient(135deg,#148de4,#075ea8) !important;border:0 !important;border-radius:8px !important;font-family:Arial,sans-serif !important;font-size:11px !important;font-weight:900 !important;cursor:pointer !important;box-shadow:0 5px 15px rgba(8,110,194,.28) !important; }
            #chatspace-shift-panel .csc-reset:hover { filter:brightness(1.1) !important; }

            /*
             * ПЛАВНОЕ ВСПЛЫТИЕ В СТИЛЕ MACOS DOCK.
             * Раскрытая панель сохраняет прежний дизайн и размеры.
             */

            #chatspace-shift-panel {
                transform-origin: right bottom !important;
            }

            #chatspace-shift-panel:not(.csc-collapsed) {
                animation:
                    cscDockPanelOpen .27s
                    cubic-bezier(.2,.9,.25,1.12)
                    both !important;
            }

            @keyframes cscDockPanelOpen {
                from {
                    opacity: 0;
                    transform:
                        translateY(34px)
                        scale(.86);
                }

                to {
                    opacity: 1;
                    transform:
                        translateY(0)
                        scale(1);
                }
            }

            #chatspace-shift-panel.csc-collapsed {
                right: 10px !important;
                bottom: 9px !important;
                width: 52px !important;
                height: 52px !important;
                overflow: visible !important;
                background: transparent !important;
                border: 0 !important;
                box-shadow: none !important;
            }

            #chatspace-shift-panel.csc-collapsed .csc-tools {
                width: 52px !important;
                height: 52px !important;
            }

            #chatspace-shift-panel.csc-collapsed #csc-collapse {
                width: 52px !important;
                height: 52px !important;
                border-radius: 16px !important;

                background:
                    radial-gradient(
                        circle at 35% 25%,
                        #4ac9ff,
                        #0877d1 58%,
                        #064b91
                    ) !important;

                border:
                    1px solid
                    rgba(135,218,255,.75)
                    !important;

                box-shadow:
                    0 8px 22px rgba(0,0,0,.48),
                    0 0 18px rgba(24,161,255,.48),
                    inset 0 1px 2px rgba(255,255,255,.42)
                    !important;

                transition:
                    transform .18s
                    cubic-bezier(.2,.85,.3,1.35),
                    box-shadow .18s ease,
                    filter .18s ease
                    !important;
            }

            #chatspace-shift-panel.csc-collapsed #csc-collapse:hover {
                transform:
                    translateY(-9px)
                    scale(1.18) !important;

                filter:
                    brightness(1.12)
                    saturate(1.15)
                    !important;

                box-shadow:
                    0 15px 28px rgba(0,0,0,.52),
                    0 0 28px rgba(45,185,255,.8),
                    inset 0 1px 2px rgba(255,255,255,.52)
                    !important;
            }

            #chatspace-shift-panel.csc-collapsed #csc-collapse:active {
                transform:
                    translateY(-4px)
                    scale(.98) !important;
            }

            /*
             * ТОЛЬКО ВИЗУАЛЬНЫЕ ПРАВКИ.
             * Логика, память, подсчёт и интервалы не изменены.
             */

            #chatspace-shift-panel {
                width: 245px !important;
                padding: 6px !important;
                font-size: 14px !important;
            }

            #chatspace-shift-panel .csc-tools {
                top: 8px !important;
                right: 8px !important;
                gap: 6px !important;
            }

            #chatspace-shift-panel .csc-tool-button {
                width: 29px !important;
                height: 29px !important;
                font-size: 18px !important;
                line-height: 26px !important;
            }

            #chatspace-shift-panel #csc-panel-content {
                padding-top: 24px !important;
            }

            #chatspace-shift-panel .csc-overall {
                flex-direction: column !important;
                align-items: center !important;
                justify-content: center !important;
                gap: 3px !important;
                padding: 6px 6px !important;
                text-align: center !important;
            }

            #chatspace-shift-panel .csc-ring {
                width: 74px !important;
                height: 74px !important;
                flex: 0 0 74px !important;
                margin: 0 auto !important;
            }

            #chatspace-shift-panel .csc-ring-inner {
                width: 58px !important;
                height: 58px !important;
                text-align: center !important;
            }

            #chatspace-shift-panel .csc-ring-inner strong {
                font-size: 22px !important;
                line-height: 1 !important;
            }

            #chatspace-shift-panel .csc-ring-inner span {
                margin-top: 4px !important;
                font-size: 7px !important;
                line-height: 1.15 !important;
                text-align: center !important;
                letter-spacing: .25px !important;
            }

            #chatspace-shift-panel .csc-overall-info {
                width: 100% !important;
                text-align: center !important;
            }

            #chatspace-shift-panel .csc-shift-timer {
                font-size: 21px !important;
                line-height: 1.05 !important;
                letter-spacing: .9px !important;
            }

            #chatspace-shift-panel .csc-overall-caption {
                margin-top: 4px !important;
                font-size: 10px !important;
                letter-spacing: .45px !important;
            }

            #chatspace-shift-panel .csc-goal-row {
                margin-top: 3px !important;
                padding: 6px 9px 5px !important;
            }

            #chatspace-shift-panel .csc-goal-top {
                margin-bottom: 3px !important;
            }

            #chatspace-shift-panel .csc-goal-name {
                gap: 8px !important;
                font-size: 13px !important;
            }

            #chatspace-shift-panel .csc-goal-icon {
                width: 23px !important;
                font-size: 18px !important;
            }

            #chatspace-shift-panel .csc-goal-result {
                gap: 4px !important;
            }

            #chatspace-shift-panel .csc-goal-result b {
                font-size: 19px !important;
            }

            #chatspace-shift-panel .csc-goal-result small {
                font-size: 12px !important;
            }

            #chatspace-shift-panel .csc-progress {
                height: 5px !important;
            }

            #chatspace-shift-panel .csc-goal-bottom {
                margin-top: 7px !important;
                font-size: 11px !important;
            }

            #chatspace-shift-panel .csc-last {
                min-height: 9px !important;
                margin-top: 3px !important;
                font-size: 10px !important;
            }

            #chatspace-shift-panel .csc-time {
                margin-top: 3px !important;
                font-size: 9px !important;
            }

            #chatspace-shift-panel .csc-reset {
                margin-top: 6px !important;
                padding: 6px !important;
                font-size: 14px !important;
                border-radius: 9px !important;
            }
        `;

        document.head.appendChild(style);
    }

    function setText(id, value) {
        const element = document.getElementById(id);

        if (element) {
            element.textContent = String(value);
        }
    }

    function setStatus(text) {
        const element =
            document.getElementById(
                'csc-last-event'
            );

        if (element) {
            element.textContent = text;
        }
    }

    function updatePanel() {
        updateGoal('video', stats.video, DAILY_GOALS.video);
        updateGoal('post', stats.post, DAILY_GOALS.post);
        updateGoal('audio', stats.audio, DAILY_GOALS.audio);
        updateGoal('photo', stats.photo, DAILY_GOALS.photo);
        updateOverallProgress();
        updateHourlyStats();
        updateShiftTimer();

        const timeElement = document.getElementById('csc-time');
        if (timeElement) {
            timeElement.textContent = 'Смена с ' + new Date(stats.startedAt).toLocaleString('ru-RU', {
                day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
            });
        }
    }

    function updateGoal(type, currentValue, goalValue) {
        const valueElement = document.getElementById(`csc-${type}`);
        const barElement = document.getElementById(`csc-${type}-bar`);
        const percentElement = document.getElementById(`csc-${type}-percent`);
        const remainingElement = document.getElementById(`csc-${type}-remaining`);
        const cardElement = document.getElementById(`csc-card-${type}`);

        const current = Math.max(0, Number(currentValue) || 0);
        const goal = Math.max(1, Number(goalValue) || 1);
        const percent = Math.round(current / goal * 100);
        const remaining = Math.max(goal - current, 0);
        const completed = current >= goal;

        if (valueElement) valueElement.textContent = String(current);
        if (barElement) {
            barElement.style.width = `${Math.min(percent, 100)}%`;
            barElement.classList.toggle('csc-complete', completed);
        }
        if (percentElement) {
            percentElement.textContent = completed && percent > 100 ? `🔥 ${percent}%` : completed ? '✓ 100%' : `${percent}%`;
            percentElement.classList.toggle('csc-overachieved', completed);
        }
        if (remainingElement) {
            remainingElement.textContent = completed ? 'норма выполнена' : `осталось ${remaining}`;
        }
        if (cardElement) cardElement.classList.toggle('csc-complete-card', completed);
    }

    function updateOverallProgress() {
        const types = ['video', 'post', 'audio', 'photo'];
        const totalGoal = types.reduce((sum, type) => sum + DAILY_GOALS[type], 0);
        const completedPoints = types.reduce((sum, type) => {
            return sum + Math.min(Math.max(Number(stats[type]) || 0, 0), DAILY_GOALS[type]);
        }, 0);
        const percent = Math.round(completedPoints / totalGoal * 100);
        const ring = document.getElementById('csc-overall-ring');
        const value = document.getElementById('csc-overall-percent');
        if (value) value.textContent = `${percent}%`;
        if (ring) ring.style.background = `conic-gradient(#2da8ff ${percent * 3.6}deg, rgba(255,255,255,.08) 0deg)`;
    }

    function cleanupHourlyEvents() {
        const border = Date.now() - 60 * 60 * 1000;
        hourlyEvents = hourlyEvents.filter(event => event && event.time >= border && event.time >= stats.startedAt);
    }

    function updateHourlyStats() {
        cleanupHourlyEvents();
        const counts = { video: 0, post: 0, audio: 0, photo: 0 };
        for (const event of hourlyEvents) {
            if (Object.prototype.hasOwnProperty.call(counts, event.type)) counts[event.type]++;
        }
        for (const type of Object.keys(counts)) {
            const element = document.getElementById(`csc-hour-${type}`);
            if (element) element.textContent = `+${counts[type]}`;
        }
    }

    function updateShiftTimer() {
        const element = document.getElementById('csc-shift-timer');
        if (!element) return;
        const seconds = Math.max(0, Math.floor((Date.now() - stats.startedAt) / 1000));
        const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
        const minutes = String(Math.floor(seconds % 3600 / 60)).padStart(2, '0');
        const secs = String(seconds % 60).padStart(2, '0');
        element.textContent = `${hours}:${minutes}:${secs}`;
    }

    async function refreshNow() {
        if (
            checkingHistory ||
            !ready ||
            isManualHistoryPauseActive()
        ) {
            setStatus('Сначала закройте журнал');
            return;
        }
        const button = document.getElementById('csc-refresh');
        if (button) {
            button.disabled = true;
            button.classList.add('csc-spinning');
        }
        try {
            await checkHistory(false);
        } finally {
            if (button) {
                button.disabled = false;
                button.classList.remove('csc-spinning');
            }
        }
    }

    function notifyCompletedGoals(previousStats) {
        const labels = { video: 'видео', post: 'постам', audio: 'аудио', photo: 'полученным фото' };
        for (const type of Object.keys(DAILY_GOALS)) {
            const wasBelow = (Number(previousStats[type]) || 0) < DAILY_GOALS[type];
            const isComplete = (Number(stats[type]) || 0) >= DAILY_GOALS[type];
            if (wasBelow && isComplete && !goalNotified[type]) {
                goalNotified[type] = true;
                setStatus(`🎉 Норма по ${labels[type]} выполнена!`);
                celebratePanel();
            }
        }
    }

    function celebratePanel() {
        const panel = document.getElementById('chatspace-shift-panel');
        if (!panel) return;
        panel.classList.remove('csc-celebrate');
        requestAnimationFrame(() => {
            panel.classList.add('csc-celebrate');
            setTimeout(() => panel.classList.remove('csc-celebrate'), 1500);
        });
    }

    function togglePanel() {
        const panel =
            document.getElementById(
                'chatspace-shift-panel'
            );

        if (!panel) {
            return;
        }

        const collapsed =
            !panel.classList.contains(
                'csc-collapsed'
            );

        setPanelCollapsed(collapsed);
    }

    function setPanelCollapsed(collapsed) {
        const panel =
            document.getElementById(
                'chatspace-shift-panel'
            );

        const button =
            document.getElementById(
                'csc-collapse'
            );

        if (!panel || !button) {
            return;
        }

        panel.classList.toggle(
            'csc-collapsed',
            collapsed
        );

        button.textContent =
            collapsed ? '◉' : '−';

        button.title =
            collapsed
                ? 'Развернуть панель'
                : 'Свернуть панель';

        localStorage.setItem(
            PANEL_COLLAPSED_KEY,
            collapsed ? '1' : '0'
        );
    }

    function showLastEvent(row) {
        if (!row) {
            return;
        }

        const titles = {
            video: 'Открыто видео',
            post: 'Открыт пост',
            audio: 'Открыто аудио',
            photo: 'Получено фото'
        };

        setStatus(
            `${titles[row.eventType]}` +
            `${row.profile
                ? ` · ${row.profile}`
                : ''
            }` +
            `${row.time
                ? ` · ${row.time}`
                : ''
            }`
        );
    }

    function flashPanel() {
        const panel =
            document.getElementById(
                'chatspace-shift-panel'
            );

        if (!panel) {
            return;
        }

        panel.classList.remove('csc-flash');

        requestAnimationFrame(() => {
            panel.classList.add('csc-flash');

            setTimeout(() => {
                panel.classList.remove(
                    'csc-flash'
                );
            }, 400);
        });
    }

    /*
    ============================================================
    НОВАЯ СМЕНА
    ============================================================
    */

    async function resetShift() {
        const confirmed = window.confirm(
            'Сбросить показатели и начать новую смену?'
        );

        if (!confirmed || checkingHistory) {
            return;
        }

        ready = false;

        stats = {
            video: 0,
            post: 0,
            audio: 0,
            photo: 0,
            startedAt: Date.now()
        };

        seenRows = new Set();
        signatureCounts = {};
        hourlyEvents = [];
        goalNotified = {
            video: false,
            post: false,
            audio: false,
            photo: false
        };

        saveData();
        updatePanel();

        setStatus('Запоминаю старую историю…');

        await checkHistory(true);

        ready = true;

        saveData();
        updatePanel();

        setStatus('Новая смена начата');
    }

    /*
    ============================================================
    АВТОМАТИЧЕСКИЕ ПРОВЕРКИ
    ============================================================
    */

    function startAutomaticChecks() {
        if (autoCheckTimer) {
            clearInterval(autoCheckTimer);
        }

        autoCheckTimer = setInterval(() => {
            if (
                ready &&
                !checkingHistory &&
                !isManualHistoryPauseActive() &&
                !isHistoryOpen() &&
                isChatSpacePage()
            ) {
                checkHistory(false);
            }
        }, AUTO_CHECK_MS);
    }

    /*
    ============================================================
    ЗАПУСК
    ============================================================
    */

    async function initialize() {
        /*
        На других сайтах выполнение закончится здесь.
        Панель создана не будет.
        */

        const detected = await waitForChatSpacePage();

        if (!detected) {
            console.log(
                '[Авто-Смена] Это не страница Chat Space'
            );

            return;
        }

        createPanel();
        installManualHistoryProtection();

        setStatus('Проверяю старую историю…');

        await checkHistory(true);

        ready = true;

        for (const type of Object.keys(DAILY_GOALS)) {
            if ((Number(stats[type]) || 0) >= DAILY_GOALS[type]) {
                goalNotified[type] = true;
            }
        }
        saveData();

        setStatus('Счётчик готов');
        updatePanel();

        startAutomaticChecks();

        setInterval(() => {
            updateShiftTimer();
            updateHourlyStats();
        }, 1000);

        panelRestoreTimer = setInterval(() => {
            if (!isChatSpacePage()) {
                return;
            }

            if (
                !document.getElementById(
                    'chatspace-shift-panel'
                )
            ) {
                createPanel();
            }
        }, 2500);

        console.log(
            '[Авто-Смена] Версия 13.1 запущена'
        );
    }

    initialize();
})();

  } catch (error) {
    console.error(
      "[MagicSpace] Ошибка запуска счётчика:",
      error
    );
  }
})();
