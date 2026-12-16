/* UI: робота з DOM. Уся математика й валідація — у js/logic.js (window.BillSplitLogic). */
(() => {
  "use strict";
  const L = window.BillSplitLogic;
  const Link = window.BillSplitLink;
  // inputMoney — суми в полях введення («8654.98»: без пробілів, щоб поле їх прийняло)
  const { formatMoney: inputMoney, escapeHtml } = L;
  /** Формат сум на сайті. Свій, окремо від PDF (reportMoney): змінити один, не зачепивши інший. */
  function money(cents) {
    return L.formatMoneySpaced(cents);
  }
  const $ = id => document.getElementById(id);

  // ---------- Стан ----------
  // users — єдине джерело даних про учасників. Транзакції й частки зберігають лише id,
  // тож перейменування чи видалення учасника не потребує правок в інших місцях.
  let stage = "setup";   // "setup" — додаємо учасників; "main" — транзакції й розрахунок (та сама сторінка, інший вміст)
  let groupName = "";    // назва групи (необов’язкова) — як її ввели; показується через L.normalizeGroupName
  let users = [];        // [{ id, name, budget? }] — однаковий budget = спільний бюджет (пара, сім’я)
  let transactions = []; // суми в копійках
  // Чернетка часток поточної витрати (спочатку увімкнені всі; далі — як у попередній доданій витраті):
  let excluded = new Set(); // id учасників, вимкнених з цієї витрати
  let lastExcluded = new Set(); // хто був вимкнений у попередній доданій витраті — нова витрата починає з цього
  let shareText = {};       // { userId: "12.50" } — текст у полі частки, як його ввів користувач
  let manual = new Set();   // id учасників, чию частку змінили вручну: при перерозподілі вона лишається
  let budgetSelection = new Set(); // id учасників, позначених галочками для об’єднання в спільний бюджет
  let editing = null;       // індекс транзакції, яку редагують у формі; null — форма додає нову

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

  // ---------- Спільні шматки розмітки ----------
  /** Ім’я учасника за id, уже екрановане. Усі імена потрапляють у HTML тільки через цю функцію. */
  const nameHtml = id => escapeHtml(users.find(u => u.id === id)?.name ?? "Невідомий учасник");
  const titleHtml = t => escapeHtml(t.title || "Без назви");
  const listHtml = (items, render, empty) => (items.length ? items.map(render).join("") : empty);
  const TYPE_LABELS = { expense: "Витрата", repayment: "Повернення" };
  /** Значок типу транзакції: кошик — витрата, стрілка — повернення. */
  const TYPE_ICONS = {
    expense: '<path d="M6 6h15l-1.5 9h-12z"/><path d="M6 6 5 3H2"/><circle cx="9" cy="20" r="1.3"/><circle cx="18" cy="20" r="1.3"/>',
    repayment: '<path d="M4 12h14"/><path d="M13 6l6 6-6 6"/>',
  };

  /** Квадратні кнопки-значки в рядках списків: видалити (червоний хрестик), редагувати (жовтий олівець). */
  const ICON_BUTTONS = {
    delete: { cls: "danger", title: "Видалити", icon: '<path d="M6 6l12 12M18 6L6 18"/>' },
    edit: { cls: "edit", title: "Редагувати", icon: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>' },
  };
  /** attrs — data-атрибут з id, label — для скрінрідера (уже екранований). */
  const iconButtonHtml = (kind, attrs, label) => {
    const { cls, title, icon } = ICON_BUTTONS[kind];
    return `<button type="button" class="icon-button ${cls}" ${attrs} title="${title}" aria-label="${label}">` +
      `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></button>`;
  };
  const deleteButtonHtml = (attrs, label) => iconButtonHtml("delete", attrs, label);

  /** Деталі транзакції чипами: «Оплатив [Юра]» і частки «[Юра 75.00] [Вова 50.00]» / «[Іра] → [Юра]».
   *  Платник (хто повертає) — виділений чип. Сума — окремо, праворуч від назви (renderTransactions). */
  /** Ім’я учасника в «чипі» (верхня панель, транзакції); payer — виділений; inner — дописати після імені (уже HTML). */
  const chip = (id, payer = false, inner = "") => `<span class="chip${payer ? " payer" : ""}">${nameHtml(id)}${inner}</span>`;

  function describe(t) {
    if (t.type === "repayment") {
      return `<span class="tx-line">${chip(t.from, true)}<span class="muted" title="повернув">→</span>${chip(t.to)}</span>`;
    }
    const shares = Object.entries(t.shares).map(([id, cents]) => chip(id, false, ` <b>${money(cents)}</b>`)).join("");
    return `<span class="tx-line"><span class="muted">Оплатив</span>${chip(t.payer, true)}</span><span class="tx-line">${shares}</span>`;
  }

  /** Групи спільного бюджету — масиви id (по 2+) у порядку списку учасників. */
  function budgetGroups() {
    const byBudget = {};
    for (const u of users) if (u.budget) (byBudget[u.budget] ||= []).push(u.id);
    return Object.values(byBudget).filter(g => g.length > 1);
  }
  const groupOf = id => budgetGroups().find(g => g.includes(id));
  /** Учасник або спільний бюджет чипом (панель учасників, кроки погашення): пара — один обведений чип «Юра + Іра». */
  const budgetChipHtml = ids => (ids.length > 1
    ? `<span class="chip-pair">${ids.map(id => chip(id)).join('<span class="plus"> + </span>')}</span>` : chip(ids[0]));

  /** Рядки «учасник — сума» для кожного учасника (напр. скільки витратив); в останнього члена пари — підсумок спільного бюджету. */
  function amountsHtml(values) {
    return users.map(u => {
      const g = groupOf(u.id), total = g && g.at(-1) === u.id
        ? ` <span class="sub-total">спільний бюджет: ${money(g.reduce((s, id) => s + (values[id] || 0), 0))}</span>` : "";
      return `<li><span>${nameHtml(u.id)}${total}</span><b>${money(values[u.id] || 0)}</b></li>`;
    }).join("");
  }

  // ---------- Рендер ----------
  /** Значення вибраної кнопки-радіо в групі (.choice-group): «Тип», «Хто оплатив», «Від кого», «Кому». */
  const checkedValue = groupId => $(groupId).querySelector("input:checked")?.value || "";
  const selectedPayer = () => checkedValue("payer");
  const isExpense = () => checkedValue("type") === "expense";

  /** Групи кнопок-радіо, де вибирають одного учасника. */
  const USER_RADIO_GROUPS = ["payer", "fromUser", "toUser"];

  /** Список учасників: спершу пари (картка «Спільний бюджет» з «Роз’єднати»), далі решта з галочкою для об’єднання. */
  function renderUsers() {
    const groups = budgetGroups(), del = id => deleteButtonHtml(`data-user="${id}"`, `Видалити ${nameHtml(id)}`);
    const singles = users.filter(u => !groupOf(u.id));
    $("usersList").innerHTML = users.length ? groups.map(g => `<li class="pair"><div class="pair-box">
        <div class="pair-head"><span>Спільний бюджет</span><button type="button" class="secondary" data-unlink="${g[0]}">Роз’єднати</button></div>
        ${g.map(id => `<div class="pair-member"><span>${nameHtml(id)}</span>${del(id)}</div>`).join("")}</div></li>`).join("") +
      singles.map(u => `<li class="select-row"><label class="choice"><input type="checkbox" data-budget-select="${u.id}"${budgetSelection.has(u.id) ? " checked" : ""}>` +
        `<span>${nameHtml(u.id)}</span></label>${del(u.id)}</li>`).join("")
      : '<li class="empty">Додайте першого учасника.</li>';
    renderMergeBar();
    USER_RADIO_GROUPS.forEach(renderUserRadios);
    renderFilterPeople();
  }

  /** «Об’єднати» — коли позначено 2+; підказка — коли є кого об’єднувати. */
  function renderMergeBar() {
    const selected = users.filter(u => budgetSelection.has(u.id)).map(u => u.id);
    $("mergeBar").hidden = selected.length < 2;
    $("mergeSelected").innerHTML = `Вибрано: ${selected.map(nameHtml).join(", ")}`;
    $("mergeHint").hidden = selected.length >= 2 || users.filter(u => !groupOf(u.id)).length < 2;
  }

  /** Учасники у фільтрі транзакцій — кнопки-перемикачі, можна кілька; вибір зберігається між перемальовуваннями. */
  function renderFilterPeople() {
    const selected = new Set([...$("filterPeople").querySelectorAll("input:checked")].map(i => i.value));
    $("filterPeople").innerHTML = users.map(u =>
      `<label class="choice"><input type="checkbox" value="${u.id}"${selected.has(u.id) ? " checked" : ""}><span>${nameHtml(u.id)}</span></label>`).join("");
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
      if (!manual.has(id)) shareText[id] = inputMoney(cents);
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
    const on = includedIds().length;
    $("sharesAll").setAttribute("aria-checked", on === users.length ? "true" : on ? "mixed" : "false");
    $("sharesAll").title = on === users.length ? "Вимкнути всіх" : "Увімкнути всіх";
    $("sharesCount").textContent = `${on}/${users.length}`;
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
    // індекс i — позиція в усьому списку (для редагування й видалення), навіть коли частину приховано фільтром
    const shown = transactions.map((t, i) => [t, i]).filter(([t]) => L.matchesFilter(t, currentFilter()));
    $("transactionsList").innerHTML = listHtml(shown, ([t, i]) => `
      <li${i === editing ? ' class="editing"' : ""}><span class="tx">
          <span class="tx-icon ${t.type}" title="${TYPE_LABELS[t.type]}" role="img" aria-label="${TYPE_LABELS[t.type]}">
            <svg viewBox="0 0 24 24" aria-hidden="true">${TYPE_ICONS[t.type]}</svg></span>
          <span class="tx-body"><span class="tx-head"><b>${titleHtml(t)}</b><span class="tx-amount">${money(t.amount)}</span></span>
            ${describe(t)}</span></span>
        <span class="row-actions">
          ${iconButtonHtml("edit", `data-edit-transaction="${i}"`, `Редагувати транзакцію «${titleHtml(t)}»`)}
          ${deleteButtonHtml(`data-transaction="${i}"`, `Видалити транзакцію «${titleHtml(t)}»`)}</span></li>`,
      `<li class="empty">${transactions.length ? "Немає транзакцій за цим фільтром." : "Транзакцій ще немає."}</li>`);
    $("filterCount").textContent = `Показано ${shown.length} з ${transactions.length}`;
  }

  /** Назва групи: над транзакціями (поруч з учасниками) і в заголовку вкладки (з нього ж — ім’я файлу PDF). */
  function renderGroupName() {
    const name = L.normalizeGroupName(groupName);
    $("groupTitle").textContent = name;
    $("groupTitle").hidden = !name;
    document.title = name ? `${name} — Bill Split Visualizer` : "Bill Split Visualizer";
  }

  /** Показує вміст поточного кроку: список учасників або транзакції. */
  function renderStage() {
    $("setup").hidden = stage !== "setup";
    $("main").hidden = stage !== "main";
    $("copyLink").hidden = !users.length; // без учасників посилання порожнє
    $("downloadPdf").hidden = stage !== "main"; // звіт — про транзакції й розрахунок
    const startError = L.validateStart(users);
    $("start").disabled = Boolean(startError);
    $("start").textContent = transactions.length ? "Продовжити" : "Почати";
    $("startHint").textContent = startError || "";
    // пара — один обведений чип «Юра + Іра» на місці першого її члена
    $("groupMembers").innerHTML = users.map(u => {
      const g = groupOf(u.id) ?? [u.id];
      return g[0] === u.id ? budgetChipHtml(g) : "";
    }).join("");
  }

  /** Форма додає нову транзакцію або редагує вибрану (editing): заголовок, текст кнопки, «Скасувати». */
  function renderFormMode() {
    $("formTitle").textContent = editing === null ? "Нова транзакція" : "Редагування транзакції";
    $("addTransaction").textContent = editing === null ? "Додати транзакцію" : "Зберегти зміни";
    $("cancelEdit").hidden = editing === null;
  }

  /** Показати поля вибраного типу транзакції. */
  function renderType() {
    $("expenseFields").hidden = !isExpense();
    $("repaymentFields").hidden = isExpense();
  }

  /** Після будь-якої зміни учасників або транзакцій: перемалювати все, зокрема перерахувати результат. */
  function update() {
    renderStage(); renderGroupName(); renderUsers(); renderShares(); renderTransactions(); renderSettlement(); renderFormMode(); renderFilterState();
    syncLink();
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
    excluded = new Set(lastExcluded); shareText = {}; manual = new Set();
    showErrors(TRANSACTION_FIELDS);
    // «Хто оплатив» лишається вибраним для наступної транзакції; скидаються лише «Від кого» / «Кому».
    ["fromUser", "toUser"].forEach(id => $(id).querySelectorAll("input").forEach(r => { r.checked = false; }));
    ["title", "amount"].forEach(id => { $(id).value = ""; });
  }

  // ---------- Назва групи й учасники ----------
  // Назва — без кнопки «Зберегти»: береться під час введення (і одразу йде в посилання).
  $("groupName").addEventListener("input", e => {
    groupName = e.target.value;
    renderGroupName();
    syncLink();
  });
  // Enter у назві — далі до імен учасників
  $("groupName").addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); $("userName").focus(); }
  });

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

  $("usersList").addEventListener("change", e => {
    const id = e.target.dataset.budgetSelect;
    if (!id) return;
    if (e.target.checked) budgetSelection.add(id); else budgetSelection.delete(id);
    renderMergeBar();
  });

  $("mergeBudget").addEventListener("click", () => {
    const budget = uid();
    users = users.map(u => (budgetSelection.has(u.id) ? { ...u, budget } : u));
    budgetSelection = new Set();
    update();
  });

  $("usersList").addEventListener("click", e => {
    const unlink = e.target.closest("[data-unlink]")?.dataset.unlink;
    if (unlink) {
      const budget = users.find(u => u.id === unlink).budget;
      users = users.map(u => (u.budget === budget ? { id: u.id, name: u.name } : u));
      return update();
    }
    const id = e.target.closest("[data-user]")?.dataset.user;
    if (!id) return;
    const blocked = L.isUserInvolved(id, transactions);
    showErrors(SETUP_FIELDS, blocked ? { users: `${users.find(u => u.id === id).name} бере участь у транзакціях — спочатку видаліть їх.` } : {});
    if (blocked) return;
    users = users.filter(u => u.id !== id);
    budgetSelection.delete(id); // пара, де лишився один, сама перестає бути парою (budgetGroups — від 2)
    excluded.delete(id); lastExcluded.delete(id); manual.delete(id); delete shareText[id];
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
    renderType();
    showErrors(TRANSACTION_FIELDS); // помилки іншого типу транзакції вже неактуальні
    // Стала витратою — введена сума ділиться між учасниками (напр. повернення відкрили на редагування:
    // сума в полі є, а частки ще не рахувались). Ручні частки лишаються.
    if (isExpense()) {
      splitEnteredAmount();
      renderShares();
    } else {
      renderShareTotal();
    }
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

  // «Усі»: якщо увімкнені всі — вимкнути всіх, інакше увімкнути всіх (ручні частки тих, хто лишився, зберігаються)
  $("sharesAll").addEventListener("click", () => {
    if (includedIds().length === users.length) { excluded = new Set(users.map(u => u.id)); shareText = {}; manual = new Set(); }
    else excluded = new Set();
    splitEnteredAmount();
    renderShares();
    setError("shares", "");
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
    let transaction;
    try {
      transaction = isExpense()
        ? L.createExpense({ payer: selectedPayer(), amount: L.resolveExpenseAmount(enteredAmount(), shares), shares, title })
        : L.createRepayment({ from: checkedValue("fromUser"), to: checkedValue("toUser"), amount: L.toCents($("amount").value), title });
    } catch (err) {
      if (!(err instanceof L.ValidationError)) throw err;
      return showErrors(TRANSACTION_FIELDS, err.errors);
    }
    if (editing === null) {
      transactions.push(transaction);
      // наступна витрата — з тими самими учасниками (напр. перший день поїздки — лише троє)
      if (transaction.type === "expense") lastExcluded = new Set(users.map(u => u.id).filter(id => !(id in transaction.shares)));
    } else transactions[editing] = transaction; // редагування: та сама позиція в списку; вибір для нових витрат не змінює
    editing = null;
    resetTransactionForm();
    update();
    $("title").focus(); // одразу можна вводити наступну транзакцію
  });

  $("transactionsList").addEventListener("click", e => {
    const edit = e.target.closest("[data-edit-transaction]")?.dataset.editTransaction;
    if (edit !== undefined) return startEdit(Number(edit));
    const i = e.target.closest("[data-transaction]")?.dataset.transaction;
    if (i === undefined) return;
    const index = Number(i);
    transactions.splice(index, 1);
    if (editing === index) { editing = null; resetTransactionForm(); } // видалили ту, що редагували
    else if (editing !== null && editing > index) editing -= 1;      // її позиція зсунулась
    update();
  });

  /** Заповнити форму даними транзакції i; «Зберегти зміни» замінить її на тому ж місці. */
  function startEdit(i) {
    const t = transactions[i];
    editing = i;
    resetTransactionForm();
    $(`type`).querySelector(`input[value="${t.type}"]`).checked = true;
    renderType();
    $("title").value = t.title;
    $("amount").value = inputMoney(t.amount);
    if (t.type === "expense") {
      $("payer").querySelector(`input[value="${t.payer}"]`).checked = true;
      const ids = users.map(u => u.id).filter(id => id in t.shares);
      excluded = new Set(users.map(u => u.id).filter(id => !(id in t.shares)));
      shareText = Object.fromEntries(ids.map(id => [id, inputMoney(t.shares[id])]));
      // частки, які не відтворюються рівним поділом залишку, — ручні: при зміні суми вони лишаються
      manual = new Set(L.findManualShares(t.amount, ids, t.shares));
    } else {
      $("fromUser").querySelector(`input[value="${t.from}"]`).checked = true;
      $("toUser").querySelector(`input[value="${t.to}"]`).checked = true;
    }
    update();
    $("transactionForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("title").focus({ preventScroll: true });
  }

  $("cancelEdit").addEventListener("click", () => {
    editing = null;
    resetTransactionForm();
    update();
  });

  // ---------- Фільтр транзакцій ----------
  // Стан фільтра — у самих кнопках панелі (як і решта виборів у формі); список фільтрує L.matchesFilter.
  const filterPeople = () => [...$("filterPeople").querySelectorAll("input:checked")].map(i => i.value);
  const currentFilter = () => ({ people: filterPeople(), role: checkedValue("filterRole") });

  /** Панель фільтра завжди однакова; змінюється лише крапка на лійці — фільтр увімкнено (вибрано когось). */
  function renderFilterState() {
    $("filterToggle").classList.toggle("active", filterPeople().length > 0);
  }

  function resetFilter() {
    $("filterPeople").querySelectorAll("input").forEach(i => { i.checked = false; });
    $("filterRole").querySelector('input[value="any"]').checked = true;
  }

  $("filterToggle").addEventListener("click", () => {
    const open = $("filterPanel").hidden;
    $("filterPanel").hidden = !open;
    $("filterToggle").setAttribute("aria-expanded", String(open));
  });
  // Фільтр — лише перегляд: update() не потрібен, розрахунок не змінюється.
  const applyFilter = () => { renderTransactions(); renderFilterState(); };
  $("filterPanel").addEventListener("change", applyFilter);
  $("filterReset").addEventListener("click", () => { resetFilter(); applyFilter(); });

  // ---------- Розрахунок (автоматично, з кожним update()) ----------
  /** Блок «Кроки погашення»: остаточні кроки за кінцевим балансом і скільки витратив кожен.
   *  Показується завжди: без транзакцій — «Ніхто нікому не винен» і нулі у витратах. */
  function renderSettlement() {
    const { balance, spent } = L.calculate(transactions);
    // спільний бюджет: пара рахується як одна людина — «Юра + Іра → Андрій»
    const { balance: merged, members } = L.mergeBudgets(balance, budgetGroups());
    const who = key => budgetChipHtml(members[key] ?? [key]);
    // перекази згруповані за тим, хто віддає, у порядку учасників
    $("finalSteps").innerHTML = listHtml(L.orderSteps(L.settle(merged), users.map(u => u.id)),
      s => `<li><span>${who(s.from)} → ${who(s.to)}</span> <b>${money(s.amount)}</b></li>`,
      '<li class="muted">Ніхто нікому не винен.</li>');
    $("spentList").innerHTML = amountsHtml(spent);
  }

  /** Замінити всі дані (з посилання або «Очистити все»): чернетка форми, редагування й фільтр — з нуля.
   *  Є хоча б двоє учасників — одразу транзакції, інакше — список учасників. */
  function replaceData(newGroupName, newUsers, newTransactions) {
    groupName = newGroupName; users = newUsers; transactions = newTransactions;
    $("groupName").value = groupName;
    editing = null; lastExcluded = new Set(); budgetSelection = new Set();
    resetTransactionForm(); resetFilter(); showErrors(SETUP_FIELDS);
    stage = L.validateStart(users) ? "setup" : "main";
    update();
  }

  $("clearAll").addEventListener("click", () => {
    if (!confirm("Видалити всіх учасників і транзакції?")) return;
    replaceData("", [], []);
    $("groupName").focus();
  });

  // ---------- Посилання: усі дані — в адресі сторінки (#…), формат і стиснення — js/link.js ----------
  // Після кожного update() дані пакуються в адресу (history.replaceState — без нових записів в історії):
  // оновлення сторінки нічого не губить, а адресу можна переслати. Пакування асинхронне, тому адресу
  // змінює лише останній виклик (linkSeq); поки дані з адреси не прочитано (linkReady), її не переписуємо.
  let linkReady = false;
  let linkSeq = 0;
  let linkPacking = Promise.resolve(); // останнє пакування — «Копіювати посилання» чекає на нього

  function syncLink() {
    if (!linkReady) return;
    const seq = ++linkSeq;
    // без учасників посилання порожнє (назва без учасників туди не йде — потрапить разом з першим учасником)
    linkPacking = (users.length ? Link.packState(groupName, users, transactions) : Promise.resolve(""))
      .then(packed => {
        if (seq === linkSeq) history.replaceState(null, "", packed ? `#${packed}` : location.pathname + location.search);
      });
  }

  function showLinkError(message) {
    $("linkError").textContent = message;
    $("linkError").hidden = !message;
  }

  /** Відкрити дані з адреси. Не вдалося — поточні дані лишаються, і якщо вони є, адреса знову їхня
   *  (інакше оновлення сторінки їх загубило б). */
  async function loadFromLink() {
    const packed = location.hash.slice(1);
    try {
      if (packed) {
        const data = await Link.unpackState(packed, uid);
        replaceData(data.groupName, data.users, data.transactions);
      }
      showLinkError("");
      linkReady = true;
    } catch (err) {
      console.error(err);
      showLinkError("Не вдалося відкрити дані з посилання: воно пошкоджене або неповне.");
      linkReady = true;
      if (users.length) syncLink();
    }
  }

  // Кнопка-значок у заголовку: після копіювання — зелена галочка й підказка під кнопкою на 2 с
  let copyTimer = null;
  $("copyLink").addEventListener("click", async () => {
    await linkPacking; // в адресі — уже останні зміни
    let copied = true;
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      copied = false; // буфер обміну недоступний (напр. не HTTPS) — адреса й так актуальна
    }
    $("copyLink").classList.toggle("copied", copied);
    $("copyStatus").textContent = copied ? "Посилання скопійовано" : "Скопіюйте адресу сторінки";
    $("copyStatus").hidden = false;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { $("copyLink").classList.remove("copied"); $("copyStatus").hidden = true; }, 2000);
  });

  // ---------- PDF: звіт (#report) друкується замість сторінки, далі «Зберегти як PDF» у вікні друку ----------
  // Розмітка, стилі й функції відображення звіту — свої (report-*), не спільні з сайтом: вигляд PDF міняється
  // окремо. Спільне лише те, що стосується даних: розрахунок (L.*, budgetGroups) та імена з екрануванням (nameHtml).
  /** Формат сум у PDF. Свій, окремо від сайту (money): змінити один, не зачепивши інший. */
  function reportMoney(cents) {
    return L.formatMoneySpaced(cents);
  }
  const reportTitle = t => escapeHtml(t.title || "Без назви");
  /** Рядки списку звіту або один рядок-заглушка, якщо список порожній. */
  const reportList = (items, render, empty) => (items.length ? items.map(render).join("") : `<li class="report-none">${empty}</li>`);
  const reportName = (id, payer = false, inner = "") =>
    `<span class="report-chip${payer ? " payer" : ""}">${nameHtml(id)}${inner}</span>`;
  /** Учасник або спільний бюджет: пара — одна обведена рамка «Юра + Іра». */
  const reportWho = ids => (ids.length > 1
    ? `<span class="report-pair">${ids.map(id => reportName(id)).join("<b>+</b>")}</span>` : reportName(ids[0]));

  function reportTransactionHtml(t) {
    const details = t.type === "repayment"
      ? `${reportName(t.from, true)} → ${reportName(t.to)}`
      : `Оплатив ${reportName(t.payer, true)} &nbsp; ${Object.entries(t.shares).map(([id, cents]) => reportName(id, false, ` ${reportMoney(cents)}`)).join(" ")}`;
    return `<tr><td><div class="report-tx-row"><span class="report-icon ${t.type}">${t.type === "expense" ? "₴" : "→"}</span>
      <div class="report-tx"><div class="report-tx-head"><span>${reportTitle(t)}</span><span class="report-num">${reportMoney(t.amount)}</span></div>
        <div class="report-tx-details">${details}</div></div></div></td></tr>`;
  }

  /** Заповнити звіт: назва групи, кроки погашення, «Витрачено кожним» і всі транзакції (фільтр не враховується). */
  function renderReport() {
    const name = L.normalizeGroupName(groupName);
    $("reportTitle").textContent = name || "Bill Split Visualizer";
    $("reportBrand").hidden = !name;
    const { balance, spent } = L.calculate(transactions);
    const { balance: merged, members } = L.mergeBudgets(balance, budgetGroups());
    $("reportSteps").innerHTML = reportList(L.orderSteps(L.settle(merged), users.map(u => u.id)),
      s => `<li><span>${reportWho(members[s.from] ?? [s.from])} → ${reportWho(members[s.to] ?? [s.to])}</span><b class="report-num">${reportMoney(s.amount)}</b></li>`,
      "Ніхто нікому не винен.");
    $("reportSpent").innerHTML = users.map(u => `<li><span>${nameHtml(u.id)}</span><b class="report-num">${reportMoney(spent[u.id] || 0)}</b></li>`).join("");
    $("reportCount").textContent = `Транзакції · ${transactions.length}`;
    $("reportTransactions").innerHTML = transactions.length
      ? transactions.map(reportTransactionHtml).join("")
      : `<tr><td><div class="report-tx-row report-none">Транзакцій ще немає.</div></td></tr>`;
    // «Відкрити онлайн» — адреса з усіма даними. Посилання на цю ж сторінку з #… Chrome у PDF вважає внутрішнім
    // якорем і викидає, тож адреса має відрізнятися: «?» перед # (порожній запит сайт ігнорує), або без нього,
    // якщо сторінку вже відкрили з «?»
    const base = location.href.split("#")[0];
    $("reportLink").href = (base.endsWith("?") ? base.slice(0, -1) : `${base}?`) + location.hash;
  }

  window.addEventListener("beforeprint", renderReport); // і для Ctrl+P
  $("downloadPdf").addEventListener("click", async () => {
    await linkPacking; // у «Відкрити онлайн» — уже останні зміни
    window.print();
  });

  // Значки «i» (.info-button): на телефоні наведення немає — натискання відкриває чи закриває підказку;
  // натискання деінде або Esc — закриває
  function closeInfoTips(except = null) {
    document.querySelectorAll('.info-button[aria-expanded="true"]').forEach(b => { if (b !== except) b.setAttribute("aria-expanded", "false"); });
  }
  document.addEventListener("click", e => {
    const button = e.target.closest(".info-button");
    closeInfoTips(button);
    if (button) button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeInfoTips(); });

  // Вставили в адресу інше посилання у вже відкритій вкладці — сторінка не перезавантажується, лише змінюється #
  window.addEventListener("hashchange", loadFromLink);

  update();
  loadFromLink();
})();
