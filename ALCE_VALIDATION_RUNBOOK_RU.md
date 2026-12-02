# AL-001 — регламент безопасной технической валидации

**Задача:** AL-001-VALIDATION  
**Приоритет:** P0  
**Статус:** OPEN — архитектура ожидает независимого review; SQL и Storage HTTP E2E ещё не выполнены.

## Текущее состояние GitHub

- PR #16 — код Alce hardening и тестовый набор: https://github.com/messenger-b/messenger-b.github.io/pull/16
- PR #16 текущий HEAD на момент этой редакции: `48567dbb89e1966ac42718759af75b5eb50357cb`. PR открыт, не слит.
- PR #17 — отдельный Draft для trusted workflow: https://github.com/messenger-b/messenger-b.github.io/pull/17
- PR #17 branch: `ci/alce-validation-trusted-workflow-20261202`; base main: `7dccf76441d2ccb31365af04a9cfea4ad6de8653`.
- PR #17 содержит `.github/workflows/alce-validation-trusted.yml`, `.github/workflows/validate-client.yml` и `.github/scripts/alce-public-schema-filter.sed`. Текущий HEAD: `581c3529d2dec38526b1ac3d7316946ec065b6ca`.
- Последняя статическая проверка client/workflow lint на этом HEAD запущена как GitHub Actions run `46835517457` (состояние на момент обновления: QUEUED; не выдавать за success до завершения). Он ещё не слит; privileged workflow не запускался.
- Environment, secrets, repository labels не создавались. Production URI не запрашивался.

## Граница доверия workflow

### Почему старую схему запуска использовать нельзя

Workflow с production secret не должен браться из YAML PR, который сам проверяется. Один лишь условный оператор `if: github.ref == 'refs/heads/main'` не является достаточной защитой: при ручном запуске GitHub позволяет выбрать branch/ref. Поэтому основная защита находится в GitHub Environment, а не только в YAML.

### Новая схема в PR #17

1. **Ручной вход.** Workflow имеет только `workflow_dispatch`; автоматических `pull_request`, `pull_request_target` и `workflow_run` triggers нет.
2. **Безопасный preflight.** Job `validate-target` не обращается к production и не использует Environment. Он проверяет, что запуск идёт из `refs/heads/main`, PR принадлежит `messenger-b/messenger-b.github.io`, base repo/ref — тот же репозиторий и `main`, состояние PR — open/not merged, а текущий HEAD совпадает с переданным 40-символьным SHA.
3. **Environment gate.** Привилегированный job использует Environment `alce-schema-readonly`. Владелец должен настроить его до первого запуска:
   - Deployment branches/tags: **Selected branches and tags**, разрешена только ветка `main`;
   - обязательное reviewer approval;
   - Prevent self-review — включить, если доступно;
   - Allow administrators to bypass protection rules — отключить, если доступно.
   
   Не использовать `No restriction` или только `Protected branches only`. Правило с явным allowlist `main` — основная защита от выбора PR-ветки при workflow_dispatch.
4. **Только Environment secret.** После отдельного одобрения архитектуры владелец может настроить `ALCE_SCHEMA_DUMP_DB_URL` как Environment secret в `alce-schema-readonly`. Нельзя создавать одноимённый repository secret или переносить URI в job env.
5. **Единственный credential step.** В отдельном шаге URI используется только для:
   - read-only проверки production migration ledger;
   - schema-only dump схемы `public`.
   
   URI не попадает в `GITHUB_ENV`, `GITHUB_OUTPUT`, outputs, artifacts или последующие шаги. Перед dump и после него workflow повторно проверяет PR.
