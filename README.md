# Messenger B

**Актуальный снимок:** 1 декабря 2026 года  
**Репозиторий:** https://github.com/messenger-b/messenger-b.github.io  
**Production site:** https://messenger-b.github.io/  
**Supabase project:** Messenger B · ref `snpdhynodoetuknfvpob` · eu-west-1

Messenger B — учебный мессенджер/PWA для 7 «Б» класса. Клиент публикуется через GitHub Pages; Supabase предоставляет Auth, PostgreSQL, RLS, Realtime, Storage и Edge Functions. Alce — модуль заявлений, назначений проверяющих и журнала обработки.

> **Архивное решение владельца от 2026-12-01:** Messenger B Control (включая v2) заброшен и не является актуальным или доступным инструментом. Не устанавливать, не использовать, не рекомендовать и не пытаться восстанавливать его без отдельного прямого запроса владельца. Архивные plugin IDs: `plugins_6b0d72f0aee0819194e8ef079f2b753f`, `plugins_6b0e99e805c4819198451ccc0f8d1ccd`. Проект обслуживается штатными подключениями GitHub, Supabase, Browser/TinyFish и другими доступными средствами.

## Текущая архитектура

- **Web/PWA:** `index.html`, `app.js`, `supabase-bridge.js`, `styles.css`, `sw.js`.
- **Supabase:** PostgreSQL + Auth + Realtime + Storage; роли и доступ к строкам ограничиваются RLS и проверяемыми RPC.
- **Push:** Edge Function `send-web-push` принимает авторизованный запрос и маршрутизирует Web Push/FCM.
- **Internal project memory:** закрытая схема `project_internal`, Agents.md, memory entries и canonical task registry.
- **Alce:** `alce_applications`, `alce_reviewers`, `alce_application_events`, private bucket `alce-private`.

## Текущая версия и синхронизация

- Проверенный release snapshot: 1 декабря 2026 года. Для точного актуального SHA используйте историю ветки `main` в GitHub; не фиксируйте старый HEAD в статической документации.
- GitHub Pages build для этого commit завершился успешно.
- Локальные JS asset versions: `20261201.14`; Service Worker cache: `messenger-b-shell-20261201-14`.
- Новые сообщения запрашиваются polling примерно раз в 1 секунду; прочие состояния — примерно раз в 4 секунды. Это параметры исходного кода, не измеренная end-to-end latency.
- Supabase Realtime остаётся основным каналом живых обновлений.
- PR #6, #7 и #8 слиты: Alce reviewer RPC, OAuth-protected MCP и PWA cache-bust.
- Физические Android/iPhone тесты и реальные Push E2E остаются обязательными и не считаются выполненными статическими проверками.

## Безопасность

- `messenger-files` и `alce-private` — private buckets. Не переключайте их обратно в Public.
- Вложения чата читаются только участниками соответствующего чата; доступ к аватарам отдельно проверяется политикой профиля.
- Клиент не имеет прямого доступа к строкам `poll_votes`; агрегаты голосования выдаются RPC.
- Прямой UPDATE Alce workflow fields `status`, `assigned_reviewer_id`, `public_message` отозван у authenticated. Обработка выполняется через `public.alce_process_application`, где проверяющий определяется из `auth.uid()`.
- Закрытая схема `project_internal` не открыта ролям anon/authenticated/service_role. Доступ к ней выполняется только через проверенные allowlist RPC и штатные интеграции.
- Не помещать в GitHub, код клиента или документы пароли, access/refresh tokens, service-role keys, VAPID/FCM private secrets, PIN-коды и полные Push endpoints.

## MCP backend — не использовать как Messenger B Control

Защищённый серверный endpoint `mcp-secure` и OAuth-инфраструктура остаются в Supabase как сохранённая инфраструктура/история. Однако клиентский плагин Messenger B Control не был успешно зарегистрирован в ChatGPT: его MCP-инструменты не появились в доступном реестре, а authenticated `initialize/tools/list` через ChatGPT не подтверждены.

**Не считать Messenger B Control рабочим интерфейсом к этому backend.** Не подключать и не восстанавливать его автоматически. Использовать другие штатные интеграции для чтения GitHub, Supabase и браузерных источников. Не выдавать результаты этих интеграций за вызовы Messenger B Control. Сам backend, OAuth-настройки, Edge Functions и старые grants этим решением не удаляются и не меняются.

## Работа с Supabase migrations

- Все адресные изменения production должны иметь отдельный файл в `supabase/migrations/`.
- Применяйте миграции по порядку и сверяйте версию с `supabase_migrations.schema_migrations`.
- Проверяйте схему, RLS, grants и call sites до изменения. После DDL — повторно проверяйте права и выполняйте безопасные role tests.
- Для тестов Alce используйте только синтетические записи и транзакционные rollback.
- Не запускайте полный SQL baseline на существующей production базе без отдельного плана миграции и резервной копии.

### Legacy baseline — важно

Файл [supabase-schema.sql](supabase-schema.sql) — историческая полная схема Messenger B v9. Он содержит старое создание публичного Storage bucket и широкие политики чтения. **Не запускайте этот файл на текущей production базе.** Для текущей системы используйте только проверенные адресные миграции из `supabase/migrations/`.

## Документы

- [Архивная техническая заметка о MCP backend](MCP_SETUP_RU.md) — не является инструкцией по установке/использованию Messenger B Control.
- [Процесс Alce](ALCE_WORKFLOW_RU.md)
- [Настройка private Storage Alce](ALCE_STORAGE_SETUP_RU.md)
- [Security hardening snapshot](SECURITY_HARDENING_20261201.md)
- [Установка v21.7 / Alce](INSTALL_V21_7_RU.md)

## Открытые критические проверки

1. Измерить реальную latency сообщений и reconnect на двух или более тестовых аккаунтах.
2. Выполнить физический Android/iPhone QA.
3. Проверить реальные системные Push для сообщений и реакций в foreground/background/closed PWA.
4. Пройти Alce E2E по четырём направлениям с синтетическими данными и private file lifecycle.
5. MCP-001 для подключения Messenger B Control отменена владельцем 2026-12-01; не возобновлять без отдельного прямого запроса. Серверный backend не считается клиентским инструментом ChatGPT.
6. Включить leaked-password protection в Supabase Auth Dashboard.
7. Завершить пофункциональный review SECURITY DEFINER и CSP.
8. Уточнить решения владельца по reviewer queue/admin scope, Google Form, retention и критериям массового запуска.

См. canonical task registry v5 в закрытой схеме Supabase `project_internal`.
