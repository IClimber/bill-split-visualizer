// Наскрізні (E2E) тести в реальному браузері: npm run test:e2e
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// APP_URL дозволяє прогнати ті самі тести на іншій версії сторінки (напр., на оригіналі)
const URL = process.env.APP_URL || pathToFileURL(path.join(__dirname, "..", "..", "index.html")).href;

async function addUser(page, name) {
  await page.fill("#userName", name);
  await page.press("#userName", "Enter");
}

// Додати учасників і перейти до транзакцій кнопкою «Почати»
async function startWith(page, names) {
  for (const n of names) await addUser(page, n);
  await page.click("#start");
}

// Кнопка-радіо в групі (.choice-group) за точним текстом: «Тип» (#type), «Хто оплатив» (#payer)
const choiceButton = (page, group, name) => page.locator(group).getByText(name, { exact: true });
const payerButton = (page, name) => choiceButton(page, "#payer", name);
const payerRadio = (page, name) => page.locator("#payer").getByRole("radio", { name, exact: true });
const chooseType = (page, name) => choiceButton(page, "#type", name).click();
const shareToggle = (page, name) => choiceButton(page, "#sharesList", name);
const shareInput = (page, name) => page.getByLabel(`Частка: ${name}`, { exact: true });

// shares: [[ім’я, сума]]; учасники, яких немає в shares, вимикаються. Без amount сума рахується з часток.
async function addExpense(page, { title, amount, payer, shares }) {
  await chooseType(page, "Витрата");
  await page.fill("#title", title);
  if (amount !== undefined) await page.fill("#amount", String(amount));
  await payerButton(page, payer).click();
  const listed = new Set(shares.map(([name]) => name));
  for (const name of await page.locator("#sharesList label").allTextContents()) {
    if (!listed.has(name)) await shareToggle(page, name).click();
  }
  for (const [name, value] of shares) await shareInput(page, name).fill(String(value));
  await page.click("#addTransaction");
}

test.beforeEach(async ({ page }) => {
  page.on("dialog", d => d.accept());
  await page.goto(URL);
});

test("повний сценарій: учасники, витрата, повернення, розрахунок", async ({ page }) => {
  for (const n of ["Оля", "Петро", "Іра"]) await addUser(page, n);
  await expect(page.locator("#usersList li")).toHaveCount(3);
  await page.click("#start");

  await addExpense(page, { title: "Продукти", amount: 30, payer: "Оля", shares: [["Оля", 10], ["Петро", 10], ["Іра", 10]] });
  const expense = page.locator("#transactionsList li").first();
  await expect(expense.locator(".tx-amount")).toHaveText("30.00");
  await expect(expense.locator(".chip.payer")).toHaveText("Оля");
  await expect(expense.locator(".chip:not(.payer)")).toHaveText(["Оля 10.00", "Петро 10.00", "Іра 10.00"]);

  await chooseType(page, "Повернення боргу");
  await choiceButton(page, "#fromUser", "Петро").click();
  await choiceButton(page, "#toUser", "Оля").click();
  await page.fill("#amount", "10");
  await page.click("#addTransaction");
  await expect(page.locator("#transactionsList li")).toHaveCount(2);

  const repayment = page.locator("#transactionsList li").nth(1);
  await expect(repayment.locator(".tx-amount")).toHaveText("10.00");
  await expect(repayment.locator(".chip")).toHaveText(["Петро", "Оля"]); // хто повертає → кому
  await expect(repayment.locator(".chip.payer")).toHaveText("Петро");
  // розділ «Кроки погашення» — остаточні кроки після останньої транзакції
  await expect(page.locator("#finalSteps li")).toHaveText(["Іра → Оля 10.00"]);
  // «Витрачено кожним учасником» — у розділі «Кроки погашення», під кроками
  await expect(page.locator("#settlement")).toContainText("Витрачено кожним учасником");
  await expect(page.locator("#spentList li")).toHaveText([/Оля\s*10\.00/, /Петро\s*10\.00/, /Іра\s*10\.00/]);
});

