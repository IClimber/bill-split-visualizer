const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");

/** Помилки валідації по полях з ValidationError, яку кидає fn. */
function errorsOf(fn) {
  try { fn(); } catch (err) {
    assert.ok(err instanceof L.ValidationError, `очікувалась ValidationError, а не ${err}`);
    return err.errors;
  }
  assert.fail("очікувалась помилка валідації");
}

test("toCents: коректно переводить суми в копійки", () => {
  assert.equal(L.toCents(12.34), 1234);
  assert.equal(L.toCents("12.34"), 1234);
  assert.equal(L.toCents("12,5"), 1250);
  assert.equal(L.toCents(1.005), 101);     // класична пастка округлення
  assert.equal(L.toCents(0.1 + 0.2), 30);
  assert.equal(L.toCents(-2.5), -250);
  assert.ok(Number.isNaN(L.toCents("")));
  assert.ok(Number.isNaN(L.toCents("abc")));
  assert.ok(Number.isNaN(L.toCents(null)));
});

test("isValidAmount: невід’ємні цілі копійки (0 — теж коректна сума)", () => {
  assert.equal(L.isValidAmount(1), true);
  assert.equal(L.isValidAmount(1234), true);
  assert.equal(L.isValidAmount(0), true);
  assert.equal(L.isValidAmount(L.toCents("0")), true);
  assert.equal(L.isValidAmount(L.toCents("0.004")), true); // округлюється до 0 копійок
  assert.equal(L.isValidAmount(-5), false);
  assert.equal(L.isValidAmount(1.5), false);       // не ціле число копійок
  assert.equal(L.isValidAmount(NaN), false);       // toCents("") / toCents("abc") — порожнє поле не сума
  assert.equal(L.isValidAmount(null), false);
  assert.equal(L.isValidAmount(undefined), false);
});

test("formatMoney: формат з двома знаками", () => {
  assert.equal(L.formatMoney(0), "0.00");
  assert.equal(L.formatMoney(5), "0.05");
  assert.equal(L.formatMoney(1234), "12.34");
  assert.equal(L.formatMoney(-250), "-2.50");
  assert.equal(L.formatMoney(-0), "0.00");
});

test("formatMoneySpaced: тисячі через вузький пробіл", () => {
  const nb = "\u202f";
  assert.equal(L.formatMoneySpaced(0), "0.00");
  assert.equal(L.formatMoneySpaced(5), "0.05");
  assert.equal(L.formatMoneySpaced(99999), "999.99");
  assert.equal(L.formatMoneySpaced(100000), `1${nb}000.00`);
  assert.equal(L.formatMoneySpaced(865498), `8${nb}654.98`);
  assert.equal(L.formatMoneySpaced(123456789), `1${nb}234${nb}567.89`);
  assert.equal(L.formatMoneySpaced(-250000), `-2${nb}500.00`);
  assert.equal(L.formatMoneySpaced(-0), "0.00");
});

test("escapeHtml: екранує небезпечні символи", () => {
  assert.equal(L.escapeHtml(`<img src=x onerror="a('b')">&`), "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;");
});

test("validateUserName: порожні та дублікати", () => {
  const users = [{ id: "1", name: "Оля" }];
  assert.equal(L.validateUserName("   ", users), "Введіть ім’я учасника.");
  assert.equal(L.validateUserName(" оля ", users), "Учасник з таким ім’ям уже існує.");
  assert.equal(L.validateUserName("Петро", users), null);
  assert.equal(L.normalizeName("  Іван   Франко "), "Іван Франко");
});

test("validateStart: почати можна лише з двома й більше учасниками", () => {
  assert.equal(L.validateStart([]), "Додайте щонайменше двох учасників.");
  assert.equal(L.validateStart([{ id: "1", name: "Оля" }]), "Додайте щонайменше двох учасників.");
  assert.equal(L.validateStart([{ id: "1", name: "Оля" }, { id: "2", name: "Петро" }]), null);
});