6. **После credential step.** Только после успешного snapshot и повторной проверки PR workflow скачивает исходный код PR на точном HEAD SHA с `persist-credentials: false`. Production URI отсутствует в следующем job step.
7. **Тестовая среда и изоляция недоверенного кода.** PR source checkout и его HTTP harness запускаются только после credential-step, в отдельном locked-down Docker-контейнере:
   - контейнер запускается с `--read-only`, `--cap-drop=ALL`, `--security-opt no-new-privileges`, лимитами PID/RAM/CPU и временным `/tmp`;
   - монтируется только PR source directory, read-only; snapshot directory, runner temp, Docker socket и остальные каталоги runner не монтируются;
   - создаётся временная Docker bridge network с флагом `--internal`; к ней подключаются только Kong и E2E-контейнер. Postgres, Storage и остальные сервисы остаются в исходной Supabase network и напрямую из тестового контейнера недоступны;
   - контейнер не использует `--network host`; API адрес — alias `kong:8000` на изолированной internal network;
   - контейнер работает от UID/GID `1000:1000`, с read-only root filesystem, без Linux capabilities и с `no-new-privileges`;
   - передаются только API URL, anon key и service-role key одноразового локального Supabase. Production URI, production DB credentials, DB_URL и schema snapshot контейнеру не доступны;
   - временная internal network отсоединяется от Kong и удаляется при cleanup до остановки local Supabase stack;
   - Node runtime image закреплён по manifest digest `node:22.16.0-bookworm-slim@sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34`.

   Это устраняет прежнюю возможность PR-кода, исполняемого непосредственно на host runner, читать schema dump из `$RUNNER_TEMP` или обращаться напрямую к локальному Postgres. Тестовый контейнер может выполнять только HTTP-запросы через локальный Kong API и только в рамках disposable Supabase.
8. **Artifacts.** Сохраняются только SQL и санитизированные HTTP-логи. Schema dump, локальные env-файлы, JWT, service-role key, signed URL и DB URI в artifacts не включаются.

Внешние Actions в trusted workflow закреплены полными commit SHA: checkout, setup-cli и upload-artifact. Supabase CLI закреплён на версии 3.5.0 только для локального stack (supabase start/status/stop). Для production snapshot Supabase CLI db dump намеренно не используется: исходный скрипт CLI 3.5.0 добавляет pg_dump --role postgres, то есть SET ROLE postgres, что несовместимо с read-only principal. Вместо него запускается прямой pg_dump 17.12 в pinned image postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73, без role escalation. Разрешения workflow ограничены contents: read и pull-requests: read.

**Важно:** GitHub автоматически создаёт отсутствующий Environment, если job ссылается на него. Поэтому нельзя запускать privileged job до того, как владелец вручную создаст и защитит Environment после независимого approval HEAD_CHAT. В рамках текущей задачи Environment/secret не создавались и запуск не инициировался.

## Последовательность локальной проверки

Workflow фиксирует migration baseline перед получением snapshot. На момент последней read-only проверки production:

- Последний applied version: `20261130210534`; точный проверенный ledger содержит 20 версий:
  `20261130115748`, `20261130115827`, `20261130121359`, `20261130121459`, `20261130131730`, `20261130162632`, `20261130163132`, `20261130163344`, `20261130163409`, `20261130164339`, `20261130164626`, `20261130165046`, `20261130165333`, `20261130165845`, `20261130170520`, `20261130170753`, `20261130181002`, `20261130204602`, `20261130205017`, `20261130210534`;
- PR #16 migration `20261201131228`: отсутствует;
- PR #15 migration `20261201190000`: отсутствует;
- версия `20261130181002` присутствует в production ledger, но её migration-файл отсутствует и в `main`, и в PR #16. Поэтому полная историческая миграционная цепочка из GitHub не воспроизводится clean-room;
- `20261201000001_messenger_files_private_policies.sql` присутствует в `main`, но отсутствует в production migration ledger. Он относится к `messenger-files` и не входит в целевой Alce snapshot suite.
- `alce_reviewers=0`, `alce_applications=0`, `alce_application_events=0`;
- bucket `alce-private` — private;
- production extensions (исключая `plpgsql`): `pg_stat_statements` 1.11 в `extensions`, `pgcrypto` 1.3 в `extensions`, `supabase_vault` 0.3.2 в `vault`, `uuid-ossp` 1.1 в `extensions`;
- public-объекты не принадлежат и не выдают ACL трём дополнительным production-ролям `pgbouncer`, `supabase_etl_admin`, `supabase_privileged_role`; public default privileges принадлежат только стандартным `postgres` и `supabase_admin`.

В disposable local stack выполняется:

1. Read-only проверка точного 20-элементного migration ledger (не только MAX(version)) и получение production extension manifest. Любое расхождение останавливает workflow до dump.
2. Проверка credential profile: `rolsuper`, `rolbypassrls`, `rolcreatedb`, `rolcreaterole`, `rolreplication` должны быть false; учётная запись не должна быть участником `postgres`, `supabase_admin`, `service_role`, `pg_read_all_data`, `pg_write_all_data`, `pg_read_server_files`, `pg_write_server_files` или `pg_execute_server_program`. При неудаче snapshot не создаётся.
3. Получение schema-only snapshot production `public` прямым `pg_dump` 17.12 в закреплённом Docker image digest. Используются `--schema-only --schema=public --quote-all-identifiers --no-password`, без `--role postgres` и без `SET ROLE`. Ownership и ACL metadata сохраняются; snapshot хранится только во временной директории runner.
4. Проверка, что fresh local Supabase stack содержит те же extension names, schemas и versions, что production. При отсутствии или несовпадении хотя бы одного extension workflow останавливается; автоматическая подмена не выполняется.
5. Восстановление snapshot в свежую локальную БД.
5. Применение миграции PR #16 `20261201131228_alce_event_log_and_assignment_guard.sql`.
6. Применение миграции PR #15 `20261201190000_alce_reviewer_single_service_scope.sql`.
7. Восстановление custom Auth trigger и Alce Storage INSERT policy в локальной базе; создание local private bucket `alce-private`.
8. Выполнение трёх pgTAP файлов:
   - `alce_access_behavior.sql` — 41 assertion;
   - `alce_event_log_behavior.sql` — 15 assertions;
   - `alce_reviewer_single_service_scope.sql` — 8 assertions.
   
   Итого **64 pgTAP assertions**. Workflow проверяет полный TAP plan, последовательность номеров, точное число `ok`, отсутствие `not ok` и SQL errors.
9. Выполнение `scripts/alce-storage-e2e.mjs` через локальные HTTP API Auth, PostgREST и Storage. Ожидается **44 HTTP assertions**; дополнительно проверяется итоговая строка `ALCE_HTTP_ASSERTIONS=44` и `ALCE_STORAGE_E2E_RESULT=PASS`.
10. Остановка disposable stack. В artifact загружаются только логи.

### Покрытие HTTP E2E

- upload, собственное/чужое чтение и фактическое содержимое синтетического PDF;
- два проверяющих одного направления и общая очередь;
- проверяющий employment видит только своё направление и документ; passport reviewer не читает employment document;
- отказ другим направлением и посторонним пользователям;
- PATCH заявителя, проверяющего и Alce admin для `status`, `assigned_reviewer_id`, `public_message`: фактический HTTP status и SQLSTATE/body; после всех отказов значения проверяются повторным GET;
- успешное workflow-изменение через `alce_process_application`, проверка назначения и event log;
- direct PostgREST SELECT и SECURITY DEFINER RPC;
- signed URL выдача, срок действия, повторная выдача и отказ в новой выдаче после потери доступа.

### Signed URL — остаточный риск

Ранее выданная signed URL является bearer-ссылкой. После смены назначения она может оставаться пригодной до собственного TTL. Тест отдельно фиксирует это поведение. Новая выдача ссылки и свежие прямые запросы после потери прав должны быть запрещены. Не считать уже выданную ссылку мгновенно отозванной.

## Ограничение snapshot-based проверки

Восстановление актуального schema-only snapshot из production и применение двух ожидающих миграций проверяет изменения PR #15/#16 относительно текущей production-схемы. Это **не** доказывает clean-room replay всей исторической миграционной цепочки из пустой базы. Устаревший schema snapshot v9 и неполная историческая migration chain не используются как подменный baseline. Полный historical replay — отдельная задача после восстановления/проверки канонической цепочки миграций.

## Результаты, подтверждённые сейчас

