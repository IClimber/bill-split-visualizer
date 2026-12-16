# Bill Split Visualizer

Облік спільних витрат і покроковий розрахунок, хто кому скільки винен.

## Структура

```
index.html            розмітка
css/styles.css        стилі + світла/темна теми (CSS-змінні)
js/logic.js           чиста логіка розрахунку (без DOM), суми в копійках
js/theme.js           перемикач теми: Авто (як у системі) / Світла / Темна
js/app.js             робота з інтерфейсом
js/link.js            усі дані ↔ короткий рядок для посилання (#…)
tests/*.test.js       юніт-тести (node:test, без залежностей)
tests/e2e/*.spec.js   E2E-тести в браузері (Playwright)
```

Сайт статичний: працює і через `index.html` локально, і на GitHub Pages без збірки.

## Тести

```bash
npm test                 # юніт-тести, потрібен лише Node 18+
npm install              # один раз, для E2E
npx playwright install chromium
npm run test:e2e         # тести в браузері
```