test("createExpense: введена сума, частки, помилки валідації", () => {
  const t = L.createExpense({ payer: "a", amount: 3000, shares: { a: 1000, b: 2000 }, title: " Піца " });
  assert.deepEqual(t, { type: "expense", payer: "a", shares: { a: 1000, b: 2000 }, amount: 3000, title: "Піца" });
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "", amount: 1, shares: { a: 1 } })), { payer: "Оберіть, хто оплатив." });
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: 0, shares: {} })), { shares: "Вкажіть частку хоча б одного учасника." });
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: -5, shares: { a: -5 } })), { shares: "Частки не можуть бути від’ємними." });
  // кілька помилок одразу — по одній на поле
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "", amount: 0, shares: {} })), {
    payer: "Оберіть, хто оплатив.", shares: "Вкажіть частку хоча б одного учасника.",
  });
});

test("createExpense: сума обов’язкова і має дорівнювати сумі часток", () => {
  const shares = { a: 1000, b: 1000 };
  const amountError = { amount: "Введіть суму." };
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", shares })), amountError);
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: NaN, shares })), amountError);
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: -100, shares })), amountError);
  // 0 — коректна сума, але частки 20.00 її не дорівнюють
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: 0, shares })),
    { shares: "Частки разом (20.00) мають дорівнювати сумі витрати (0.00)." });
  // частки 20.00 при сумі 30.00 — не розподілено 10.00
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: 3000, shares })),
    { shares: "Частки разом (20.00) мають дорівнювати сумі витрати (30.00)." });
  // частки більші за суму
  assert.deepEqual(errorsOf(() => L.createExpense({ payer: "a", amount: 1999, shares })),
    { shares: "Частки разом (20.00) мають дорівнювати сумі витрати (19.99)." });
  // рівно — ок (у т.ч. дробові копійки 0.10 + 0.20 = 0.30)
  assert.equal(L.createExpense({ payer: "a", amount: 2000, shares }).amount, 2000);
  assert.equal(L.createExpense({ payer: "a", amount: L.toCents("0.3"), shares: { a: L.toCents("0.1"), b: L.toCents("0.2") } }).amount, 30);
});

test("сума 0 — не помилка: витрата й повернення на 0 додаються і нічого не змінюють у боргах", () => {
  const zero = L.createExpense({ payer: "a", amount: 0, shares: { a: 0, b: 0 }, title: "Безкоштовно" });
  assert.deepEqual(zero, { type: "expense", payer: "a", shares: { a: 0, b: 0 }, amount: 0, title: "Безкоштовно" });
  // частка 0 поруч зі звичайною — теж ок: b бере участь, але нічого не винен
  assert.equal(L.createExpense({ payer: "a", amount: 500, shares: { a: 500, b: 0 } }).amount, 500);
  const repay = L.createRepayment({ from: "b", to: "a", amount: 0 });
  assert.equal(repay.amount, 0);
  const { balance, spent } = L.calculate([
    L.createExpense({ payer: "a", amount: 1000, shares: { b: 1000 } }),
    zero, repay,
  ]);
  assert.deepEqual(L.settle(balance), [{ from: "b", to: "a", amount: 1000 }]); // як і без нульових транзакцій
  assert.equal(spent.a, 0);
  assert.equal(spent.b, 1000);
});

test("remainingToSplit: скільки ще розподілити між частками", () => {
  assert.equal(L.remainingToSplit(3000, { a: 1000 }), 2000);
  assert.equal(L.remainingToSplit(3000, { a: 1000, b: 2000 }), 0);
  assert.equal(L.remainingToSplit(1000, { a: 1500 }), -500); // розподілено більше, ніж сума
  assert.equal(L.remainingToSplit(1000, {}), 1000);
});

test("splitEvenly: ділить суму порівну, зайві копійки — першим за порядком", () => {
  assert.deepEqual(L.splitEvenly(3000, ["a", "b", "c"]), { a: 1000, b: 1000, c: 1000 });
  // 10.00 / 3 = 3.33 × 3 = 9.99, лишається 1 копійка → першому
  assert.deepEqual(L.splitEvenly(1000, ["a", "b", "c"]), { a: 334, b: 333, c: 333 });
  // 100.00 / 3: 33.34 + 33.33 + 33.33
  assert.deepEqual(L.splitEvenly(10000, ["x", "y", "z"]), { x: 3334, y: 3333, z: 3333 });
  // 0.05 / 4: 2+1+1+1
  assert.deepEqual(L.splitEvenly(5, ["a", "b", "c", "d"]), { a: 2, b: 1, c: 1, d: 1 });
  // порядок визначає, хто отримує зайву копійку
  assert.deepEqual(L.splitEvenly(1000, ["c", "b", "a"]), { c: 334, b: 333, a: 333 });
  assert.deepEqual(L.splitEvenly(700, ["a"]), { a: 700 });
  assert.deepEqual(L.splitEvenly(1000, []), {});
});