- PR #16 client-validation run [46831482366](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46831482366) — **success** на PR #16 HEAD `d237d80d606a6fa0ef0710632c6eed40980a4160`. Это Node syntax check клиентских файлов и HTTP harness, recovery flow и cache version check; это не pgTAP и не Storage HTTP E2E.
- PR #17 trusted-workflow static validation run [46832511769](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46832511769) — **success** на HEAD `4b39e1d3f34823c20bc2a13e7aa90b2ea43d7db0`. Проверены YAML, Bash run blocks, Python heredocs, manual-only trigger, secret isolation, SHA-pinned actions, отсутствие host mounts/host networking и ограниченная Docker-network схема. Это static validation, не выполнение privileged workflow.
- 64 pgTAP assertions: **NOT EXECUTED**.
- 44 Storage HTTP E2E assertions: **NOT EXECUTED**.
- SQL/HTTP logs и artifacts: ещё не существуют, поскольку trusted workflow пока только в Draft PR #17.
- Локальная среда текущего исполнителя не содержит Docker и psql; production runtime не использовался как тестовый стенд.

## Запреты и критерии приёмки

- Не создавать Supabase branch или платные ресурсы.
- Не создавать Environment, secrets или labels до независимого approval HEAD_CHAT и отдельного решения владельца.
- Не запускать workflow, пока Environment не ограничен только `main`.
- Не применять миграции, менять RLS/RPC/Storage/Auth/roles/secrets или пользовательские данные production.
- Не сливать PR #16 и PR #17 без отдельных решений.

AL-001 остаётся **OPEN**, пока HEAD_CHAT независимо не одобрит архитектуру trusted workflow, фактические SQL/HTTP logs и artifacts, все 64 pgTAP и 44 HTTP assertions не пройдут и результат не будет сопоставлен с решением владельца AL-002.


## Дополнение SECURITY REVISION — статическая проверка trusted workflow

- PR #17 Draft: https://github.com/messenger-b/messenger-b.github.io/pull/17
- Текущий HEAD PR #17 после lint-усиления: `be49e1eecfd7a253e656450f493c03e6e99ee79d`.
- Client validation run [46831270132](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46831270132) — success. В job прошли YAML parsing trusted workflow, `bash -n` всех run-блоков, Python AST check heredoc-скриптов, проверка manual-only trigger, одного secret reference, четырёх full-SHA action refs, двух `persist-credentials: false` и порядка secret step до PR checkout.
- Это статическая проверка структуры. Она не исполняет privileged workflow и не выполняет ни SQL, ни HTTP E2E.
- В trusted workflow production migration baseline теперь сравнивается по полному списку из 20 версий, полученному read-only из текущей production БД. Дополнительно считывается manifest production extensions, а до restore проверяется совпадение имён, схем и версий расширений в локальном Supabase stack.
- Текущий полный ledger фиксирует missing source migration `20261130181002`; это самостоятельный blocker clean-room replay всей исторической цепочки. Snapshot-based проверка явно не называется полным replay.

**Security gate не пройден:** PR #17 остаётся Draft; Environment и secret не созданы; privileged workflow не запускался. Нельзя запрашивать `ALCE_SCHEMA_DUMP_DB_URL` или просить владельца создавать Environment до независимого approval HEAD_CHAT.


### Дополнение: защита от доступа PR-кода к host snapshot (2 декабря 2026)

После дополнительного анализа установлено, что недостаточно просто не передавать production URI последующим шагам: JavaScript-код PR, запущенный на том же host runner, потенциально может прочитать другие файлы в `$RUNNER_TEMP`. Поэтому workflow изменён:

- E2E JavaScript запускается только в отдельном container runtime, с read-only root filesystem, без Linux capabilities и с `no-new-privileges`;
- единственный mount — каталог проверяемого PR, read-only;
- schema snapshot, каталоги private/logs и Docker socket в контейнер не монтируются;
- PR-контейнер не использует host networking; он подключается только к Docker network local Supabase и обращается к стабильному Kong alias `http://kong:8000`;
- в контейнер передаются лишь локальные disposable API URL/anon/service-role credentials; production URI и DB URL не передаются;
- Docker image для Node закреплён по digest;
- static lint в PR #17 дополнительно проверяет эти container isolation conditions.

GitHub Actions run [46832511769](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46832511769) завершился success на HEAD `4b39e1d3f34823c20bc2a13e7aa90b2ea43d7db0`. Run не выполняет PR JavaScript: он только проверяет структуру YAML/Bash/Python и static trust assertions. Реальные Storage HTTP tests не запускались.


### Дополнение: internal Kong-only сеть и cleanup

