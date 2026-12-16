/*
 * Чиста логіка розрахунку боргів (без DOM).
 * Усі суми всередині зберігаються в копійках (цілі числа), щоб уникнути
 * похибок типу 0.1 + 0.2 = 0.30000000000000004.
 * Працює як звичайний <script> у браузері (window.BillSplitLogic) і як модуль Node (для тестів).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BillSplitLogic = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Перетворює суму (12.34 або "12.34") у копійки (1234). Повертає NaN для некоректних значень. */
  function toCents(value) {
    const n = typeof value === "string" ? Number(value.replace(",", ".").trim()) : Number(value);
    if (value === "" || value === null || !Number.isFinite(n)) return NaN;
    return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7);
  }

  /** Єдине правило коректної суми: невід’ємне ціле число копійок (0 — теж сума; порожнє поле / NaN — ні). */
  function isValidAmount(cents) {
    return Number.isInteger(cents) && cents >= 0;
  }

  /**
   * Очищає те, що користувач вводить у поле суми: лишає тільки цифри й один роздільник
   * (кома стає крапкою), не більше 2 знаків після нього. "12,5грн" → "12.5".
   */
  function sanitizeAmountInput(text) {
    const [whole, ...rest] = String(text).replace(/,/g, ".").replace(/[^\d.]/g, "").split(".");
    return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
  }

  /** Форматує копійки як "12.34" / "-5.00". */
  function formatMoney(cents) {
    const sign = cents < 0 ? "-" : "";
    const abs = Math.abs(Math.round(cents));
    return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  }

  /** Копійки як "8 654.98": два знаки після крапки, тисячі через вузький нерозривний пробіл.
   *  Спільна основа: сайт і PDF мають кожен свою функцію формату сум, і обидві поки що викликають цю. */
  function formatMoneySpaced(cents) {
    const sign = cents < 0 ? "-" : "";
    const abs = Math.abs(Math.round(cents));
    const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, "\u202f");
    return `${sign}${whole}.${String(abs % 100).padStart(2, "0")}`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function sumShares(shares) {
    return Object.values(shares).reduce((s, v) => s + v, 0);
  }

  function normalizeName(name) {
    return String(name).trim().replace(/\s+/g, " ");
  }

  /** Назва групи (необов’язкова): без зайвих пробілів, табуляцій і переносів; порожня — "". */
  function normalizeGroupName(name) {
    return normalizeName(name ?? "");
  }

  /** Перевіряє, чи можна додати учасника. Повертає текст помилки або null. */
  function validateUserName(name, users) {
    const clean = normalizeName(name);
    if (!clean) return "Введіть ім’я учасника.";
    if (users.some(u => u.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) return "Учасник з таким ім’ям уже існує.";
    return null;
  }

  /** Скільки суми витрати ще не розподілено між частками (від’ємне — розподілено забагато). */
  function remainingToSplit(amount, shares) {
    return amount - sumShares(shares);
  }

  /** Ділить суму порівну між ids. Зайві копійки (залишок від ділення) — по одній першим за порядком. */
  function splitEvenly(amount, ids) {
    const base = Math.floor(amount / ids.length), extra = amount - base * ids.length;
    return Object.fromEntries(ids.map((id, i) => [id, base + (i < extra ? 1 : 0)]));
  }

  /** Частки для ids: ручні (fixed) лишаються як є, решта суми ділиться порівну між іншими (splitEvenly).
   *  Якщо ручні частки забрали всю суму або більше — іншим по 0. Ручні частки не з ids ігноруються. */
  function splitRemainder(amount, ids, fixed) {
    const manual = ids.filter(id => Object.prototype.hasOwnProperty.call(fixed, id));
    const auto = ids.filter(id => !manual.includes(id));
    const rest = Math.max(0, amount - manual.reduce((sum, id) => sum + fixed[id], 0));
    const split = auto.length ? splitEvenly(rest, auto) : {};
    return Object.fromEntries(ids.map(id => [id, manual.includes(id) ? fixed[id] : split[id]]));
  }
  /** Для редагування збереженої витрати: які частки вважати ручними, щоб splitRemainder(amount, ids, ручні)
   *  відтворив shares. Автоматичною беремо найбільшу групу часток, що відрізняються не більше ніж на 1 копійку
   *  (за рівності — групу з меншою часткою); якщо так не відтворити — кожну частку перебираємо поодинці. */
  function findManualShares(amount, ids, shares) {
    const same = (a, b) => ids.every(id => a[id] === b[id]);
    let best = null;
    for (const v of [...new Set(ids.map(id => shares[id]))].sort((a, b) => a - b)) {
      const auto = ids.filter(id => shares[id] === v || shares[id] === v + 1);
      const manual = ids.filter(id => !auto.includes(id));
      const fixed = Object.fromEntries(manual.map(id => [id, shares[id]]));
      if ((!best || auto.length > ids.length - best.length) && same(splitRemainder(amount, ids, fixed), shares)) best = manual;
    }
    return best ?? ids.slice(1); // запасний варіант: автоматична лише перша частка — решта суми завжди дорівнює їй
  }


  /** Сума витрати: введена користувачем, а якщо поле порожнє (null) — сума часток. */
  function resolveExpenseAmount(entered, shares) {
    return entered === null ? sumShares(shares) : entered;
  }

  /** Чи можна перейти від списку учасників до транзакцій. Повертає текст помилки або null. */
  function validateStart(users) {
    return users.length >= 2 ? null : "Додайте щонайменше двох учасників.";
  }

  /** Помилка валідації з текстом для кожного поля: errors = { payer: "...", amount: "..." }. */
  class ValidationError extends Error {
    constructor(errors) {
      super(Object.values(errors).join(" "));
      this.name = "ValidationError";
      this.errors = errors;
    }
  }

  const throwIfAny = errors => { if (Object.keys(errors).length) throw new ValidationError(errors); };

  /** Створює транзакцію-витрату або кидає ValidationError. Частки мають дорівнювати сумі. */
  function createExpense({ payer, amount, shares, title = "" }) {
    const entries = Object.entries(shares || {}), errors = {};
    if (!payer) errors.payer = "Оберіть, хто оплатив.";
    if (!entries.length) errors.shares = "Вкажіть частку хоча б одного учасника.";
    else if (!entries.every(([, v]) => isValidAmount(v))) errors.shares = "Частки не можуть бути від’ємними.";
    else if (!isValidAmount(amount)) errors.amount = "Введіть суму.";
    else if (remainingToSplit(amount, shares) !== 0) {
      errors.shares = `Частки разом (${formatMoneySpaced(sumShares(shares))}) мають дорівнювати сумі витрати (${formatMoneySpaced(amount)}).`;
    }
    throwIfAny(errors);
    return { type: "expense", payer, shares: { ...shares }, amount, title: String(title).trim() };
  }

  /** Створює транзакцію-повернення боргу або кидає ValidationError. */
  function createRepayment({ from, to, amount, title = "" }) {
    const errors = {};
    if (!from) errors.from = "Оберіть, хто повертає.";
    if (!to) errors.to = "Оберіть, кому повертають.";
    else if (to === from) errors.to = "Оберіть іншого учасника, ніж «Від кого».";
    if (!isValidAmount(amount)) errors.amount = "Введіть суму.";
    throwIfAny(errors);
    return { type: "repayment", from, to, amount, title: String(title).trim() };
  }

  /**
   * Застосовує транзакцію до балансу і повертає НОВИЙ баланс.
   * Додатний баланс — учаснику винні; від’ємний — учасник винен.
   */
  function applyTransaction(balance, t) {
    const next = { ...balance };
    const add = (id, v) => { next[id] = (next[id] || 0) + v; };
    if (t.type === "expense") {
      for (const [id, share] of Object.entries(t.shares)) add(id, -share);
      add(t.payer, t.amount);
    } else if (t.type === "repayment") {
      add(t.from, t.amount);
      add(t.to, -t.amount);
    } else {
      throw new Error(`Невідомий тип транзакції: ${t.type}`);
    }
    return next;
  }

  /**
   * Мінімізує кількість переказів жадібно: найбільший боржник платить найбільшому кредитору.
   * Повертає масив кроків { from, to, amount } (amount у копійках).
   */
  function settle(balance) {
    const byAmountDesc = (a, b) => b.amount - a.amount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const debtors = Object.entries(balance).filter(([, v]) => v < 0).map(([id, v]) => ({ id, amount: -v })).sort(byAmountDesc);
    const creditors = Object.entries(balance).filter(([, v]) => v > 0).map(([id, v]) => ({ id, amount: v })).sort(byAmountDesc);
    const steps = [];
    let i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
      const d = debtors[i], c = creditors[j], pay = Math.min(d.amount, c.amount);
      steps.push({ from: d.id, to: c.id, amount: pay });
      d.amount -= pay; c.amount -= pay;
      if (d.amount === 0) i++;
      if (c.amount === 0) j++;
    }
    return steps;
  }

  /** Спільний бюджет (пара, сім’я): баланси членів групи додаються, і в settle група — один учасник.
   *  groups — масиви id (по 2+). Ключ групи — id її першого члена; members — { ключ: [id членів] }. */
  function mergeBudgets(balance, groups) {
    const keyOf = {}, members = {};
    for (const g of groups) { members[g[0]] = [...g]; for (const id of g) keyOf[id] = g[0]; }
    const merged = {};
    for (const g of groups) merged[g[0]] = 0;
    for (const [id, cents] of Object.entries(balance)) {
      const key = keyOf[id] ?? id;
      merged[key] = (merged[key] || 0) + cents;
    }
    return { balance: merged, members };
  }

  /** Розрахунок за всіма транзакціями: кінцевий баланс і скільки кожен витратив (сума його часток у витратах). */
  function calculate(transactions) {
    let balance = {};
    const spent = {};
    for (const t of transactions) {
      balance = applyTransaction(balance, t);
      if (t.type === "expense") {
        for (const [id, share] of Object.entries(t.shares)) spent[id] = (spent[id] || 0) + share;
      }
    }
    return { balance, spent };
  }

  /** Чи бере учасник участь хоча б в одній транзакції. */
  function isUserInvolved(id, transactions) {
    return transactions.some(t => t.payer === id || t.from === id || t.to === id || Object.prototype.hasOwnProperty.call(t.shares || {}, id));
  }

  /** Фільтр списку транзакцій: people — id учасників (порожньо — показати все); role: "any" | "paid" | "share".
   *  «Платив» — хто оплатив витрату або повернув борг; «має частку» — є в частках витрати або отримав повернення. */
  function matchesFilter(t, { people, role }) {
    if (!people.length) return true;
    const paid = id => (t.type === "repayment" ? t.from : t.payer) === id;
    const share = id => (t.type === "repayment" ? t.to === id : Object.prototype.hasOwnProperty.call(t.shares, id));
    return people.some(id => (role !== "share" && paid(id)) || (role !== "paid" && share(id)));
  }

  return {
    toCents, isValidAmount, sanitizeAmountInput, formatMoney, formatMoneySpaced, escapeHtml,
    sumShares, remainingToSplit, splitEvenly, splitRemainder, findManualShares, resolveExpenseAmount,
    normalizeName, normalizeGroupName, validateUserName, validateStart, ValidationError,
    createExpense, createRepayment, applyTransaction, settle, calculate, mergeBudgets, isUserInvolved, matchesFilter,
  };
});