test("splitRemainder: ручні частки лишаються, решта суми ділиться порівну між іншими", () => {
  // приклад зі скріншота: 200.00 на Юру, Вову, Іру; Вові вручну 50.00 → 150.00 / 2 = 75.00
  assert.deepEqual(L.splitRemainder(20000, ["yura", "vova", "ira"], { vova: 5000 }),
    { yura: 7500, vova: 5000, ira: 7500 });
  // 100.00 на чотирьох, b вручну 10.00 → 90.00 / 3 = 30.00
  assert.deepEqual(L.splitRemainder(10000, ["a", "b", "c", "d"], { b: 1000 }), { a: 3000, b: 1000, c: 3000, d: 3000 });
  // зайва копійка — першому з автоматичних: 100.00 − 0.01 = 99.99 / 2 = 50.00 + 49.99
  assert.deepEqual(L.splitRemainder(10000, ["a", "b", "c"], { a: 1 }), { a: 1, b: 5000, c: 4999 });
  // дві ручні частки: 200.00 − 50.00 − 30.00 = 120.00 / 2 = 60.00
  assert.deepEqual(L.splitRemainder(20000, ["a", "b", "c", "d"], { b: 5000, d: 3000 }), { a: 6000, b: 5000, c: 6000, d: 3000 });
  // без ручних — як splitEvenly
  assert.deepEqual(L.splitRemainder(1000, ["a", "b", "c"], {}), { a: 334, b: 333, c: 333 });
  // ручні частки забрали всю суму → іншим по 0
  assert.deepEqual(L.splitRemainder(10000, ["a", "b", "c"], { a: 10000 }), { a: 10000, b: 0, c: 0 });
  // ручні частки більші за суму → іншим по 0 (від’ємних часток не буває), перевищення покаже підсумок
  assert.deepEqual(L.splitRemainder(10000, ["a", "b", "c"], { a: 15000 }), { a: 15000, b: 0, c: 0 });
  // усі частки ручні — нічого не змінюється
  assert.deepEqual(L.splitRemainder(10000, ["a", "b"], { a: 3000, b: 2000 }), { a: 3000, b: 2000 });
  // ручна частка учасника, якого немає серед увімкнених, ігнорується
  assert.deepEqual(L.splitRemainder(10000, ["a", "b"], { z: 4000 }), { a: 5000, b: 5000 });
});

test("matchesFilter: транзакції учасника за роллю «платив» / «має частку» / будь-яка", () => {
  const beer = { type: "expense", payer: "yura", shares: { yura: 7500, vova: 5000, ira: 7500 }, amount: 20000 };
  const pizza = { type: "expense", payer: "dima", shares: { dima: 6000, ira: 6000 }, amount: 12000 };
  const back = { type: "repayment", from: "ira", to: "yura", amount: 5000 };
  const all = [beer, pizza, back];
  const pick = (people, role) => all.filter(t => L.matchesFilter(t, { people, role }));
  // нікого не вибрано — фільтра немає, видно все
  assert.deepEqual(pick([], "any"), all);
  assert.deepEqual(pick([], "paid"), all);
  // Юра: оплатив пиво, має частку в пиві, отримав повернення
  assert.deepEqual(pick(["yura"], "any"), [beer, back]);
  assert.deepEqual(pick(["yura"], "paid"), [beer]);
  assert.deepEqual(pick(["yura"], "share"), [beer, back]);
  // Іра: частки в пиві й піці, повернула борг (у поверненні «платив» — хто повертає, «має частку» — хто отримує)
  assert.deepEqual(pick(["ira"], "paid"), [back]);
  assert.deepEqual(pick(["ira"], "share"), [beer, pizza]);
  // Вова: лише частка в пиві
  assert.deepEqual(pick(["vova"], "paid"), []);
  // кілька учасників — транзакції будь-кого з них
  assert.deepEqual(pick(["vova", "dima"], "any"), [beer, pizza]);
  assert.deepEqual(pick(["vova", "dima"], "paid"), [pizza]);
});

