(() => {
  const BUTTON_CLASS = "ytq-hide-button";
  const MENU_ROW_CLASS = "ytq-hide-menu-row";
  const SUPPRESS_MENUS_CLASS = "ytq-hide-suppress-youtube-menus";
  const NATIVE_HIDE_TIMEOUT_MS = 1800;
  const NATIVE_CONFIRM_TIMEOUT_MS = 2500;
  const NATIVE_HIDE_ATTEMPTS = 2;
  const DEBUG = false;
  const PROCESSED_ATTR = "data-ytq-hide-ready";
  const BUSY_ATTR = "data-ytq-hide-busy";
  const STORAGE_KEY = "serverConfirmedHiddenVideoIds";
  const HIDE_PAID_PROMOTION_KEY = "hidePaidPromotionOverlay";
  const HIDE_PAID_PROMOTION_CLASS = "ytq-hide-paid-promotion";
  const hiddenVideoIds = new Set();
  let scanScheduled = false;
  const CARD_SELECTORS = [
    "ytd-rich-item-renderer",
    "ytd-grid-video-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer"
  ].join(",");
  const ANCHOR_SELECTORS = [
    ".ytLockupMetadataViewModelMenuButton",
    "#menu",
    "ytd-menu-renderer",
    "#dismissible",
    "#details",
    "#meta",
    "ytd-thumbnail",
    "#thumbnail"
  ];

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function debugLog(message, detail) {
    if (!DEBUG) return;
    if (detail === undefined) {
      console.log(`[yt-quick-hide] ${message}`);
      return;
    }
    console.log(`[yt-quick-hide] ${message}`, detail);
  }

  async function loadHiddenVideoIds() {
    if (!globalThis.chrome?.storage?.local) return;
    const values = await globalThis.chrome.storage.local.get({ [STORAGE_KEY]: [] });
    hiddenVideoIds.clear();
    for (const id of values[STORAGE_KEY]) hiddenVideoIds.add(id);
  }

  async function loadSettings() {
    if (!globalThis.chrome?.storage?.local) {
      applyHidePaidPromotionSetting(true);
      return;
    }

    const values = await globalThis.chrome.storage.local.get({ [HIDE_PAID_PROMOTION_KEY]: true });
    applyHidePaidPromotionSetting(values[HIDE_PAID_PROMOTION_KEY] !== false);
  }

  function applyHidePaidPromotionSetting(enabled) {
    document.documentElement.classList.toggle(HIDE_PAID_PROMOTION_CLASS, enabled);
  }

  function installSettingsWatcher() {
    if (!globalThis.chrome?.storage?.onChanged) return;

    globalThis.chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes[HIDE_PAID_PROMOTION_KEY]) return;
      applyHidePaidPromotionSetting(changes[HIDE_PAID_PROMOTION_KEY].newValue !== false);
    });
  }

  async function saveHiddenVideoId(videoId) {
    if (!videoId || !globalThis.chrome?.storage?.local) return;
    hiddenVideoIds.add(videoId);
    await globalThis.chrome.storage.local.set({ [STORAGE_KEY]: Array.from(hiddenVideoIds).slice(-5000) });
  }

  function isSubscriptionsPage() {
    return location.pathname === "/feed/subscriptions";
  }

  function getVideoId(card) {
    const link = card.querySelector("a[href*='/watch']");
    if (!link?.href) return null;

    try {
      return new URL(link.href, location.origin).searchParams.get("v");
    } catch {
      return null;
    }
  }

  function getCardTitle(card) {
    const title =
      card.querySelector(".ytLockupMetadataViewModelTitle") ||
      card.querySelector(".ytLockupMetadataViewModelHeadingReset") ||
      card.querySelector("#video-title") ||
      card.querySelector("a#video-title-link") ||
      card.querySelector("yt-formatted-string#video-title");
    return title?.getAttribute("title") || title?.getAttribute("aria-label") || title?.textContent?.trim() || "video";
  }

  function findMenuButton(card) {
    const candidates = [
      ".ytLockupMetadataViewModelMenuButton button[aria-label*='More actions' i]",
      ".ytLockupMetadataViewModelMenuButton button",
      "ytd-menu-renderer yt-icon-button#button",
      "ytd-menu-renderer yt-button-shape button",
      "ytd-menu-renderer yt-icon-button button",
      "ytd-menu-renderer button[aria-label]",
      "ytd-menu-renderer #button",
      "yt-icon-button[aria-label*='Action menu' i]",
      "yt-icon-button[aria-label*='More actions' i]",
      "button[aria-label*='Action menu' i]",
      "button[aria-label*='More actions' i]",
      "button[aria-label*='more' i]"
    ];

    for (const selector of candidates) {
      const button = card.querySelector(selector);
      if (button) {
        debugLog("menu button found", {
          selector,
          ariaLabel: button.getAttribute("aria-label"),
          text: visibleText(button)
        });
        return button;
      }
    }

    const renderers = Array.from(card.querySelectorAll("ytd-menu-renderer"));
    const fallbackButton = renderers
      .flatMap((renderer) => Array.from(renderer.querySelectorAll("button, yt-icon-button")))
      .find((button) => !button.disabled);
    debugLog(fallbackButton ? "menu button found by fallback" : "menu button not found");
    return fallbackButton;
  }

  function preserveScroll(callback) {
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const result = callback();
    requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
    return result;
  }

  function createUserLikeEvent(type) {
    const options = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window
    };

    if (type.startsWith("pointer") && typeof PointerEvent === "function") {
      return new PointerEvent(type, {
        ...options,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        buttons: type === "pointerup" ? 0 : 1
      });
    }

    return new MouseEvent(type, {
      ...options,
      button: 0,
      buttons: type === "mouseup" || type === "click" ? 0 : 1
    });
  }

  function clickLikeUser(element) {
    element.focus?.();
    for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      element.dispatchEvent(
        createUserLikeEvent(type)
      );
    }
  }

  function visibleText(element) {
    return (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();
  }

  function isPossiblyVisible(element) {
    if (!element?.isConnected || element.hidden || element.getAttribute("aria-hidden") === "true") return false;

    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getOpenMenuContainers() {
    const containers = [
      ...document.querySelectorAll("ytd-popup-container tp-yt-iron-dropdown:not([aria-hidden='true'])"),
      ...document.querySelectorAll("tp-yt-iron-dropdown:not([aria-hidden='true'])")
    ].filter(isPossiblyVisible);

    return Array.from(
      new Set(
        containers.flatMap((container) => [
          container,
          ...Array.from(container.querySelectorAll("#contentWrapper")).filter(isPossiblyVisible)
        ])
      )
    );
  }

  function findOpenHideMenuItem(options = {}) {
    const openContainers = getOpenMenuContainers();

    const seen = new Set();
    const menuItems = Array.from(
      openContainers.flatMap((container) =>
        Array.from(
          container.querySelectorAll(
            [
              "ytd-menu-service-item-renderer",
              "ytd-menu-navigation-item-renderer",
              "tp-yt-paper-item",
              "yt-list-item-view-model",
              ".yt-list-item-view-model-wiz",
              "[role='menuitem']",
              "button[aria-label]",
              "button[title]",
              "yt-formatted-string"
            ].join(",")
          )
        )
      )
    ).filter((item) => {
      if (seen.has(item)) return false;
      seen.add(item);
      if (item.closest(`.${BUTTON_CLASS}`)) return false;
      if (!isPossiblyVisible(item)) return false;
      return Boolean(visibleText(item) || item.getAttribute("aria-label") || item.getAttribute("title"));
    });

    if (options.logCandidates) {
      debugLog("visible menu candidates", {
        containers: openContainers.length,
        items: menuItems.slice(0, 16).map((item) => {
          const actionableItem = getActionableMenuItem(item);
          return {
            tag: actionableItem.localName,
            text: visibleText(actionableItem),
            ariaLabel: actionableItem.getAttribute("aria-label"),
            title: actionableItem.getAttribute("title"),
            role: actionableItem.getAttribute("role"),
            className: typeof actionableItem.className === "string" ? actionableItem.className : ""
          };
        })
      });
    }

    return menuItems.find((item) => {
      if (item.closest(`.${BUTTON_CLASS}`)) return false;

      const actionableItem = getActionableMenuItem(item);
      if (actionableItem.closest(`.${BUTTON_CLASS}`)) return false;
      if (!isPossiblyVisible(actionableItem)) return false;

      const text = visibleText(actionableItem);
      const aria = actionableItem.getAttribute("aria-label") || "";
      const title = actionableItem.getAttribute("title") || "";
      return /^hide$/i.test(text) || /^hide$/i.test(aria) || /^hide$/i.test(title) || /\bhide\b/i.test(`${text} ${aria} ${title}`);
    });
  }

  function getActionableMenuItem(item) {
    if (item.closest(`.${BUTTON_CLASS}`)) return item;

    return (
      item.closest(
        [
          "ytd-menu-service-item-renderer",
          "ytd-menu-navigation-item-renderer",
          "tp-yt-paper-item",
          "yt-list-item-view-model",
          ".yt-list-item-view-model-wiz",
          "[role='menuitem']"
        ].join(",")
      ) || item
    );
  }

  function getMenuClickTarget(item) {
    const actionableItem = getActionableMenuItem(item);
    if (actionableItem.closest(`.${BUTTON_CLASS}`)) return actionableItem;

    return (
      actionableItem.querySelector(".ytListItemViewModelLayoutWrapper") ||
      actionableItem.querySelector(".ytListItemViewModelButtonOrAnchor") ||
      actionableItem.querySelector("button, a") ||
      actionableItem
    );
  }

  async function waitForHideMenuItem(timeoutMs = 2500) {
    const started = Date.now();
    let loggedCandidates = false;
    while (Date.now() - started < timeoutMs) {
      const item = findOpenHideMenuItem({ logCandidates: !loggedCandidates });
      loggedCandidates = true;
      if (item) {
        const actionableItem = getActionableMenuItem(item);
        debugLog("hide menu item found", {
          elapsedMs: Date.now() - started,
          text: visibleText(actionableItem),
          ariaLabel: actionableItem.getAttribute("aria-label"),
          title: actionableItem.getAttribute("title")
        });
        return item;
      }
      await sleep(50);
    }
    debugLog("hide menu item timed out", { timeoutMs });
    return null;
  }

  async function waitForNativeHideConfirmation(card, timeoutMs = NATIVE_CONFIRM_TIMEOUT_MS) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const text = visibleText(card);
      if (/video hidden from feed/i.test(text) && /\bundo\b/i.test(text)) {
        debugLog("native hide confirmed", { elapsedMs: Date.now() - started });
        return true;
      }
      await sleep(50);
    }

    debugLog("native hide confirmation timed out", { timeoutMs });
    return false;
  }

  function closeYouTubeMenu() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        composed: true,
        key: "Escape",
        code: "Escape"
      })
    );
    document.body?.click();
  }

  function removeCard(card) {
    card.classList.add("ytq-hide-card-hidden");
    setTimeout(() => card.remove(), 180);
  }

  async function attemptNativeYouTubeHide(card) {
    const menuButton = findMenuButton(card);
    if (!menuButton) {
      debugLog("native hide aborted: no menu button");
      return false;
    }

    document.documentElement.classList.add(SUPPRESS_MENUS_CLASS);

    try {
      let hideItem = null;
      for (let attempt = 1; attempt <= NATIVE_HIDE_ATTEMPTS && !hideItem; attempt += 1) {
        preserveScroll(closeYouTubeMenu);
        await sleep(80);
        debugLog("opening YouTube menu", { attempt });
        preserveScroll(() => clickLikeUser(menuButton));
        hideItem = await waitForHideMenuItem(NATIVE_HIDE_TIMEOUT_MS);
        if (!hideItem && attempt < NATIVE_HIDE_ATTEMPTS) {
          debugLog("native hide retrying: no Hide item", { attempt });
          preserveScroll(closeYouTubeMenu);
          await sleep(120);
        }
      }

      if (!hideItem) {
        debugLog("native hide failed: no Hide item", { attempts: NATIVE_HIDE_ATTEMPTS });
        return false;
      }

      const actionableItem = getActionableMenuItem(hideItem);
      const clickTarget = getMenuClickTarget(hideItem);
      debugLog("clicking native Hide item", {
        tag: actionableItem.localName,
        clickTargetTag: clickTarget.localName,
        clickTargetClass: typeof clickTarget.className === "string" ? clickTarget.className : "",
        text: visibleText(actionableItem),
        ariaLabel: actionableItem.getAttribute("aria-label")
      });
      preserveScroll(() => clickLikeUser(clickTarget));
      debugLog("native Hide item clicked");
      return waitForNativeHideConfirmation(card);
    } finally {
      preserveScroll(closeYouTubeMenu);
      setTimeout(() => preserveScroll(closeYouTubeMenu), 50);
      document.documentElement.classList.remove(SUPPRESS_MENUS_CLASS);
    }
  }

  async function quickHide(card, button) {
    if (card.hasAttribute(BUSY_ATTR)) return;

    const videoId = getVideoId(card);
    debugLog("quick hide clicked", {
      videoId,
      title: getCardTitle(card)
    });
    card.setAttribute(BUSY_ATTR, "true");
    button.dataset.state = "busy";
    button.disabled = true;

    const nativeHide = attemptNativeYouTubeHide(card).catch((error) => {
      console.warn("[yt-subscription-quick-hide]", error);
      return false;
    });

    const nativeSucceeded = await Promise.race([
      nativeHide,
      sleep(NATIVE_CONFIRM_TIMEOUT_MS + NATIVE_HIDE_TIMEOUT_MS * NATIVE_HIDE_ATTEMPTS).then(() => false)
    ]);
    debugLog("native hide result", { videoId, succeeded: nativeSucceeded });
    if (!nativeSucceeded) {
      button.dataset.state = "error";
      button.disabled = false;
      card.removeAttribute(BUSY_ATTR);
      return;
    }

    saveHiddenVideoId(videoId).catch((error) => {
      console.warn("[yt-subscription-quick-hide]", error);
    });
    debugLog("confirmed hide removed locally", { videoId });
    button.dataset.state = "done";
    removeCard(card);
  }

  function createButton(card) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = BUTTON_CLASS;
    button.title = `Hide ${getCardTitle(card)}`;
    button.setAttribute("aria-label", button.title);
    button.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"></path>
        <path d="M4 4l16 16"></path>
      </svg>
    `;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      quickHide(card, button);
    });
    return button;
  }

  function findButtonAnchor(card) {
    const lockupMenu = card.querySelector(".ytLockupMetadataViewModelMenuButton");
    if (lockupMenu?.parentElement) return lockupMenu;

    const menu = card.querySelector("ytd-menu-renderer");
    if (menu?.parentElement) return menu;

    for (const selector of ANCHOR_SELECTORS) {
      const anchor = card.querySelector(selector);
      if (anchor) return anchor;
    }
    return card;
  }

  function insertButton(card, anchor, button) {
    if (anchor.matches?.(".ytLockupMetadataViewModelMenuButton") && anchor.parentElement) {
      anchor.parentElement.classList.add("ytq-hide-anchor", MENU_ROW_CLASS);
      anchor.classList.add("ytq-hide-menu-button-anchor");
      anchor.before(button);
      return;
    }

    if (anchor.localName === "ytd-menu-renderer" && anchor.parentElement) {
      anchor.parentElement.classList.add("ytq-hide-anchor", MENU_ROW_CLASS);
      anchor.before(button);
      return;
    }

    anchor.classList.add("ytq-hide-anchor");
    anchor.append(button);
  }

  function attachButton(card) {
    if (!isSubscriptionsPage() || card.hasAttribute(PROCESSED_ATTR)) return;
    if (!card.querySelector("a[href*='/watch']")) return;

    const videoId = getVideoId(card);
    if (videoId && hiddenVideoIds.has(videoId)) {
      card.remove();
      return;
    }

    card.setAttribute(PROCESSED_ATTR, "true");
    card.classList.add("ytq-hide-card");
    const anchor = findButtonAnchor(card);
    insertButton(card, anchor, createButton(card));
  }

  function scan() {
    scanScheduled = false;
    if (!isSubscriptionsPage()) return;
    document.querySelectorAll(CARD_SELECTORS).forEach(attachButton);
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;

    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(scan, { timeout: 500 });
      return;
    }

    requestAnimationFrame(scan);
  }

  function getDiagnostics() {
    const cards = Array.from(document.querySelectorAll(CARD_SELECTORS));
    return {
      url: location.href,
      isSubscriptionsPage: isSubscriptionsPage(),
      cards: cards.length,
      preparedCards: document.querySelectorAll(`[${PROCESSED_ATTR}]`).length,
      quickHideButtons: document.querySelectorAll(`.${BUTTON_CLASS}`).length,
      cardsWithMenuButton: cards.filter(findMenuButton).length,
      hiddenVideoIds: hiddenVideoIds.size
    };
  }

  function installUrlWatcher() {
    let lastUrl = location.href;
    setInterval(() => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      setTimeout(scheduleScan, 300);
    }, 500);
  }

  async function start() {
    await Promise.all([loadHiddenVideoIds(), loadSettings()]);
    globalThis.ytQuickHideDiagnostics = getDiagnostics;
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    installSettingsWatcher();
    installUrlWatcher();
    scan();
  }

  start();
})();