test("«Кроки погашення» видно одразу після «Почати»: без транзакцій — нулі, далі — перерахунок", async ({ page }) => {
  await startWith(page, ["A", "B"]);
  await expect(page.locator("#settlement")).toBeVisible();
  await expect(page.locator("#finalSteps li")).toHaveText(["Ніхто нікому не винен."]);
  await expect(page.locator("#spentList li")).toHaveText([/A\s*0\.00/, /B\s*0\.00/]);
  await addExpense(page, { title: "t", amount: 5, payer: "A", shares: [["B", 5]] });
  await expect(page.locator("#finalSteps li")).toHaveText(["B → A 5.00"]);
  await page.locator("#transactionsList [data-transaction]").click();
  await expect(page.locator("#finalSteps li")).toHaveText(["Ніхто нікому не винен."]);
});

test("фільтр: лійка розгортає панель; учасник і роль звужують список, «Скинути» повертає все", async ({ page }) => {
  await startWith(page, ["Юра", "Вова", "Іра"]);
  await addExpense(page, { title: "Пиво", amount: 90, payer: "Юра", shares: [["Юра", 30], ["Вова", 30], ["Іра", 30]] });
  await addExpense(page, { title: "Таксі", amount: 20, payer: "Вова", shares: [["Вова", 10], ["Іра", 10]] });
  await chooseType(page, "Повернення боргу");
  await choiceButton(page, "#fromUser", "Іра").click();
  await choiceButton(page, "#toUser", "Юра").click();
  await page.fill("#amount", "5");
  await page.click("#addTransaction");
  const titles = page.locator("#transactionsList .tx-head b");

  await expect(page.locator("#filterPanel")).toBeHidden();
  await page.click("#filterToggle");
  await choiceButton(page, "#filterPeople", "Юра").click();
  // Юра: оплатив пиво, має частку в пиві, отримав повернення
  await expect(titles).toHaveText(["Пиво", "Без назви"]);
  await choiceButton(page, "#filterRole", "Платив").click();
  await expect(titles).toHaveText(["Пиво"]);
  await expect(page.locator("#filterCount")).toHaveText("Показано 1 з 3");
  await choiceButton(page, "#filterPeople", "Вова").click(); // кілька учасників — будь-хто з них
  await expect(titles).toHaveText(["Пиво", "Таксі"]);

  await page.click("#filterReset");
  await expect(titles).toHaveText(["Пиво", "Таксі", "Без назви"]);
  await expect(page.locator("#filterRole").getByRole("radio", { name: "Будь-яка" })).toBeChecked();
});

test("частки: «Усі» вмикає/вимикає всіх; нова витрата запам’ятовує учасників попередньої", async ({ page }) => {
  await startWith(page, ["Юра", "Вова", "Іра", "Діма", "Катя"]);
  const all = page.locator("#sharesAll");
  await expect(all).toHaveAttribute("aria-checked", "true");
  await page.fill("#amount", "90");
  await all.click(); // усі були увімкнені — вимикаємо всіх
  await expect(all).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#sharesCount")).toHaveText("0/5");
  for (const name of ["Юра", "Вова", "Іра"]) await shareToggle(page, name).click();
  await expect(all).toHaveAttribute("aria-checked", "mixed");
  await expect(shareInput(page, "Юра")).toHaveValue("30.00"); // 90.00 / 3
  await payerButton(page, "Юра").click();
  await page.fill("#title", "Сніданок");
  await page.click("#addTransaction");

  // наступна витрата — знову лише Юра, Вова, Іра: 60.00 / 3 = 20.00, Діма й Катя вимкнені
  await expect(page.locator("#sharesCount")).toHaveText("3/5");
  await page.fill("#amount", "60");
  await expect(shareInput(page, "Вова")).toHaveValue("20.00");
  await expect(shareInput(page, "Діма")).toBeDisabled();
  await all.click(); // частина — вмикаємо всіх: 60.00 / 5 = 12.00
  await expect(shareInput(page, "Діма")).toHaveValue("12.00");
  await expect(all).toHaveAttribute("aria-checked", "true");
});

