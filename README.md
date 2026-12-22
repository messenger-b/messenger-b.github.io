# Messenger B

Учебный мессенджер/PWA для класса: личные и групповые чаты, объявления, друзья, расписание, домашние задания и персонализация. GitHub Pages + Supabase Auth/PostgreSQL/RLS/Realtime/Storage/Edge Functions.

- Production: https://messenger-b.github.io/
- Repo: https://github.com/messenger-b/messenger-b.github.io
- Supabase: Messenger B (`snpdhynodoetuknfvpob`)
- Точный развёрнутый SHA проверяйте в GitHub Pages deployment.

## Клиентская версия 20261223.3
- Alce удалён из навигации, HTML, CSS, JS, клиентских API и polling по решению владельца от 23.12.2026.
- PWA: строгие ключи кэша, изоляция OAuth, обновление версии ресурсов, исправление Push-обработчиков.
- Realtime: последовательное удаление старых каналов, игнорирование устаревших событий.
- Чаты: поиск с очисткой, Ctrl/Cmd+K, доступная клавиатурная навигация, отсутствие ненужной перерисовки одинакового списка.

## Проверки
```sh
node --test scripts/*.test.mjs
```
Синтаксис JS и клиентские тесты запускаются в GitHub Actions. Unit/VM tests не подтверждают фактическую доставку Push, сетевую latency или физический Android/iOS QA.

## Безопасность и эксплуатация
- `messenger-files` остаётся private. Не менять Storage на Public.
- Не раскрывать service-role keys, пароли, подписанные URL, PIN, Push endpoints и пользовательские данные.
- SQL migrations должны сверяться с журналом Supabase. `supabase-schema.sql` — историческая v9-схема, не запускать на production.
- Исторические записи и миграции Alce сохранены для аудита; не применять ожидающую миграцию Alce и не возобновлять развитие этого модуля. Архивирование его backend-доступа и удаление данных — отдельный этап. Документация: [retirement](docs/ALCE_RETIREMENT_RU.md).
- Messenger B Control архивирован владельцем 01.12.2026; не восстанавливать. Серверный MCP backend и проектная память не являются пользовательским модулем Alce.

## Следующие проверки
1. Два тестовых аккаунта: отправка, получение, reconnect, реакции, вложения, разграничение доступа.
2. Браузерный и физический Android/iOS QA, foreground/background/closed Push.
3. PostgreSQL advisor: профилирование фактических запросов, проверка SECURITY DEFINER и CSP; защита от скомпрометированных паролей.