test("findManualShares: які частки збереженої витрати були введені вручну (для редагування)", () => {
  // рівний поділ 200.00 / 3 = 66.67 + 66.67 + 66.66 — ручних немає
  assert.deepEqual(L.findManualShares(20000, ["a", "b", "c"], { a: 6667, b: 6667, c: 6666 }), []);
  // приклад зі скріншота: Вові вручну 50.00, решта 150.00 / 2 = 75.00 — ручна лише частка Вови
  assert.deepEqual(L.findManualShares(20000, ["yura", "vova", "ira"], { yura: 7500, vova: 5000, ira: 7500 }), ["vova"]);
  // усі різні 10 / 20 / 30 — автоматичною може бути лише одна; беремо першу (найменшу), інші ручні
  assert.deepEqual(L.findManualShares(6000, ["a", "b", "c"], { a: 1000, b: 2000, c: 3000 }), ["b", "c"]);
  // дві рівні групи 30+30 і 20+20 зі 100.00 — автоматична група з меншою часткою, ручні a, b
  assert.deepEqual(L.findManualShares(10000, ["a", "b", "c", "d"], { a: 3000, b: 3000, c: 2000, d: 2000 }), ["a", "b"]);
  // зайва копійка не в того, кому її дав би splitEvenly (першому): 3.33 / 3.34 / 3.33 зі 10.00 —
  // рівним поділом це не отримати, тож автоматична лише 3.34 (b), а a і c ручні
  assert.deepEqual(L.findManualShares(1000, ["a", "b", "c"], { a: 333, b: 334, c: 333 }), ["a", "c"]);
  // один учасник і нульова витрата — ручних немає
  assert.deepEqual(L.findManualShares(1000, ["a"], { a: 1000 }), []);
  assert.deepEqual(L.findManualShares(0, ["a", "b"], { a: 0, b: 0 }), []);
});

test("findManualShares: ручні частки + splitRemainder відтворюють збережену витрату", () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 300; k++) {
    const ids = Array.from({ length: 1 + rnd(5) }, (_, i) => "u" + i);
    const shares = Object.fromEntries(ids.map(id => [id, rnd(3) ? 1 + rnd(20000) : 500]));
    const amount = L.sumShares(shares);
    const manual = L.findManualShares(amount, ids, shares);
    const fixed = Object.fromEntries(manual.map(id => [id, shares[id]]));
    assert.deepEqual(L.splitRemainder(amount, ids, fixed), shares);
    assert.ok(manual.length < ids.length, "хоча б одна частка лишається автоматичною");
  }
});

test("splitEvenly: сума часток завжди дорівнює сумі, частки відрізняються не більше ніж на 1 копійку", () => {
  for (let amount = 1; amount <= 2000; amount += 7) {
    for (let n = 1; n <= 7; n++) {
      const ids = Array.from({ length: n }, (_, i) => "u" + i);
      const parts = Object.values(L.splitEvenly(amount, ids));
      assert.equal(parts.reduce((s, v) => s + v, 0), amount, `${amount} / ${n}`);
      assert.ok(Math.max(...parts) - Math.min(...parts) <= 1, `${amount} / ${n}`);
    }
  }
});

test("resolveExpenseAmount: порожнє поле суми → сума часток, інакше — введена сума", () => {
  assert.equal(L.resolveExpenseAmount(null, { a: 1000, b: 250 }), 1250);
  assert.equal(L.resolveExpenseAmount(null, {}), 0);
  assert.equal(L.resolveExpenseAmount(3000, { a: 1000 }), 3000); // не підмінює введену суму
});

test("sanitizeAmountInput: у полі суми лишаються тільки цифри й один роздільник", () => {
  assert.equal(L.sanitizeAmountInput("12.34"), "12.34");
  assert.equal(L.sanitizeAmountInput("12,34"), "12.34");   // кома → крапка
  assert.equal(L.sanitizeAmountInput("1a2b"), "12");
  assert.equal(L.sanitizeAmountInput("-5"), "5");          // мінуса немає
  assert.equal(L.sanitizeAmountInput("1e5"), "15");        // експоненти немає
  assert.equal(L.sanitizeAmountInput(" 1 000 "), "1000");
  assert.equal(L.sanitizeAmountInput("1.2.3"), "1.23");    // лише перший роздільник
  assert.equal(L.sanitizeAmountInput("1.239"), "1.23");    // не більше 2 знаків після коми
  assert.equal(L.sanitizeAmountInput("7."), "7.");         // можна дописувати копійки
  assert.equal(L.sanitizeAmountInput(""), "");
  assert.equal(L.toCents(L.sanitizeAmountInput("12,5грн")), 1250);
});