test("спільний бюджет: позначені галочками об’єднуються в пару, у кроках погашення пара — одна людина", async ({ page }) => {
  for (const n of ["Юра", "Іра", "Андрій", "Оля"]) await addUser(page, n);
  const pick = name => page.locator("#usersList .select-row").filter({ hasText: name }).locator("label");
  await pick("Юра").click();
  await expect(page.locator("#mergeBar")).toBeHidden(); // позначено лише одного
  await pick("Іра").click();
  await page.click("#mergeBudget");
  await expect(page.locator("#usersList .pair-member")).toHaveText(["Юра", "Іра"]);
  await page.click("#start");
  await expect(page.locator("#groupMembers .chip-pair .chip")).toHaveText(["Юра", "Іра"]);

  // Андрій заплатив 300.00 на чотирьох по 75.00: Юра −75 і Іра −75 → пара −150; Оля −75
  await addExpense(page, { title: "Вечеря", amount: 300, payer: "Андрій", shares: [["Юра", 75], ["Іра", 75], ["Андрій", 75], ["Оля", 75]] });
  await expect(page.locator("#finalSteps li")).toHaveText(["Юра + Іра → Андрій 150.00", "Оля → Андрій 75.00"]);
  // Юра заплатив 100.00 за себе й Іру — всередині пари, кроки не змінюються
  await addExpense(page, { title: "Таксі", amount: 100, payer: "Юра", shares: [["Юра", 50], ["Іра", 50]] });
  await expect(page.locator("#finalSteps li")).toHaveText(["Юра + Іра → Андрій 150.00", "Оля → Андрій 75.00"]);

  // «Роз’єднати» — знову окремо: Юра −75 (вечеря) +100 −50 (таксі) = −25, Іра −75 −50 = −125, Оля −75 → Андрію 225
  await page.click("#editUsers");
  await page.click("#usersList [data-unlink]");
  await page.click("#start");
  await expect(page.locator("#finalSteps li")).toHaveText(["Іра → Андрій 125.00", "Оля → Андрій 75.00", "Юра → Андрій 25.00"]);
});

test("редагування: олівець заповнює форму, «Зберегти зміни» замінює транзакцію на тому ж місці", async ({ page }) => {
  await startWith(page, ["Юра", "Вова", "Іра"]);
  await page.fill("#amount", "200");
  await payerButton(page, "Юра").click();
  await shareInput(page, "Вова").fill("50");
  await page.fill("#title", "Пиво");
  await page.click("#addTransaction");
  await addExpense(page, { title: "Таксі", amount: 30, payer: "Вова", shares: [["Юра", 15], ["Вова", 15]] });

  await page.locator("#transactionsList [data-edit-transaction]").first().click();
  await expect(page.locator("#formTitle")).toHaveText("Редагування транзакції");
  await expect(page.locator("#addTransaction")).toHaveText("Зберегти зміни");
  await expect(page.locator("#title")).toHaveValue("Пиво");
  await expect(page.locator("#amount")).toHaveValue("200.00");
  await expect(payerRadio(page, "Юра")).toBeChecked();
  await expect(shareInput(page, "Вова")).toHaveValue("50.00");
  // Вова 50.00 — ручна частка: нова сума 300.00 ділиться між іншими, (300 − 50) / 2 = 125.00
  await page.fill("#amount", "300");
  await expect(shareInput(page, "Юра")).toHaveValue("125.00");
  await expect(shareInput(page, "Вова")).toHaveValue("50.00");
  await page.click("#addTransaction");

  const first = page.locator("#transactionsList li").first();
  await expect(page.locator("#transactionsList li")).toHaveCount(2);
  await expect(first.locator(".tx-amount")).toHaveText("300.00");
  await expect(first.locator(".chip:not(.payer)")).toHaveText(["Юра 125.00", "Вова 50.00", "Іра 125.00"]);
  await expect(page.locator("#formTitle")).toHaveText("Нова транзакція");
  // Юра заплатив 300, його частка 125 (+175); Вова заплатив 30, частки 50 + 15 (−35); Іра −125; Юра в таксі −15 → +160
  await expect(page.locator("#finalSteps li")).toHaveText(["Іра → Юра 125.00", "Вова → Юра 35.00"]);
});

