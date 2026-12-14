const test = require("node:test");
const assert = require("node:assert/strict");
const Theme = require("../js/theme.js");

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: k => { delete data[k]; },
  };
}

test("resolveTheme: system бере тему з ОС", () => {
  assert.equal(Theme.resolveTheme("system", true), "dark");
  assert.equal(Theme.resolveTheme("system", false), "light");
});

test("resolveTheme: явний вибір перекриває систему", () => {
  assert.equal(Theme.resolveTheme("light", true), "light");
  assert.equal(Theme.resolveTheme("dark", false), "dark");
});

test("resolveTheme: невідоме значення → як system", () => {
  assert.equal(Theme.resolveTheme("purple", true), "dark");
  assert.equal(Theme.resolveTheme(null, false), "light");
});

test("readPreference: за замовчуванням system", () => {
  assert.equal(Theme.readPreference(memoryStorage()), "system");
  assert.equal(Theme.readPreference(memoryStorage({ [Theme.STORAGE_KEY]: "dark" })), "dark");
  assert.equal(Theme.readPreference(memoryStorage({ [Theme.STORAGE_KEY]: "garbage" })), "system");
  assert.equal(Theme.readPreference(null), "system");
});

test("savePreference: зберігає вибір, system — очищає", () => {
  const s = memoryStorage();
  Theme.savePreference(s, "dark");
  assert.equal(s.data[Theme.STORAGE_KEY], "dark");
  Theme.savePreference(s, "system");
  assert.equal(Theme.STORAGE_KEY in s.data, false);
});

test("savePreference: не падає, якщо localStorage недоступний", () => {
  const broken = { setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
  assert.equal(Theme.savePreference(broken, "light"), "light");
});