test("createExpense: копіює частки (зміна чернетки не псує транзакцію)", () => {
  const draft = { a: 100 };
  const t = L.createExpense({ payer: "a", amount: 100, shares: draft });
  draft.a = 999;
  assert.equal(t.shares.a, 100);
});

test("createRepayment: валідація", () => {
  assert.deepEqual(L.createRepayment({ from: "a", to: "b", amount: 500 }), { type: "repayment", from: "a", to: "b", amount: 500, title: "" });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "a", to: "a", amount: 500 })), { to: "Оберіть іншого учасника, ніж «Від кого»." });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "a", to: "", amount: 500 })), { to: "Оберіть, кому повертають." });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "", to: "b", amount: 500 })), { from: "Оберіть, хто повертає." });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "a", to: "b", amount: -1 })), { amount: "Введіть суму." });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "a", to: "b", amount: NaN })), { amount: "Введіть суму." });
  assert.deepEqual(errorsOf(() => L.createRepayment({ from: "", to: "", amount: NaN })), {
    from: "Оберіть, хто повертає.", to: "Оберіть, кому повертають.", amount: "Введіть суму.",
  });
});

test("applyTransaction: витрата і повернення, без мутації вхідного балансу", () => {
  const start = {};
  const b1 = L.applyTransaction(start, { type: "expense", payer: "a", shares: { a: 1000, b: 1000, c: 1000 }, amount: 3000 });
  assert.deepEqual(start, {});
  assert.deepEqual(b1, { a: 2000, b: -1000, c: -1000 });
  const b2 = L.applyTransaction(b1, { type: "repayment", from: "b", to: "a", amount: 1000 });
  assert.deepEqual(b2, { a: 1000, b: 0, c: -1000 });
  assert.throws(() => L.applyTransaction({}, { type: "bogus" }), /Невідомий тип/);
});

test("сума всіх балансів завжди 0", () => {
  const { balance } = L.calculate([
    { type: "expense", payer: "a", shares: { a: 333, b: 333, c: 334 }, amount: 1000 },
    { type: "expense", payer: "c", shares: { b: 1999 }, amount: 1999 },
    { type: "repayment", from: "b", to: "a", amount: 333 },
  ]);
  assert.equal(Object.values(balance).reduce((s, v) => s + v, 0), 0);
});

test("mergeBudgets: пара — як один учасник у кроках погашення", () => {
  const exp = (payer, amount, shares) => ({ type: "expense", payer, amount, shares });
  const pair = [["yura", "ira"]];
  // Андрій заплатив 300.00 на чотирьох по 75.00: Андрій +225, Юра −75, Іра −75, Оля −75.
  const { balance } = L.calculate([exp("andriy", 30000, { andriy: 7500, yura: 7500, ira: 7500, olya: 7500 })]);
  // Без пар — троє окремо винні Андрію по 75.00
  assert.equal(L.settle(balance).length, 3);
  // Пара Юра + Іра: −75 + −75 = −150 — один переказ замість двох
  const merged = L.mergeBudgets(balance, pair);
  assert.deepEqual(merged.balance, { andriy: 22500, yura: -15000, olya: -7500 });
  assert.deepEqual(merged.members, { yura: ["yura", "ira"] });
  assert.deepEqual(L.settle(merged.balance), [
    { from: "yura", to: "andriy", amount: 15000 }, // Юра + Іра → Андрій
    { from: "olya", to: "andriy", amount: 7500 },
  ]);
});

test("mergeBudgets: усередині пари боргів немає, зовнішні — сумуються", () => {
  const exp = (payer, amount, shares) => ({ type: "expense", payer, amount, shares });
  const pair = [["yura", "ira"]];
  // Юра заплатив 100.00 за себе й Іру по 50.00: Юра +50, Іра −50 — без пари Іра винна Юрі, у парі — 0
  let { balance } = L.calculate([exp("yura", 10000, { yura: 5000, ira: 5000 })]);
  assert.deepEqual(L.settle(balance), [{ from: "ira", to: "yura", amount: 5000 }]);
  assert.deepEqual(L.settle(L.mergeBudgets(balance, pair).balance), []);
  // Юра заплатив 120.00 на трьох по 40.00: Юра +80, Іра −40, Оля −40 → пара +40, Оля −40
  ({ balance } = L.calculate([exp("yura", 12000, { yura: 4000, ira: 4000, olya: 4000 })]));
  assert.deepEqual(L.settle(L.mergeBudgets(balance, pair).balance), [{ from: "olya", to: "yura", amount: 4000 }]);
  // Повернення всередині пари нічого не змінює: Іра повернула Юрі 30.00
  ({ balance } = L.calculate([exp("yura", 12000, { yura: 4000, ira: 4000, olya: 4000 }), { type: "repayment", from: "ira", to: "yura", amount: 3000 }]));
  assert.deepEqual(L.mergeBudgets(balance, pair).balance, { yura: 4000, olya: -4000 });
});

