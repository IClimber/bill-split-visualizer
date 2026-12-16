/*
 * Тема: "system" (за замовчуванням, береться з налаштувань ОС), "light" або "dark".
 * Підключається в <head> без defer, щоб тема застосувалась до першого рендеру (без «мигання»).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Theme = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const STORAGE_KEY = "bill-split-theme";
  const PREFERENCES = ["system", "light", "dark"];

  function normalizePreference(value) {
    return PREFERENCES.includes(value) ? value : "system";
  }

  /** Яка тема реально буде показана. */
  function resolveTheme(preference, systemPrefersDark) {
    const p = normalizePreference(preference);
    if (p === "system") return systemPrefersDark ? "dark" : "light";
    return p;
  }

  function readPreference(storage) {
    try { return normalizePreference(storage && storage.getItem(STORAGE_KEY)); } catch { return "system"; }
  }

  function savePreference(storage, preference) {
    const p = normalizePreference(preference);
    try {
      if (p === "system") storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, p);
    } catch { /* localStorage недоступний (приватний режим тощо) — просто не зберігаємо */ }
    return p;
  }

  const api = { STORAGE_KEY, PREFERENCES, normalizePreference, resolveTheme, readPreference, savePreference };

  if (typeof document !== "undefined" && typeof window !== "undefined") {
    const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const html = document.documentElement;
    let preference = readPreference(window.localStorage);

    const apply = () => {
      html.dataset.themePreference = preference;
      html.dataset.theme = resolveTheme(preference, media ? media.matches : false);
      document.querySelectorAll("[data-theme-option]").forEach(btn => {
        btn.setAttribute("aria-pressed", String(btn.dataset.themeOption === preference));
      });
    };

    api.getPreference = () => preference;
    api.setPreference = value => {
      preference = savePreference(window.localStorage, value);
      apply();
    };

    apply();
    // Під час друку Chrome тимчасово каже, що системна тема світла, — у «Авто» сайт мигнув би світлим.
    // Тож поки друкуємо, системну тему не слухаємо, а після — беремо таку, як є насправді.
    let printing = false;
    window.addEventListener("beforeprint", () => { printing = true; });
    window.addEventListener("afterprint", () => { printing = false; apply(); });
    if (media) {
      const onChange = () => { if (preference === "system" && !printing) apply(); };
      if (media.addEventListener) media.addEventListener("change", onChange);
      else if (media.addListener) media.addListener(onChange);
    }
    document.addEventListener("DOMContentLoaded", () => {
      apply();
      document.addEventListener("click", e => {
        const btn = e.target.closest("[data-theme-option]");
        if (btn) api.setPreference(btn.dataset.themeOption);
      });
    });
  }

  return api;
});
