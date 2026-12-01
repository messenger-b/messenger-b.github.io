# AL-001 — регламент изолированной технической валидации

**Состояние:** тестовая инфраструктура подготовлена. Результаты pgTAP и Storage HTTP E2E не заявляются до успешного выполнения ручного workflow GitHub Actions.

## Модель безопасности

- GitHub Actions запускает новый локальный Supabase stack на одноразовом runner.
- Единственные обращения к production — чтение migration history и schema-only dump схемы `public`.
- Production migrations, INSERT/UPDATE/DELETE, загрузка файлов, Auth-операции, деплой Edge Functions и изменение настроек не выполняются.
- Dump не содержит строк таблиц и не загружается в GitHub artifacts. В artifacts сохраняются только логи тестирования.
- Миграции PR #15 и PR #16 применяются только к локальной disposable базе.
- Supabase development branch не создаётся; расходов на её compute нет.

## Однократная настройка GitHub

Создать защищённое GitHub Environment с именем `alce-schema-readonly`:

1. Включить обязательное подтверждение владельцем репозитория перед использованием Environment.
2. Добавить Environment secret `ALCE_SCHEMA_DUMP_DB_URL`.
3. Значение должно быть PostgreSQL URI выделенной read-only роли через прямое подключение или session pooler. Transaction pooler не использовать.
4. Роль должна иметь право чтения `supabase_migrations.schema_migrations` и метаданных, необходимых для schema-only dump схемы `public`. Права записи ей не нужны и не должны выдаваться.
5. Создать label `alce-validation-approved` в репозитории и добавить его к PR #16 только после настройки Environment и проверки read-only secret. Именно этот label разрешает запуск тестового job по событию pull_request.
6. Не помещать URI в repository variables, workflow output, artifacts или файлы репозитория.

Создание отдельной read-only роли в production является изменением production security configuration. В рамках текущего задания оно не выполняется. Если готовой read-only учётной записи нет, работу следует остановить и запросить отдельное разрешение владельца на создание строго ограниченной роли. Нельзя подменять её postgres/service-role credentials. Если для schema-only dump CLI/pg_dump потребует SELECT на реальные пользовательские таблицы, не расширять права автоматически: остановить workflow и получить отдельное решение владельца. Тестовый workflow не должен выгружать строки таблиц.

## Проверка исходного baseline

Перед dump workflow проверяет production migration history:

- последняя версия должна быть `20261130210534`;
- PR #16 event logger / assignment guard `20261201131228` не должна быть применена;
- PR #15 reviewer service scope `20261201190000` не должна быть применена.

При любом расхождении workflow останавливается. Нельзя просто обновить ожидаемую версию: сначала нужно исследовать новую миграцию и согласовать baseline.

Workflow использует `supabase/setup-cli@v3` с каналом `v3.stable`; точная версия CLI записывается в лог запуска. В CLI v3 команды БД по умолчанию локальные, поэтому единственная удалённая команда явно использует `--remote` и выполняет только schema dump. Supabase CLI `db dump` запускается с `--schema public`. CLI исключает управляемые платформой схемы `auth` и `storage`; они предоставляются локальным stack. Dump содержит только структуру, без строк production-таблиц.

Пользовательский Auth trigger на `auth.users` восстанавливается по production catalog. Alce Storage INSERT policy пересоздаётся в disposable базе с тем же предикатом и ограничениями, сверенными с `pg_policies` production на 1 декабря 2026 года; production policy не изменяется. Целевая Storage SELECT policy создаётся миграцией PR #15. Bucket `alce-private` создаётся как private через локальный Storage API.

## Порядок выполнения в локальной среде

1. Запустить одноразовый Supabase stack.
2. Восстановить production public schema snapshot в локальную базу.
3. Восстановить зафиксированные Auth trigger и Alce Storage INSERT policy.
4. Применить миграцию PR #16 `20261201131228...`.
5. Применить миграцию PR #15 `20261201190000...`.
6. Создать private bucket `alce-private` в локальном Storage.
7. Выполнить pgTAP-файлы:
   - `alce_access_behavior.sql` — 41 assertion;
   - `alce_event_log_behavior.sql` — 15 assertions;
   - `alce_reviewer_single_service_scope.sql` — 8 assertions.
8. Запустить `scripts/alce-storage-e2e.mjs` против локальных HTTP API Auth, PostgREST и Storage.
9. Сохранить SQL/HTTP логи как GitHub Actions artifact и остановить локальный stack.

## Покрытие Storage HTTP E2E

Node-сценарий создаёт только синтетические локальные аккаунты и заявления. Все запросы выполняются напрямую к HTTP API, без интерфейса Messenger B:

- заявитель загружает и читает собственный документ;
- заявитель не читает документ другого заявителя;
- два активных проверяющих одного направления читают документ неназначенного заявления;
- проверяющий другого направления и посторонний пользователь получают отказ;
- краткоживущая signed URL работает до истечения срока и перестаёт работать после;
- после истечения срока авторизованный проверяющий может получить новую ссылку;
- чужому заявителю и проверяющему другого направления signed URL не выдаётся;
- после назначения доступ сохраняется у назначенного проверяющего, а другой проверяющий теряет прямой доступ и возможность получить новую ссылку;
- ранее выданная signed URL проверяется отдельно: как bearer-ссылка она может оставаться действительной до собственного TTL, даже если права пользователя после выдачи изменились. Это ограничение фиксируется как остаточный риск, а не скрывается тестом;
- прямые PostgREST SELECT-запросы ограничены RLS;
- прямой вызов SECURITY DEFINER RPC отклоняет проверяющего другого направления;
- прямые PostgREST PATCH-запросы на workflow-поля в HTTP harness пока не добавлены. Их SQL-level ограничения проверяются pgTAP/DB privileges; это остаётся отдельным пробелом HTTP coverage.

Workflow проверяет каждое условие и завершается ошибкой при любом провале. Синтетические записи существуют только в одноразовой локальной базе runner и уничтожаются вместе с job.

## Ручной запуск

Для первого запуска, пока PR #16 не слит, workflow запускается событием `pull_request`: после настройки Environment/secret владелец создаёт label `alce-validation-approved` и добавляет его к PR #16. Это явное разрешение запуска; GitHub Environment дополнительно требует reviewer approval. `workflow_dispatch` оставлен для последующих запусков после появления workflow в default branch и не является способом запустить ещё не слитый workflow из ветки PR.

Artifact `alce-validation-logs-<run_id>` содержит проверку production migration baseline, восстановление схемы, логи каждой миграции, три pgTAP-лога и Storage HTTP E2E.

## Критерии приёмки

AL-001 остаётся OPEN, пока одновременно не выполнены условия:

- все 64 pgTAP assertions прошли;
- все Storage HTTP E2E assertions прошли;
- SQL-логи показывают полные планы 41 + 15 + 8 без строк `not ok`;
- workflow run и его artifact просмотрены;
- найденные дефекты исправлены отдельными коммитами в существующей ветке PR #16, после чего полный workflow повторно прошёл.

Успешный статический анализ, клиентский CI, восстановление схемы или сам факт существования PR не закрывают AL-001.