test("редагування: «Скасувати» повертає порожню форму, транзакція не змінюється", async ({ page }) => {
  await startWith(page, ["A", "B"]);
  await addExpense(page, { title: "t", amount: 10, payer: "A", shares: [["B", 10]] });
  await page.locator("#transactionsList [data-edit-transaction]").click();
  await page.fill("#amount", "99");
  await page.click("#cancelEdit");
  await expect(page.locator("#formTitle")).toHaveText("Нова транзакція");
  await expect(page.locator("#amount")).toHaveValue("");
  await expect(page.locator("#transactionsList .tx-amount")).toHaveText("10.00");
});

test("Enter у полі форми додає транзакцію", async ({ page }) => {
  await startWith(page, ["A", "B"]);
  await payerButton(page, "A").click();
  await page.fill("#title", "Піца");
  await page.fill("#amount", "10");
  await shareInput(page, "B").press("Enter");
  await expect(page.locator("#transactionsList .tx-amount")).toHaveText("10.00");
  await expect(page.locator("#transactionsList .chip.payer")).toHaveText("A");
  await expect(payerRadio(page, "A")).toBeChecked(); // «Хто оплатив» не скидається для наступної транзакції
});

test("0.1 + 0.2 показується як 0.30", async ({ page }) => {
  await startWith(page, ["A", "B"]);
  await addExpense(page, { title: "x", payer: "A", shares: [["A", 0.1], ["B", 0.2]] });
  await expect(page.locator("#transactionsList .tx-amount")).toHaveText("0.30");
});

test("ручна частка лишається, решта суми перерозподіляється між іншими", async ({ page }) => {
  await startWith(page, ["Юра", "Вова", "Діма", "Іра"]);
  await page.fill("#amount", "200");
  await shareToggle(page, "Діма").click();
  await shareInput(page, "Вова").fill("50");
  // 200.00 − 50.00 = 150.00 / 2 (Юра, Іра) = 75.00
  await expect(shareInput(page, "Юра")).toHaveValue("75.00");
  await expect(shareInput(page, "Іра")).toHaveValue("75.00");
  await expect(page.locator("#shareTotal")).toHaveText("Розподілено: 200.00 з 200.00 ✓");
});

test("введена сума ділиться порівну, вимкнений учасник — перерозподіл", async ({ page }) => {
  await startWith(page, ["Оля", "Петро", "Іра"]);
  await page.fill("#amount", "10");
  await expect(shareInput(page, "Оля")).toHaveValue("3.34");
  await expect(shareInput(page, "Петро")).toHaveValue("3.33");
  await expect(shareInput(page, "Іра")).toHaveValue("3.33");
  await shareToggle(page, "Петро").click();
  await expect(shareInput(page, "Оля")).toHaveValue("5.00");
  await expect(shareInput(page, "Петро")).toBeDisabled();
  await expect(shareInput(page, "Іра")).toHaveValue("5.00");
});

