(() => {
  const HIDE_PAID_PROMOTION_KEY = "hidePaidPromotionOverlay";
  const checkbox = document.querySelector("#hide-paid-promotion");
  const status = document.querySelector("#status");
  let statusTimer = null;

  function showStatus(message) {
    status.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      status.textContent = "";
    }, 1600);
  }

  async function loadOptions() {
    const values = await chrome.storage.local.get({ [HIDE_PAID_PROMOTION_KEY]: true });
    checkbox.checked = values[HIDE_PAID_PROMOTION_KEY] !== false;
  }

  async function saveOptions() {
    await chrome.storage.local.set({ [HIDE_PAID_PROMOTION_KEY]: checkbox.checked });
    showStatus("Saved");
  }

  checkbox.addEventListener("change", () => {
    saveOptions().catch((error) => {
      console.warn("[yt-subscription-quick-hide]", error);
      showStatus("Could not save");
    });
  });

  loadOptions().catch((error) => {
    console.warn("[yt-subscription-quick-hide]", error);
    showStatus("Could not load options");
  });
})();
