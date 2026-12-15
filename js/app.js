/* UI: робота з DOM. Уся математика й валідація — у js/logic.js (window.BillSplitLogic). */
(() => {
  "use strict";
  const L = window.BillSplitLogic;
  const { formatMoney: money, escapeHtml } = L;
  const $ = id => document.getElementById(id);

  // ---------- Стан ----------
  // users — єдине джерело даних про учасників. Транзакції й частки зберігають лише id,
  // тож перейменування чи видалення учасника не потребує правок в інших місцях.
  let stage = "setup";   // "setup" — додаємо учасників; "main" — транзакції й розрахунок (та сама сторінка, інший вміст)
  let users = [];        // [{ id, name }]
  let transactions = []; // суми в копійках
  // Чернетка часток поточної витрати (за замовчуванням увімкнені всі учасники):
  let excluded = new Set(); // id учасників, вимкнених з цієї витрати
  let shareText = {};       // { userId: "12.50" } — текст у полі частки, як його ввів користувач
  let manual = new Set();   // id учасників, чию частку змінили вручну: при перерозподілі вона лишається

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

  // ---------- Спільні шматки розмітки ----------
  /** Ім’я учасника за id, уже екрановане. Усі імена потрапляють у HTML тільки через цю функцію. */
  const nameHtml = id => escapeHtml(users.find(u => u.id === id)?.name ?? "Невідомий учасник");
  const titleHtml = t => escapeHtml(t.title || "Без назви");
  const listHtml = (items, render, empty) => (items.length ? items.map(render).join("") : empty);
  const TYPE_LABELS = { expense: "Витрата", repayment: "Повернення" };

  /** Кнопка видалення з хрестиком — одна для всіх списків. attrs — data-атрибут з id, label — для скрінрідера (уже екранований). */
  const deleteButtonHtml = (attrs, label) =>
    `<button type="button" class="danger" ${attrs} title="Видалити" aria-label="${label}">` +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';

  /** «Юра оплатив 100.00 (Юра 50.00, Вова 50.00)» / «Вова повернув 20.00 учаснику Юра». */
  function describe(t) {
    if (t.type === "repayment") return `${nameHtml(t.from)} повернув ${money(t.amount)} учаснику ${nameHtml(t.to)}`;
    const shares = Object.entries(t.shares).map(([id, cents]) => `${nameHtml(id)} ${money(cents)}`).join(", ");
    return `${nameHtml(t.payer)} оплатив ${money(t.amount)} (${shares})`;
  }

  /** Рядки «учасник — сума» для кожного учасника (напр. скільки витратив). */
  function amountsHtml(values) {
    return users.map(u => `<li><span>${nameHtml(u.id)}</span><b>${money(values[u.id] || 0)}</b></li>`).join("");
  }

  // ---------- Рендер ----------
  /** Значення вибраної кнопки-радіо в групі (.choice-group): «Тип», «Хто оплатив», «Від кого», «Кому». */
  const checkedValue = groupId => $(groupId).querySelector("input:checked")?.value || "";
  const selectedPayer = () => checkedValue("payer");
  const isExpense = () => checkedValue("type") === "expense";

  /** Групи кнопок-радіо, де вибирають одного учасника. */
  const USER_RADIO_GROUPS = ["payer", "fromUser", "toUser"];

  function renderUsers() {
    $("usersList").innerHTML = listHtml(users,
      u => `<li><span>${nameHtml(u.id)}</span>${deleteButtonHtml(`data-user="${u.id}"`, `Видалити ${nameHtml(u.id)}`)}</li>`,
      '<li class="empty">Додайте першого учасника.</li>');
    USER_RADIO_GROUPS.forEach(renderUserRadios);
  }

  /** Кнопки-радіо з усіх учасників у групі groupId; вибір зберігається між перемальовуваннями. */
  function renderUserRadios(groupId) {
    const selected = checkedValue(groupId);
    $(groupId).innerHTML = listHtml(users,
      u => `<label class="choice"><input type="radio" name="${groupId}" value="${u.id}"${u.id === selected ? " checked" : ""}><span>${nameHtml(u.id)}</span></label>`,
      '<span class="muted">Спочатку додайте учасників.</span>');
  }

  // ---------- Частки витрати ----------
  /** Сума з поля «Сума» в копійках; null — поле порожнє (тоді сума витрати = сума часток). */
  const enteredAmount = () => ($("amount").value === "" ? null : L.toCents($("amount").value));
  const includedIds = () => users.filter(u => !excluded.has(u.id)).map(u => u.id);

  /** Частки увімкнених учасників у копійках; порожні поля не враховуються (0 — враховується). */
  function draftShares() {
    const shares = {};
    for (const id of includedIds()) {
      const cents = L.toCents(shareText[id] ?? "");
      if (L.isValidAmount(cents)) shares[id] = cents; // порожнє поле — частку не вказано; «0» — вказано нуль
    }
    return shares;
  }

  /** Якщо сума введена — ручні частки лишаються, решта ділиться порівну між іншими увімкненими (splitRemainder). */
  function splitEnteredAmount() {
    const amount = enteredAmount();
    if (!L.isValidAmount(amount)) return;
    const shares = draftShares();
    // ручну частку з недописаним значенням (напр. «.») рахуємо як 0, але не перезаписуємо
    const fixed = Object.fromEntries(includedIds().filter(id => manual.has(id)).map(id => [id, shares[id] ?? 0]));
    for (const [id, cents] of Object.entries(L.splitRemainder(amount, includedIds(), fixed))) {
      if (!manual.has(id)) shareText[id] = money(cents);
    }
  }

  /** Оновити значення в полях часток без перемальовування рядків — щоб не збити фокус у полі, яке зараз редагують. */
  function syncShareInputs({ includeFocused = false } = {}) {
    document.querySelectorAll("[data-share]").forEach(input => {
      if (includeFocused || input !== document.activeElement) input.value = shareText[input.dataset.share] ?? "";
    });
  }

  function renderShares() {
    $("sharesList").innerHTML = listHtml(users, u => {
      const on = !excluded.has(u.id);
      return `<li class="share-row"><label class="choice"><input type="checkbox" data-share-toggle="${u.id}"${on ? " checked" : ""}><span>${nameHtml(u.id)}</span></label>` +
        `<input data-amount data-share="${u.id}" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Частка: ${nameHtml(u.id)}" value="${escapeHtml(shareText[u.id] ?? "")}"${on ? "" : " disabled"}></li>`;
    }, '<li class="empty">Спочатку додайте учасників.</li>');
    renderShareTotal();
  }

  /** Підсумок під частками; без перемальовування рядків, щоб не збивати фокус у полі частки. */
  function renderShareTotal() {
    const shares = draftShares(), entered = enteredAmount(), sum = money(L.sumShares(shares));
    // Порожнє поле «Сума» показує суму, пораховану з часток
    $("amount").placeholder = isExpense() && entered === null && L.sumShares(shares) > 0 ? `${sum} (з часток)` : "0.00";
    if (!L.isValidAmount(entered)) { $("shareTotal").textContent = `Сума з часток: ${sum}`; return; }
    const rest = L.remainingToSplit(entered, shares);
    $("shareTotal").textContent = `Розподілено: ${sum} з ${money(entered)}` +
      (rest > 0 ? ` · залишилось ${money(rest)}` : rest < 0 ? ` · більше за суму на ${money(-rest)}` : " ✓");
  }

  function renderTransactions() {
    $("transactionsList").innerHTML = listHtml(transactions, (t, i) => `
      <li><span><span class="badge ${t.type}">${TYPE_LABELS[t.type]}</span>
        <b>#${i + 1} ${titleHtml(t)}</b><br><span class="muted">${describe(t)}</span></span>
        ${deleteButtonHtml(`data-transaction="${i}"`, `Видалити транзакцію #${i + 1}`)}</li>`,
      '<li class="empty">Транзакцій ще немає.</li>');
  }

  /** Показує вміст поточного кроку: список учасників або транзакції. */
  function renderStage() {
    $("setup").hidden = stage !== "setup";
    $("main").hidden = stage !== "main";
    const startError = L.validateStart(users);
    $("start").disabled = Boolean(startError);
    $("start").textContent = transactions.length ? "Продовжити" : "Почати";
    $("startHint").textContent = startError || "";
    $("groupMembers").innerHTML = users.map(u => nameHtml(u.id)).join(", ");
  }

  /** Після будь-якої зміни учасників або транзакцій: перемалювати все, зокрема перерахувати результат. */
  function update() {
    renderStage(); renderUsers(); renderShares(); renderTransactions(); renderSettlement();
  }

  // ---------- Помилки валідації біля полів ----------
  // Поле має data-field="<ключ>" (ключі ті самі, що в ValidationError.errors з logic.js),
  // а текст помилки — у <p id="<ключ>Error">. Помилка підсвічує поле (aria-invalid) і зникає, щойно поле змінили.
  const TRANSACTION_FIELDS = ["amount", "payer", "shares", "from", "to"];
  const SETUP_FIELDS = ["userName", "users"];

  function setError(key, message) {
    const field = document.querySelector(`[data-field="${key}"]`), box = $(`${key}Error`);
    if (message) field.setAttribute("aria-invalid", "true"); else field.removeAttribute("aria-invalid");
    box.textContent = message || "";
    box.hidden = !message;
  }

  /** Показує помилки для keys: для ключів, яких немає в errors, помилку прибирає. */
  const showErrors = (keys, errors = {}) => keys.forEach(key => setError(key, errors[key]));

  const clearOwnError = e => {
    const key = e.target.closest("[data-field]")?.dataset.field;
    if (key) setError(key, "");
  };
  document.addEventListener("input", clearOwnError);
  document.addEventListener("change", clearOwnError);

  function resetTransactionForm() {
    excluded = new Set(); shareText = {}; manual = new Set();
    showErrors(TRANSACTION_FIELDS);
    // «Хто оплатив» лишається вибраним для наступної транзакції; скидаються лише «Від кого» / «Кому».
    ["fromUser", "toUser"].forEach(id => $(id).querySelectorAll("input").forEach(r => { r.checked = false; }));
    ["title", "amount"].forEach(id => { $(id).value = ""; });
  }

  // ---------- Учасники ----------
  $("userForm").addEventListener("submit", e => {
    e.preventDefault();
    const error = L.validateUserName($("userName").value, users);
    showErrors(SETUP_FIELDS, { userName: error });
    if (error) return;
    users.push({ id: uid(), name: L.normalizeName($("userName").value) });
    $("userName").value = "";
    splitEnteredAmount(); // новий учасник одразу бере участь у поділі
    update();
  });

  $("usersList").addEventListener("click", e => {
    const id = e.target.closest("[data-user]")?.dataset.user;
    if (!id) return;
    const blocked = L.isUserInvolved(id, transactions);
    showErrors(SETUP_FIELDS, blocked ? { users: `${users.find(u => u.id === id).name} бере участь у транзакціях — спочатку видаліть їх.` } : {});
    if (blocked) return;
    users = users.filter(u => u.id !== id);
    excluded.delete(id); manual.delete(id); delete shareText[id];
    splitEnteredAmount();
    update();
  });

  $("start").addEventListener("click", () => {
    if (L.validateStart(users)) return;
    showErrors(SETUP_FIELDS);
    stage = "main";
    update();
  });

  // Повернення до списку учасників у процесі: транзакції лишаються. Видалити можна лише
  // учасника без транзакцій (перевірка isUserInvolved вище).
  $("editUsers").addEventListener("click", () => {
    stage = "setup";
    update();
    $("userName").focus();
  });

  // ---------- Форма транзакції ----------
  // Поля сум (data-amount): тільки цифри й один роздільник. Фаза capture — щоб інші
  // обробники input (напр. «залишилось розподілити») вже бачили очищене значення.
  document.addEventListener("input", e => {
    if (!e.target.matches("[data-amount]")) return;
    const clean = L.sanitizeAmountInput(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  }, true);

  $("type").addEventListener("change", () => {
    $("expenseFields").hidden = !isExpense();
    $("repaymentFields").hidden = isExpense();
    showErrors(TRANSACTION_FIELDS); // помилки іншого типу транзакції вже неактуальні
    renderShareTotal();
  });

  // Частки — лише чернетка форми: тут не потрібен update(), результат розрахунку лишається актуальним.
  $("amount").addEventListener("input", () => {
    splitEnteredAmount();
    renderShares();
    setError("shares", ""); // частки щойно перераховано із суми
  });

  $("sharesList").addEventListener("change", e => {
    // Вийшли з поля частки: показати актуальні значення (напр. очищене поле знову отримує автоматичну частку).
    if (e.target.dataset.share) { syncShareInputs({ includeFocused: true }); return; }
    const id = e.target.dataset.shareToggle;
    if (!id) return;
    manual.delete(id); // увімкнений знову — знову бере рівну частку залишку
    if (e.target.checked) excluded.delete(id);
    else { excluded.add(id); delete shareText[id]; }
    splitEnteredAmount(); // сума перерозподіляється між тими, хто лишився
    renderShares();
  });

  $("sharesList").addEventListener("input", e => {
    const id = e.target.dataset.share;
    if (!id) return;
    shareText[id] = e.target.value;
    // Змінена вручну частка фіксується; очищене поле знову стає автоматичним.
    if (e.target.value === "") manual.delete(id); else manual.add(id);
    splitEnteredAmount(); // решта суми — між тими, кого вручну не змінювали
    syncShareInputs();
    renderShareTotal();
  });

  $("transactionForm").addEventListener("submit", e => {
    e.preventDefault();
    const title = $("title").value, shares = draftShares();
    try {
      transactions.push(isExpense()
        ? L.createExpense({ payer: selectedPayer(), amount: L.resolveExpenseAmount(enteredAmount(), shares), shares, title })
        : L.createRepayment({ from: checkedValue("fromUser"), to: checkedValue("toUser"), amount: L.toCents($("amount").value), title }));
    } catch (err) {
      if (!(err instanceof L.ValidationError)) throw err;
      return showErrors(TRANSACTION_FIELDS, err.errors);
    }
    resetTransactionForm();
    update();
    $("title").focus(); // одразу можна вводити наступну транзакцію
  });

  $("transactionsList").addEventListener("click", e => {
    const i = e.target.closest("[data-transaction]")?.dataset.transaction;
    if (i === undefined) return;
    transactions.splice(Number(i), 1);
    update();
  });

  // ---------- Розрахунок (автоматично, з кожним update()) ----------
  /** Блок «Кроки погашення»: остаточні кроки за кінцевим балансом і скільки витратив кожен.
   *  Показується завжди: без транзакцій — «Ніхто нікому не винен» і нулі у витратах. */
  function renderSettlement() {
    const { balance, spent } = L.calculate(transactions);
    $("finalSteps").innerHTML = listHtml(L.settle(balance),
      s => `<li>${nameHtml(s.from)} → ${nameHtml(s.to)}: <b>${money(s.amount)}</b></li>`,
      '<li class="muted">Ніхто нікому не винен.</li>');
    $("spentList").innerHTML = amountsHtml(spent);
  }

  $("clearAll").addEventListener("click", () => {
    if (!confirm("Видалити всіх учасників і транзакції?")) return;
    users = []; transactions = [];
    resetTransactionForm();
    stage = "setup";
    update();
    $("userName").focus();
  });

  update();
})();