test("mergeBudgets: дві пари й сім’я з трьох; без груп — баланс без змін", () => {
  const balance = { a: 1000, b: -300, c: -200, d: 500, e: -700, f: -300 };
  // групи: [a, b] → 700; [c, d, e] → −400; f окремо −300 (сума 0 зберігається)
  const merged = L.mergeBudgets(balance, [["a", "b"], ["c", "d", "e"]]);
  assert.deepEqual(merged.balance, { a: 700, c: -400, f: -300 });
  assert.deepEqual(merged.members, { a: ["a", "b"], c: ["c", "d", "e"] });
  assert.deepEqual(L.mergeBudgets(balance, []).balance, balance);
  // член групи без балансу (ще без транзакцій) — група все одно під ключем першого
  assert.deepEqual(L.mergeBudgets({ x: -500, y: 500 }, [["z", "x"]]).balance, { z: -500, y: 500 });
});

test("settle: простий випадок", () => {
  assert.deepEqual(L.settle({ a: 2000, b: -1000, c: -1000 }), [
    { from: "b", to: "a", amount: 1000 },
    { from: "c", to: "a", amount: 1000 },
  ]);
});

test("orderSteps: за тим, хто віддає, у порядку учасників; одержувачі теж у порядку учасників", () => {
  const steps = [
    { from: "c", to: "a", amount: 900 },
    { from: "b", to: "d", amount: 800 },
    { from: "c", to: "d", amount: 100 },
    { from: "b", to: "a", amount: 50 },
    { from: "e", to: "a", amount: 10 },
  ];
  // учасники в списку: a, b, c, d, e — спершу всі перекази b, потім c, потім e
  assert.deepEqual(L.orderSteps(steps, ["a", "b", "c", "d", "e"]), [
    { from: "b", to: "a", amount: 50 },
    { from: "b", to: "d", amount: 800 },
    { from: "c", to: "a", amount: 900 },
    { from: "c", to: "d", amount: 100 },
    { from: "e", to: "a", amount: 10 },
  ]);
  assert.equal(steps[0].from, "c", "вхідний масив не змінюється");
});

test("settle: нульові баланси — кроків немає", () => {
  assert.deepEqual(L.settle({}), []);
  assert.deepEqual(L.settle({ a: 0, b: 0 }), []);
});

test("settle: однакові суми розраховуються напряму (менше переказів)", () => {
  const steps = L.settle({ a: -1000, b: -500, c: 500, d: 1000 });
  assert.deepEqual(steps, [
    { from: "a", to: "d", amount: 1000 },
    { from: "b", to: "c", amount: 500 },
  ]);
});

test("settle: результат не залежить від порядку додавання учасників", () => {
  // Боржники й кредитори додані від меншого до більшого — без сортування вийшло б 3 перекази.
  const expected = [
    { from: "a", to: "d", amount: 1000 },
    { from: "b", to: "c", amount: 500 },
  ];
  assert.deepEqual(L.settle({ b: -500, a: -1000, c: 500, d: 1000 }), expected);
  assert.deepEqual(L.settle({ c: 500, d: 1000, b: -500, a: -1000 }), expected);
});

