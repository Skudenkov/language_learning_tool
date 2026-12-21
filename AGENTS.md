# Карта проекта для Codex

Тренажёр — одна страница [trainer.html](trainer.html). Начинай с нужной строки таблицы, а не с чтения всего проекта. Пути ниже относительно корня. Ищи вызовы по имени функции или DOM id через `rg -n`.

## Где менять тренажёр

| Задача | Файлы и точки входа |
| --- | --- |
| Разметка, кнопки, контейнеры | `trainer.html`; порядок подключения скриптов — в конце страницы |
| Оформление, тёмная тема, мобильная вёрстка | `css/trainer.css`, классы Tailwind в разметке и динамических шаблонах |
| Запуск и кнопки карточки | `js/core/app.js` → `initApp`, `bindEvents` |
| Языки, категории, формы, начальные значения | `js/core/state.js` → `state`, `LANG_META` |
| Сохранение настроек и обработчики | `js/core/settings.js`; общие операции с localStorage — `js/shared/shared.js` |
| Выбор языка и режима, стартовые экраны | `js/core/router.js` → `launchTrainingWithMode`, `bindNavigationEvents`, `renderAll` |
| Очередь, переход дальше, «Не знаю» | `js/core/session.js` → `rebuildQueueAndNext`, `goToNextCard`, `handleDontKnow` |
| Загрузка словарей, синхронизация прогресса и флагов | `js/core/dictionary.js`; HTTP и авторизация — `js/shared/firebase-client.js` |
| Повторения и оценка ответа | `js/core/reviews.js` — применение к карточкам и формам; `js/shared/fsrs.js` — общий планировщик |
| Озвучка, голоса, таймер автоперехода | `js/core/speech.js` |
| Разбор фраз, местоимения, пропуски в глаголах | `js/core/phrases.js`; нормализация и перемешивание — `js/core/utils.js` |
| Перевод, письмо, диктант, аудирование, контекст | `js/modes/vocabulary.js` → `buildVocabTask`, проверка и показ; маска примера — `js/modes/context.js` |
| Неправильные глаголы | `js/modes/irregular.js` — формы; `js/modes/irregular-context.js` — примеры, варианты и проверка |
| Собери предложение · NL | `js/modes/sentence-trainer.js`; разбор — `js/shared/sentence-grammar-nl.js`; данные — `Sentence_tasks_nl.json` |
| Общая часть карточки, пустое состояние, значки | `js/ui/prompt.js` → `renderPromptAndOptions` передаёт DOM-элементы в рендерер режима |
| Ошибки ввода и флаги | `js/ui/feedback.js` |
| Меню, фильтры, словари в меню, статистика | `js/ui/drawer.js`, `js/ui/dictionaries.js`, `js/ui/stats.js` |
| Клавиши | `js/ui/keyboard.js` — Escape и Enter общего поля; специальные поля — в соответствующем режиме |

## Общие части и ограничения

- Соседние приложения: `Dictionary app.html` и `Irreguliere verba.html`. При изменении общих файлов проверь их потребителей. NL-разметка и цвета общие: `js/shared/nl-markup.js`, `css/nl-grammar.css`. Миграция данных: `scripts/migrate-nl.mjs`.
- Поддерживай открытие через `file://` без сборки: обычные скрипты, относительные пути. Не рассчитывай на доступность соседних файлов через fetch. Firebase, Tailwind CDN и веб-шрифты требуют сети.
- Модули используют общий объект `state`. В скриптах с замыканием список доступных извне имён указан в начале файла. Обработчики запускаются после загрузки скриптов через DOMContentLoaded. Не дублируй подписки при перерисовке.
- При изменении путей проверь `.github/workflows/pages.yml`: сайт публикует тренажёр как index.html и trainer.html, копирует css/ и js/ целиком, корневые ресурсы — по списку.
- `Refactoring/` — планы и макеты, не исполняемый код.

## Проверка

- `npm test` — Vitest (`QA/vitest.config.js`, `QA/tests/`): FSRS, Firebase, логика тренажёра, разметка и миграция NL.
- `npm run test:e2e` — Playwright, Chromium и локальный сервер Python (`QA/server.py`, настройки в `QA/playwright.config.js`). Данные для браузерных тестов — `QA/tests/e2e/fixtures.js`.
- Для одной области: `npm run test:e2e -- QA/tests/e2e/trainer-local.spec.js` (запуск через file:// с заблокированной сетью) или подставь нужный файл из `QA/tests/e2e/`.
- Запускай npm-команды из корня проекта. Результаты Playwright в `QA/test-results/` не добавляй в Git.

### Покрытие и поведенческие проверки

- `npm run test:coverage` запускает Vitest и Playwright на временной копии приложения со счётчиками Istanbul. Нужен свободный порт 4173. Отчёт — `QA/coverage/index.html`, сводка — `QA/coverage/coverage-summary.json`. Отчёт и временные файлы не коммить. При падении теста проверь статус запуска: отчёт может быть неполным.
- Сборщик: `QA/coverage.mjs`, контексты VM — `QA/coverage-setup.js`, дочерние процессы миграции — `QA/coverage-cli.mjs`. Считаются JS в корневых HTML, `js/` и `scripts/`, включая анонимные функции. Вызов функции сам по себе не доказывает правильность результата.
- Для браузерных тестов импортируй `test` и `expect` из `QA/tests/e2e/fixtures.js`. Используй `mockBackend` для запросов к Firebase. Если тест сам закрывает дополнительную вкладку, вызови `await collectCoverage(tab)` перед закрытием.
- `QA/tests/trainer.test.js` — правила и очереди; `QA/tests/firebase.test.js` — REST-клиент. В `QA/tests/e2e/`: `practice.spec.js` — действия ученика, `backend.spec.js` — форматы данных, отказы и повторная синхронизация, `editors.spec.js` — редакторы, экспорт и конфликты версий, `integration.spec.js` — переход от словаря к тренировке и сохранению результата.