test("імена екрануються (немає XSS)", async ({ page }) => {
  const evil = '<img src=x onerror="window.__xss=1">';
  await startWith(page, [evil, "B"]);
  await addExpense(page, { title: "t", amount: 5, payer: evil, shares: [["B", 5]] });
  await expect(page.locator("#transactionsList")).toContainText(evil);
  await expect(page.locator("#spentList")).toContainText(evil);
  // Ім'я має бути показане як текст, а не стати справжнім тегом <img> у сторінці
  await expect(page.locator("main img")).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test("не можна додати дубль імені — помилка біля поля", async ({ page }) => {
  await addUser(page, "Оля");
  await addUser(page, "оля");
  await expect(page.locator("#usersList li")).toHaveCount(1);
  await expect(page.locator("#userName")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#userNameError")).toHaveText("Учасник з таким ім’ям уже існує.");
  await page.fill("#userName", "Петро"); // правка поля прибирає помилку
  await expect(page.locator("#userNameError")).toBeHidden();
});

test("помилки транзакції підсвічують поля замість попапів", async ({ page }) => {
  let dialogs = 0;
  page.removeAllListeners("dialog");
  page.on("dialog", d => { dialogs++; d.accept(); });
  await startWith(page, ["A", "B"]);
  await page.click("#addTransaction");
  await expect(page.locator("#payer")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#payerError")).toHaveText("Оберіть, хто оплатив.");
  await expect(page.locator("#sharesError")).toHaveText("Вкажіть частку хоча б одного учасника.");
  await payerButton(page, "A").click();
  await expect(page.locator("#payerError")).toBeHidden();
  await expect(page.locator("#sharesError")).toBeVisible(); // інші помилки лишаються
  expect(dialogs).toBe(0);
});

test("крок учасників: «Почати» від двох учасників, далі видно лише транзакції", async ({ page }) => {
  await addUser(page, "Оля");
  await expect(page.locator("#start")).toBeDisabled();
  await addUser(page, "Петро");
  await page.click("#start");
  await expect(page.locator("#setup")).toBeHidden();
  await expect(page.locator("#main")).toBeVisible();
  await page.click("#clearAll"); // confirm приймається в beforeEach
  await expect(page.locator("#setup")).toBeVisible();
  await expect(page.locator("#usersList li.empty")).toHaveCount(1);
});

test.describe("тема", () => {
  test("за замовчуванням береться з системи (темна)", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.goto(URL);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator('[data-theme-option="system"]')).toHaveAttribute("aria-pressed", "true");
    await ctx.close();
  });

  test("за замовчуванням береться з системи (світла)", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto(URL);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await ctx.close();
  });

  test("ручний вибір зберігається після перезавантаження", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto(URL);
    await page.click('[data-theme-option="dark"]');
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    expect(bg).toBe("rgb(15, 20, 28)");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator('[data-theme-option="dark"]')).toHaveAttribute("aria-pressed", "true");
    await page.click('[data-theme-option="system"]');
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await ctx.close();
  });

  test("режим Авто реагує на зміну системної теми", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});

test("«Учасники» в процесі: можна додати нового, транзакції лишаються, задіяного не видалити", async ({ page }) => {
  await startWith(page, ["A", "B"]);
  await addExpense(page, { title: "t", amount: 5, payer: "A", shares: [["B", 5]] });
  await page.click("#editUsers");
  await expect(page.locator("#start")).toHaveText("Продовжити");
  await page.locator("#usersList li", { hasText: /^A/ }).locator("button").click(); // A у транзакції — не видаляється
  await expect(page.locator("#usersList li")).toHaveCount(2);
  await expect(page.locator("#usersError")).toContainText("бере участь у транзакціях");
  await addUser(page, "C");
  await page.click("#start");
  await expect(page.locator("#transactionsList li")).toHaveCount(1);
  await expect(payerButton(page, "C")).toBeVisible();
});

test("Від кого / Кому: у кожній колонці вибраний лише один учасник", async ({ page }) => {
  await startWith(page, ["Оля", "Петро"]);
  await chooseType(page, "Повернення боргу");
  await choiceButton(page, "#fromUser", "Оля").click();
  await choiceButton(page, "#fromUser", "Петро").click();
  await choiceButton(page, "#toUser", "Оля").click();
  await expect(page.locator("#fromUser").getByRole("radio", { name: "Петро", exact: true })).toBeChecked();
  await expect(page.locator("#fromUser").getByRole("radio", { name: "Оля", exact: true })).not.toBeChecked();
  await expect(page.locator("#toUser").getByRole("radio", { name: "Оля", exact: true })).toBeChecked();
});

test("Хто оплатив: кнопки працюють як радіо (лише один вибраний)", async ({ page }) => {
  await startWith(page, ["Оля", "Петро"]);
  await payerButton(page, "Оля").click();
  await payerButton(page, "Петро").click();
  await expect(payerRadio(page, "Петро")).toBeChecked();
  await expect(payerRadio(page, "Оля")).not.toBeChecked();
});