test("settle: незалежні компанії розраховуються кожна між собою (найкоротший список)", () => {
  // Готель: Іра заплатила 700.00 за Андрія (600.00) і Петра (100.00); Таксі: Марко заплатив 200.00 за Олю.
  // Баланси: Іра +700, Марко +200, Андрій −600, Оля −200, Петро −100.
  // Найбільший боржник → найбільшому кредитору дав би 4 перекази (Оля — і Ірі 100, і Марку 100);
  // найкоротше — 3: кожна компанія розраховується всередині себе.
  const { balance } = L.calculate([
    L.createExpense({ title: "Готель", payer: "ira", amount: 70000, shares: { andriy: 60000, petro: 10000 } }),
    L.createExpense({ title: "Таксі", payer: "marko", amount: 20000, shares: { olya: 20000 } }),
  ]);
  assert.deepEqual(L.settle(balance), [
    { from: "andriy", to: "ira", amount: 60000 },
    { from: "olya", to: "marko", amount: 20000 },
    { from: "petro", to: "ira", amount: 10000 },
  ]);
});

test("settle: шукає групи, що гасяться між собою, а не лише пари", () => {
  // a −300 і b −200 гасяться з c +500; d −400 — з e +150 і f +250 (інших груп із нульовою сумою тут немає).
  // Шість учасників, дві групи → 6 − 2 = 4 перекази.
  // Найбільший боржник → найбільшому кредитору дав би 5: d→c 400, a→c 100, a→f 200, b→f 50, b→e 150.
  assert.deepEqual(L.settle({ a: -300, b: -200, c: 500, d: -400, e: 150, f: 250 }), [
    { from: "a", to: "c", amount: 300 },
    { from: "d", to: "f", amount: 250 },
    { from: "b", to: "c", amount: 200 },
    { from: "d", to: "e", amount: 150 },
  ]);
});

/** Найбільша кількість груп із нульовою сумою, на які можна розбити баланси (перебором, для перевірки). */
function maxZeroGroups(values) {
  if (!values.length) return 0;
  const [first, ...rest] = values;
  let best = 0;
  // група з першим учасником — будь-яка підмножина решти, що разом із ним дає 0
  for (let mask = 0; mask < 1 << rest.length; mask++) {
    let sum = first;
    const others = [];
    rest.forEach((v, i) => { if (mask & (1 << i)) sum += v; else others.push(v); });
    if (sum === 0) best = Math.max(best, 1 + maxZeroGroups(others));
  }
  return best;
}

test("settle: завжди найменша можлива кількість переказів (перебір на 300 наборах)", () => {
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let run = 0; run < 300; run++) {
    // малі суми, щоб часто траплялися групи, які гасяться між собою
    const values = Array.from({ length: 2 + rnd(6) }, () => (rnd(9) - 4) * 100);
    values.push(-values.reduce((s, v) => s + v, 0));
    const balance = Object.fromEntries(values.map((v, i) => [`p${i}`, v]));
    const nonZero = values.filter(v => v !== 0);
    assert.equal(L.settle(balance).length, nonZero.length - maxZeroGroups(nonZero), JSON.stringify(balance));
  }
});

test("settle: багато учасників (понад точний пошук) — усе одно всі розраховані", () => {
  const balance = {};
  for (let i = 0; i < 30; i++) balance[`p${String(i).padStart(2, "0")}`] = (i % 2 ? 1 : -1) * (100 + i * 37);
  balance.p00 -= Object.values(balance).reduce((s, v) => s + v, 0);
  const after = { ...balance };
  for (const s of L.settle(balance)) { after[s.from] += s.amount; after[s.to] -= s.amount; }
  assert.ok(Object.values(after).every(v => v === 0));
});

