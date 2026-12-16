const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");
const Link = require("../js/link.js");

/** Генератор id як у застосунку, але передбачуваний: u1, u2, … */
function idCounter() {
  let n = 0;
  return () => `u${++n}`;
}

/** Учасники з id = ім’я (так у тестах простіше писати транзакції). budget — однаковий рядок для пари. */
const person = (name, budget) => (budget ? { id: name, name, budget } : { id: name, name });

// Оля, Петро, Іра, Марко; Петро + Іра — спільний бюджет
const USERS = [person("Оля"), person("Петро", "b"), person("Іра", "b"), person("Марко")];
const TRANSACTIONS = [
  // порівну на трьох: по 100.00
  L.createExpense({ title: "Піца", payer: "Оля", amount: 30000, shares: { Оля: 10000, Петро: 10000, Іра: 10000 } }),
  // порівну на трьох із зайвою копійкою: 33.34 / 33.33 / 33.33 — зайва першому за порядком учасників
  L.createExpense({ title: "Таксі", payer: "Петро", amount: 10000, shares: { Оля: 3334, Петро: 3333, Марко: 3333 } }),
  // лише на себе
  L.createExpense({ title: "Кава", payer: "Іра", amount: 4550, shares: { Іра: 4550 } }),
  // нерівні частки: 100.00 і 250.05 (порівну було б 175.03 / 175.02)
  L.createExpense({ title: "Готель", payer: "Марко", amount: 35005, shares: { Оля: 10000, Марко: 25005 } }),
  // повернення без назви
  L.createRepayment({ from: "Оля", to: "Марко", amount: 12345 }),
];

const EXPECTED_TEXT = [
  "Оля\tПетро\tІра\tМарко",
  "12",
  "Піца\t0\t300\t012",
  "Таксі\t1\t100\t013",
  "Кава\t2\t45.5",
  "Готель\t3\t100,250.05\t03",
  "\t0>3\t123.45",
].join("\n");

/** Дані без id: учасники за іменами, пари — масиви імен, транзакції з іменами замість id. Для порівняння після розбору. */
function byNames({ users, transactions }) {
  const name = id => users.find(u => u.id === id).name;
  const pairs = {};
  for (const u of users) if (u.budget) (pairs[u.budget] ||= []).push(u.name);
  return {
    names: users.map(u => u.name),
    budgets: Object.values(pairs),
    transactions: transactions.map(t => (t.type === "repayment"
      ? { ...t, from: name(t.from), to: name(t.to) }
      : { ...t, payer: name(t.payer), shares: Object.fromEntries(Object.entries(t.shares).map(([id, v]) => [name(id), v])) })),
  };
}

const BROKEN = /пошкоджене/;

test("encodeState: учасники, пари, рівний поділ лише сумою, нерівний — частками, повернення", () => {
  assert.equal(Link.encodeState(USERS, TRANSACTIONS), EXPECTED_TEXT);
});

test("encodeState: без пар і транзакцій — імена й порожній рядок бюджетів", () => {
  assert.equal(Link.encodeState([person("А"), person("Б")], []), "А\tБ\n");
});

test("encodeState: табуляція й переноси в назві стають пробілом", () => {
  const t = { type: "repayment", from: "А", to: "Б", amount: 100, title: "раз\tдва\nтри" };
  assert.equal(Link.encodeState([person("А"), person("Б")], [t]), "А\tБ\n\nраз два три\t0>1\t1");
});

test("decodeState: відтворює учасників, пари й транзакції з новими id", () => {
  const decoded = Link.decodeState(EXPECTED_TEXT, idCounter());
  assert.deepEqual(decoded.users.map(u => u.id).slice(0, 4), ["u1", "u2", "u3", "u4"]);
  assert.deepEqual(byNames(decoded), byNames({ users: USERS, transactions: TRANSACTIONS }));
});

test("decodeState: розрахунок після розбору той самий, що й до", () => {
  const decoded = Link.decodeState(Link.encodeState(USERS, TRANSACTIONS), idCounter());
  const name = id => decoded.users.find(u => u.id === id).name;
  const { balance } = L.calculate(decoded.transactions);
  // Оля: +300 −100 −33.34 −100 +123.45 = 190.11; Петро: −100 +100 −33.33 = −33.33; Іра: −100 +45.50 −45.50 = −100;
  // Марко: −33.33 +350.05 −250.05 −123.45 = −56.78
  assert.deepEqual(Object.fromEntries(Object.entries(balance).map(([id, v]) => [name(id), v])),
    { Оля: 19011, Петро: -3333, Іра: -10000, Марко: -5678 });
});

test("decodeState: понад 36 учасників — номери з двох символів", () => {
  const users = Array.from({ length: 40 }, (_, i) => person(`Учасник ${i}`));
  const transactions = [
    L.createExpense({ title: "Обід", payer: "Учасник 39", amount: 300, shares: { "Учасник 0": 100, "Учасник 37": 100, "Учасник 39": 100 } }),
  ];
  const text = Link.encodeState(users, transactions);
  assert.equal(text.split("\n")[2], "Обід\t13\t3\t001113"); // 39 = "13", 0 = "00", 37 = "11"
  assert.deepEqual(byNames(Link.decodeState(text, idCounter())), byNames({ users, transactions }));
});

test("decodeState: пошкоджені дані — помилка", () => {
  const bad = [
    "",                                // немає імен
    "Оля\tоля\n",                      // однакові імена
    "Оля\tПетро\n0",                   // пара з одного учасника
    "Оля\tПетро\tІра\n01\t12",         // учасник у двох парах
    "Оля\tПетро\n\nПіца\t2\t100",      // платника з номером 2 немає
    "Оля\tПетро\n\nПіца\t0\t1.234",    // три знаки після крапки
    "Оля\tПетро\n\nПіца\t0\t-5",       // від’ємна сума
    "Оля\tПетро\n\nПіца\t0\t1,2\t0",   // часток більше, ніж учасників
    "Оля\tПетро\n\nПіца\t0\t1,2",      // частки без списку учасників
    "Оля\tПетро\n\nПіца\t0\t10\t00",   // учасник двічі
    "Оля\tПетро\n\nПіца\t01\t10",      // два платники
    "Оля\tПетро\n\nПіца\t0",           // немає суми
    "Оля\tПетро\n\nПіца\t0\t10\t01\tзайве",
    "Оля\tПетро\n\n\t0>0\t10",         // повернення самому собі
    "Оля\tПетро\n\n\t0>1\t10\t01",     // зайве поле в поверненні
    "Оля\tПетро\n\n",                  // порожній рядок транзакції
  ];
  for (const text of bad) assert.throws(() => Link.decodeState(text, idCounter()), BROKEN, JSON.stringify(text));
});

test("packState / unpackState: версія, лише символи base64url, розбір назад", async () => {
  const packed = await Link.packState(USERS, TRANSACTIONS);
  assert.match(packed, /^1[A-Za-z0-9_-]+$/);
  assert.ok(packed.length < EXPECTED_TEXT.length * 2, "стиснуто менше, ніж кирилиця в %-кодуванні");
  assert.deepEqual(byNames(await Link.unpackState(packed, idCounter())), byNames({ users: USERS, transactions: TRANSACTIONS }));
});

test("unpackState: інша версія, не base64url, не deflate — помилка", async () => {
  const packed = await Link.packState(USERS, TRANSACTIONS);
  for (const bad of ["", "2" + packed.slice(1), "1", "1!!!!", "1AAAAAAA", packed.slice(0, 20)]) {
    await assert.rejects(Link.unpackState(bad, idCounter()), BROKEN, bad);
  }
});