Trusted workflow использует Supabase CLI v3.5.0, команда `supabase start` (обычный local stack runtime, не experimental stack backend). В исходном коде этой версии CLI подтверждены имена контейнеров `supabase_kong_<project-id>` и сети `supabase_network_<project-id>`, а также стабильный Kong network alias `kong`.

Перед запуском PR harness:
1. workflow находит ровно один работающий `supabase_kong_*` container и подтверждает его исходную Supabase network;
2. создаёт временную сеть `alce-e2e-<run-id>-<attempt>` с Docker флагом `--internal`;
3. подключает к ней только Kong с alias `kong`;
4. запускает PR harness на этой сети. В сети нет прямого подключения к Postgres/Storage контейнерам и нет внешнего egress route через Docker bridge;
5. cleanup trap установлен **до** `supabase start`, затем отсоединяет Kong, удаляет временную сеть и останавливает local stack даже при ошибке старта/тестирования.

Статический lint проверяет создание internal network, единственное подключение Kong, использование только этой сети E2E контейнером, непривилегированного пользователя, отсутствие host networking и наличие cleanup до старта Supabase.


## Дополнение: ограничения read-only snapshot credential

Supabase CLI v3.5.0 для remote `db dump` передаёт `pg_dump --role postgres`. В PostgreSQL эта опция выполняет `SET ROLE`; она требует членства в целевой роли и даёт права этой роли. Это не подходит для read-only credential. Поэтому trusted workflow заменяет CLI dump на прямой pinned `pg_dump` 17.12 с `--schema-only --schema=public`, без `--role` и без повышения роли. Сохраняются штатные owner/ACL statements для локального restore.

**Важный остаточный security trade-off:** `pg_dump` обычно получает `ACCESS SHARE` lock на таблицы, а PostgreSQL разрешает этот lock пользователю с привилегией `SELECT`. Поэтому даже при `--schema-only` snapshot principal может нуждаться в `SELECT` на всех public tables, которые входят в dump. Сам dump не содержит table rows, но такая учётная запись потенциально способна выполнять SELECT-запросы к данным согласно своим grants/RLS. Это не эквивалент "доступ только к метаданным".

Production роли проверены read-only:
- `supabase_read_only_user`: login=true, но `BYPASSRLS=true`, член `pg_read_all_data`, SELECT на все 20 public data objects — **не использовать**;
- `supabase_etl_admin`: `BYPASSRLS=true`, член `pg_read_all_data`, SELECT на все 20 public data objects — **не использовать**;
- `postgres` и `supabase_admin`: привилегированные — **не использовать**;
- `authenticator`: член `service_role`, не подходит;
- остальные inspected login roles не имеют SELECT на public objects и/или имеют системные полномочия.

В текущем production catalog не подтверждён пригодный login principal: одновременно без `BYPASSRLS`/privileged membership и с требуемыми SELECT-grants для schema dump. Роль не создавалась, grants не менялись. Environment/secret не создавались и значение `ALCE_SCHEMA_DUMP_DB_URL` не запрашивалось.

**Решение требуется от HEAD_CHAT до следующего этапа:** допустимо ли создавать/выдавать отдельный principal с минимально ограниченными SELECT grants для schema-only `pg_dump`, понимая, что credential теоретически имеет возможность читать разрешённые строки; либо требуется другой способ получения schema snapshot без SELECT privileges. До такого решения workflow не запускать. Никакие SELECT grants или роли автоматически не добавлять.