test("рандомізовано: інваріанти розрахунку на 500 випадкових наборах", () => {
  let seed = 42;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const ids = ["a", "b", "c", "d", "e", "f"];
  for (let run = 0; run < 500; run++) {
    const people = ids.slice(0, 2 + rnd(5));
    const txs = [];
    for (let k = 0, n = 1 + rnd(8); k < n; k++) {
      if (rnd(4) === 0) {
        const from = people[rnd(people.length)];
        const to = people.filter(p => p !== from)[rnd(people.length - 1)];
        txs.push(L.createRepayment({ from, to, amount: 1 + rnd(50000) }));
      } else {
        const shares = {};
        for (const p of people) if (rnd(3)) shares[p] = 1 + rnd(50000);
        if (!Object.keys(shares).length) shares[people[0]] = 100;
        txs.push(L.createExpense({ payer: people[rnd(people.length)], amount: L.sumShares(shares), shares }));
      }
    }
    const { spent } = L.calculate(txs);
    // витрачено = сума всіх часток
    const totalShares = txs.filter(t => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    assert.equal(Object.values(spent).reduce((s, v) => s + v, 0), totalShares);
    // інваріанти — після кожної транзакції (баланс на кожному префіксі списку)
    for (let k = 1; k <= txs.length; k++) {
      const { balance } = L.calculate(txs.slice(0, k));
      const steps = L.settle(balance);
      const vals = Object.values(balance);
      assert.equal(vals.reduce((s, v) => s + v, 0), 0, "сума балансів = 0");
      assert.ok(vals.every(Number.isInteger), "баланси — цілі копійки");
      const after = { ...balance };
      for (const st of steps) {
        assert.ok(st.amount > 0 && st.from !== st.to);
        assert.ok(balance[st.from] < 0 && balance[st.to] > 0, "платить боржник, отримує кредитор");
        after[st.from] += st.amount; after[st.to] -= st.amount;
      }
      assert.ok(Object.values(after).every(v => v === 0), "після кроків усі розраховані");
      const nonZero = vals.filter(v => v !== 0).length;
      assert.ok(steps.length <= Math.max(0, nonZero - 1), "переказів не більше ніж учасників з боргом - 1");
    }
  }
});

test("settle: після виконання всіх кроків усі баланси нульові", () => {
  const balance = { a: 1234, b: -567, c: -667, d: 300, e: -300 };
  const after = { ...balance };
  for (const s of L.settle(balance)) { after[s.from] += s.amount; after[s.to] -= s.amount; }
  assert.ok(Object.values(after).every(v => v === 0));
  assert.equal(balance.a, 1234, "вхідний баланс не мутується");
});

test("calculate: немає похибок плаваючої коми (0.10 + 0.20)", () => {
  const { balance } = L.calculate([
    { type: "expense", payer: "a", shares: { b: L.toCents(0.1), c: L.toCents(0.2) }, amount: L.toCents(0.1) + L.toCents(0.2) },
  ]);
  assert.deepEqual(balance, { a: 30, b: -10, c: -20 });
  assert.equal(L.formatMoney(balance.a), "0.30");
  assert.equal(L.settle(balance).length, 2);
});

test("calculate: кінцевий баланс, остаточні кроки й витрати кожного учасника", () => {
  const txs = [
    L.createExpense({ payer: "a", amount: 3000, shares: { a: 1000, b: 1000, c: 1000 }, title: "Продукти" }),
    L.createExpense({ payer: "b", amount: 1200, shares: { a: 600, c: 600 }, title: "Таксі" }),
    L.createRepayment({ from: "c", to: "a", amount: 1000 }),
  ];
  // баланси після 1-ї, 2-ї і всіх трьох транзакцій (пораховано вручну)
  assert.deepEqual(L.calculate(txs.slice(0, 1)).balance, { a: 2000, b: -1000, c: -1000 });
  assert.deepEqual(L.calculate(txs.slice(0, 2)).balance, { a: 1400, b: 200, c: -1600 });
  const result = L.calculate(txs);
  assert.deepEqual(Object.keys(result).sort(), ["balance", "spent"]); // лише те, що показує сторінка
  assert.deepEqual(result.balance, { a: 400, b: 200, c: -600 });
  assert.deepEqual(L.settle(result.balance), [
    { from: "c", to: "a", amount: 400 },
    { from: "c", to: "b", amount: 200 },
  ]);
  // Повернення боргу не входить у "витрачено"
  assert.deepEqual(result.spent, { a: 1600, b: 1000, c: 1600 });
});

test("calculate: без транзакцій — ніхто нікому не винен, ніхто нічого не витратив", () => {
  const { balance, spent } = L.calculate([]);
  assert.deepEqual(balance, {});
  assert.deepEqual(spent, {});
  assert.deepEqual(L.settle(balance), []);
});

test("calculate: повне погашення → кроків немає", () => {
  const { balance } = L.calculate([
    L.createExpense({ payer: "a", amount: 2500, shares: { b: 2500 } }),
    L.createRepayment({ from: "b", to: "a", amount: 2500 }),
  ]);
  assert.deepEqual(L.settle(balance), []);
});

test("isUserInvolved", () => {
  const txs = [
    L.createExpense({ payer: "a", amount: 100, shares: { b: 100 } }),
    L.createRepayment({ from: "c", to: "d", amount: 100 }),
  ];
  for (const id of ["a", "b", "c", "d"]) assert.equal(L.isUserInvolved(id, txs), true, id);
  assert.equal(L.isUserInvolved("e", txs), false);
});
