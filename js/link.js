/*
 * Увесь стан (назва групи, учасники й транзакції) ↔ короткий рядок для адреси сторінки (#…), без DOM.
 *
 * Текстовий формат: рядки через \n, поля через \t. Учасник — його номер у списку (base36: 0–9, a–z;
 * якщо учасників понад 36 — по два символи). Суми — у гривнях без зайвих нулів: 300, 45.5, 250.05.
 *   1-й рядок: назва групи (може бути порожнім).
 *   2-й рядок: імена учасників.
 *   3-й рядок: спільні бюджети — номери членів підряд, бюджети через \t («12» — 2-й і 3-й учасники).
 *   Далі по рядку на транзакцію:
 *     витрата порівну:  назва \t платник \t сума [\t хто ділить]  (без «хто ділить» — лише сам платник);
 *                       частки відтворює L.splitEvenly, тож вони не записуються;
 *     витрата частками: назва \t платник \t частка,частка,… \t хто ділить   (кома — ознака часток);
 *     повернення:       назва \t від>кому \t сума.
 * Далі: UTF-8 → deflate-raw (CompressionStream браузера) → base64url; попереду — версія формату.
 * Версії: 2 — як описано; 1 (старі посилання) — те саме без рядка з назвою групи.
 */
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const api = factory(isNode ? require("./logic.js") : root.BillSplitLogic);
  if (isNode) module.exports = api;
  else root.BillSplitLink = api;
})(typeof self !== "undefined" ? self : this, function (L) {
  "use strict";

  const VERSION = "2";
  const BROKEN = "Посилання пошкоджене або неповне.";

  function broken() {
    throw new Error(BROKEN);
  }

  /** Скільки символів на номер учасника: до 36 учасників — один (0–9, a–z), далі — два. */
  const indexWidth = count => (count <= 36 ? 1 : 2);

  /** Сума в копійках → коротко: 30000 → "300", 4550 → "45.5", 25005 → "250.05". */
  const amountText = cents => L.formatMoney(cents).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");

  function parseAmount(text) {
    if (!/^\d+(\.\d{1,2})?$/.test(text)) broken();
    return L.toCents(text);
  }

  /** Назва без роздільників формату: табуляція й переноси стають пробілом. */
  const cleanTitle = title => String(title || "").replace(/[\t\r\n]+/g, " ");

  function encodeState(groupName, users, transactions) {
    const width = indexWidth(users.length);
    const index = Object.fromEntries(users.map((u, i) => [u.id, i.toString(36).padStart(width, "0")]));
    const budgets = {};
    for (const u of users) if (u.budget) (budgets[u.budget] ||= []).push(index[u.id]);
    return [
      L.normalizeGroupName(groupName),
      users.map(u => L.normalizeName(u.name)).join("\t"),
      Object.values(budgets).filter(g => g.length > 1).map(g => g.join("")).join("\t"),
      ...transactions.map(t => transactionLine(t, users, index)),
    ].join("\n");
  }

  function transactionLine(t, users, index) {
    const title = cleanTitle(t.title);
    if (t.type === "repayment") return [title, `${index[t.from]}>${index[t.to]}`, amountText(t.amount)].join("\t");
    const ids = users.map(u => u.id).filter(id => Object.prototype.hasOwnProperty.call(t.shares, id));
    const who = ids.map(id => index[id]).join("");
    const even = L.splitEvenly(t.amount, ids);
    if (ids.every(id => even[id] === t.shares[id])) {
      return [title, index[t.payer], amountText(t.amount), ...(who === index[t.payer] ? [] : [who])].join("\t");
    }
    return [title, index[t.payer], ids.map(id => amountText(t.shares[id])).join(","), who].join("\t");
  }

  /** Номери учасників підряд ("013") → їхні id; кожен номер — лише раз. */
  function idsAt(codes, users) {
    const width = indexWidth(users.length);
    if (!codes || codes.length % width) broken();
    const ids = [];
    for (let i = 0; i < codes.length; i += width) {
      const code = codes.slice(i, i + width);
      const n = /^[0-9a-z]+$/.test(code) ? parseInt(code, 36) : NaN;
      if (!(n < users.length) || ids.includes(users[n].id)) broken();
      ids.push(users[n].id);
    }
    return ids;
  }

  /** Рівно один учасник (платник, від кого, кому). */
  function idAt(code, users) {
    const ids = idsAt(code, users);
    if (ids.length !== 1) broken();
    return ids[0];
  }

  /** Текст формату → { groupName, users, transactions }; newId() дає id новим учасникам і бюджетам. Кидає Error(BROKEN). */
  function decodeState(text, newId) {
    const [groupName, names, budgets = "", ...lines] = String(text).split("\n");
    if (names === undefined) broken();
    const users = [];
    for (const name of names.split("\t")) {
      if (L.validateUserName(name, users)) broken();
      users.push({ id: newId(), name: L.normalizeName(name) });
    }
    for (const codes of budgets ? budgets.split("\t") : []) {
      const members = idsAt(codes, users).map(id => users.find(u => u.id === id));
      if (members.length < 2 || members.some(u => u.budget)) broken();
      const budget = newId();
      for (const u of members) u.budget = budget;
    }
    return { groupName: L.normalizeGroupName(groupName), users, transactions: lines.map(line => parseTransaction(line.split("\t"), users)) };
  }

  function parseTransaction([title, who, amount, sharedBy, ...extra], users) {
    if (amount === undefined || extra.length) broken();
    try {
      if (who.includes(">")) {
        const [from, to, ...rest] = who.split(">");
        if (sharedBy !== undefined || rest.length) broken();
        return L.createRepayment({ from: idAt(from, users), to: idAt(to, users), amount: parseAmount(amount), title });
      }
      const payer = idAt(who, users);
      const ids = sharedBy === undefined ? [payer] : idsAt(sharedBy, users);
      let shares;
      if (amount.includes(",")) {
        const values = amount.split(",").map(parseAmount);
        if (sharedBy === undefined || values.length !== ids.length) broken();
        shares = Object.fromEntries(ids.map((id, i) => [id, values[i]]));
      } else {
        shares = L.splitEvenly(parseAmount(amount), ids);
      }
      return L.createExpense({ payer, amount: L.sumShares(shares), shares, title });
    } catch (err) {
      if (err instanceof L.ValidationError) broken();
      throw err;
    }
  }

  function toBase64Url(bytes) {
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(text) {
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  }

  /** Стан → рядок для адреси (без «#»): версія + base64url(deflate-raw(UTF-8 тексту формату)). */
  async function packState(groupName, users, transactions) {
    const stream = new Blob([encodeState(groupName, users, transactions)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return VERSION + toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()));
  }

  /** Рядок з адреси (без «#») → { groupName, users, transactions }. Кидає Error(BROKEN), якщо його не розібрати. */
  async function unpackState(packed, newId) {
    const version = packed[0];
    if ((version !== VERSION && version !== "1") || !/^[A-Za-z0-9_-]+$/.test(packed.slice(1))) broken();
    let text;
    try {
      const stream = new Blob([fromBase64Url(packed.slice(1))]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      text = new TextDecoder("utf-8", { fatal: true }).decode(await new Response(stream).arrayBuffer());
    } catch {
      broken();
    }
    // версія 1 — без рядка назви групи: додаємо порожній
    return decodeState(version === "1" ? `\n${text}` : text, newId);
  }

  return { encodeState, decodeState, packState, unpackState };
});