Документация: [PostgreSQL pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) описывает требования к read access и `--role`; [PostgreSQL LOCK](https://www.postgresql.org/docs/17/sql-lock.html) описывает, что `ACCESS SHARE` lock требует SELECT; [Supabase CLI v3.5.0 dump script](https://github.com/supabase/cli/blob/v3.5.0/apps/cli/src/commands/db/dump/dump.scripts.ts).


## Дополнение: ограничения read-only snapshot credential

Supabase CLI v3.5.0 для remote db dump передаёт pg_dump --role postgres. В PostgreSQL эта опция выполняет SET ROLE; она требует членства в целевой роли и даёт права этой роли. Это не подходит для read-only credential. Поэтому trusted workflow заменяет CLI dump на прямой pinned pg_dump 17.12 с --schema-only --schema=public, без --role и без повышения роли. Сохраняются штатные owner/ACL statements для локального restore.

**Важный остаточный security trade-off:** pg_dump обычно получает ACCESS SHARE lock на таблицы, а PostgreSQL разрешает этот lock пользователю с привилегией SELECT. Поэтому даже при --schema-only snapshot principal может нуждаться в SELECT на всех public tables, которые входят в dump. Сам dump не содержит table rows, но такая учётная запись потенциально способна выполнять SELECT-запросы к данным согласно своим grants/RLS. Это не эквивалент «доступ только к метаданным».

Production роли проверены read-only:
- supabase_read_only_user: login=true, но BYPASSRLS=true, член pg_read_all_data, SELECT на все 20 public data objects — **не использовать**;
- supabase_etl_admin: BYPASSRLS=true, член pg_read_all_data, SELECT на все 20 public data objects — **не использовать**;
- postgres и supabase_admin: привилегированные — **не использовать**;
- authenticator: член service_role, не подходит;
- остальные inspected login roles не имеют SELECT на public objects и/или имеют системные полномочия.

В текущем production catalog не подтверждён пригодный login principal: одновременно без BYPASSRLS/privileged membership и с требуемыми SELECT-grants для schema dump. Роль не создавалась, grants не менялись. Environment/secret не создавались и значение ALCE_SCHEMA_DUMP_DB_URL не запрашивалось.

**Решение требуется от HEAD_CHAT до следующего этапа:** допустимо ли создавать/выдавать отдельный principal с минимально ограниченными SELECT grants для schema-only pg_dump, понимая, что credential теоретически имеет возможность читать разрешённые строки; либо требуется другой способ получения schema snapshot без SELECT privileges. До такого решения workflow не запускать. Никакие SELECT grants или роли автоматически не добавлять.

Документация: https://www.postgresql.org/docs/17/app-pgdump.html (read access и --role); https://www.postgresql.org/docs/17/sql-lock.html (ACCESS SHARE lock и SELECT); https://github.com/supabase/cli/blob/v3.5.0/apps/cli/src/commands/db/dump/dump.scripts.ts.


### Дополнение: pinned pg_dump filter

Фильтры SQL для platform-managed объектов выделены в доверенный файл `.github/scripts/alce-public-schema-filter.sed`. Workflow монтирует его в production dump container только read-only и выполняет `sed -E -f`; сложные sed-выражения не внедряются через вложенную YAML/bash/docker quoting. Статический lint проверяет наличие фильтра, его синтаксис через `sed -E -f ... /dev/null`, и read-only mount. PostgreSQL dump image используется по проверенному multi-platform index digest `sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73`; Node image digest проверен как `sha256:048ed02c5fd52e86fda6fbd2f6a76cf0d4492fd6c6fee9e2c463ed5108da0e34`.


## Addendum SECURITY REVISION — 2026-12-02 (актуальное состояние)

### Актуальные refs и PR

- PR #16: OPEN / NOT MERGED; branch `fix/alce-al001-event-log-access-tests-20261201`; latest code-bearing HEAD before this documentation-only SECURITY REVISION addendum `78a082718ceeb98d8e4d4068d5e7ef31965c6ced`; base main `7dccf76441d2ccb31365af04a9cfea4ad6de8653`. For the live branch ref, use the PR #16 header; documentation-only follow-up commits may advance it.
- PR #17: отдельный Draft, OPEN / NOT MERGED; branch `ci/alce-validation-trusted-workflow-20261202`; HEAD `67e314676c3dc710e08dc9d16e9020111b6c07ff`; base main тот же. PR #17 — trusted workflow; его ещё нет в main.
- Main остаётся `7dccf76441d2ccb31365af04a9cfea4ad6de8653`.

### Security corrections

- Старый привилегированный workflow из PR #16 удалён. PR #16 не содержит workflow, который может выдать production secret коду того же PR.
- Trusted workflow в PR #17 использует только `workflow_dispatch`; запуск допустим только с `refs/heads/main`. `pull_request_target` не используется.
- До privileged job workflow проверяет точный PR number + 40-символьный HEAD SHA, принадлежность PR этому репозиторию, base repo/ref `main`, состояние open/not merged. После schema dump проверка повторяется до checkout PR source.
- Environment gate выполняет только read-only GET: требует существующий `alce-schema-readonly`, reviewer approval, prevent self-review, отключённый admin bypass, branch allowlist ровно `main`, Environment secret metadata и отсутствие одноимённого repository-level secret. Если что-либо отсутствует/нечитаемо — privileged job пропускается. Workflow не создаёт Environment, secret или label.
- Production URI передаётся только в один credential-bearing step. URI разбирается доверенным helper `.github/scripts/alce-prepare-pgpass.py`; пароль помещается в временный libpq passfile с mode 0600. URI/пароль не передаются в argv `psql`/`pg_dump`, Docker environment, `GITHUB_ENV`, outputs или artifacts. Passfile и временный env-файл удаляются EXIT trap. Для подключения установлен timeout 10 секунд.
- Production dump выполняется pinned `pg_dump 17.12`, только `public` schema и schema-only. Проверяется read-only роль без superuser/bypass/опасных memberships и без SELECT на пользовательские таблицы. Dump остаётся в runner temp и не монтируется в PR test container.
- PR source checkout происходит только после credential step, с `persist-credentials: false`. SQL и HTTP code запускаются в ограниченных контейнерах; source mount read-only, no-new-privileges, capabilities dropped, no Docker socket, SQL network — только DB, HTTP network — только локальный Kong во внутренней сети. Production URI в эти контейнеры не передаётся.
- Логи sanitise-ятся до artifact; отдельный scanner блокирует JWT, bearer tokens, PostgreSQL URI, signed object URLs и длинные token-подобные значения. HTTP harness использует allowlisted error-body fields и не выводит signed URL.

### Реальные статические проверки (не путать с E2E)

- PR #16 run [46857675339](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46857675339) — SUCCESS на HEAD `78a0827...`: JavaScript syntax, HTTP harness syntax, static inventory `41 + 15 + 8 = 64` pgTAP declarations, HTTP harness inventory `44`, recovery flow/cache check.
- PR #17 run [46857607314](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46857607314) — SUCCESS на HEAD `67e3146...`: actionlint для trusted workflow, linter workflow и client workflow; static trust-boundary checks; synthetic URI parser unit suite.
- PR #17 client run [46857607277](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46857607277) — SUCCESS.
- Эти результаты — static/unit validation. **0/64 pgTAP исполнено; 0/44 HTTP E2E исполнено.** SQL logs и Storage HTTP logs пока не существуют.

### Production и owner gate

- Read-only production check: latest migration `20261130210534`; PR #15 migration `20261201190000` и PR #16 migration `20261201131228` не применены; Alce reviewers/applications/events = 0/0/0; `alce-private` private, objects = 0.
- PROGRAMMER не выполнял production writes/migrations/RLS/RPC/Storage/Auth/roles/secrets; не создавал Supabase branch, GitHub Environment, secrets или labels; не запрашивал у владельца `ALCE_SCHEMA_DUMP_DB_URL`.
- **До независимого одобрения архитектуры HEAD_CHAT owner setup не запрашивать.** После approval PR #17 должен быть рассмотрен/слит в main отдельно; затем владелец настраивает Environment/secret вручную, если одобрит. Ни PR #16, ни PR #17 не слиты.

### Ограничения и риски

- Snapshot test будет применять текущую production schema-only baseline, затем только PR #16 и PR #15 migrations. Это **не clean-room replay всей исторической migration chain**. Известная malformed historical migration `20261130204602_alce_reviewer_processing_rpc_20261201.sql` остаётся вне этого snapshot test; полная воспроизводимость исторической цепочки отдельно не доказана.
- Ранее выданная signed URL — bearer link: она может работать до собственного TTL после изменения назначения. Harness проверяет истечение короткой ссылки, повторную выдачу, запрет новой выдачи после потери назначения и прежнюю ссылку в пределах её TTL (для стабильности CI — 300 секунд).
- AL-001 остаётся OPEN / P0 до фактического запуска всех 64 pgTAP assertions и 44 HTTP E2E checks, анализа логов и независимой приёмки HEAD_CHAT.
