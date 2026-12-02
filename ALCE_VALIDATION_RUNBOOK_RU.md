# AL-001 — регламент безопасной технической валидации

**Задача:** AL-001-VALIDATION  
**Приоритет:** P0  
**Статус:** OPEN — архитектура ожидает независимого review; SQL и Storage HTTP E2E ещё не выполнены.

## Текущее состояние GitHub

- PR #16 — код Alce hardening и тестовый набор: https://github.com/messenger-b/messenger-b.github.io/pull/16
- PR #16 текущий HEAD на момент этой записи: `4836f79da02db58da2bef4af28ffb39aab69c349`. PR открыт, не слит.
- PR #17 — отдельный Draft для trusted workflow: https://github.com/messenger-b/messenger-b.github.io/pull/17
- PR #17 branch: `ci/alce-validation-trusted-workflow-20261202`; base main: `7dccf76441d2ccb31365af04a9cfea4ad6de8653`.
- PR #17 содержит только `.github/workflows/alce-validation-trusted.yml`. Он ещё не слит и не запускался.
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
7. **Тестовая среда.** Тесты выполняются на одноразовом локальном Supabase stack. PR-код получает только ключи этого локального stack и синтетические локальные аккаунты; production credential ему не передаётся.
8. **Artifacts.** Сохраняются только SQL и санитизированные HTTP-логи. Schema dump, локальные env-файлы, JWT, service-role key, signed URL и DB URI в artifacts не включаются.

Внешние Actions в trusted workflow закреплены полными commit SHA: checkout, setup-cli и upload-artifact. Supabase CLI закреплён на версии 3.5.0. Разрешения workflow ограничены `contents: read` и `pull-requests: read`.

**Важно:** GitHub автоматически создаёт отсутствующий Environment, если job ссылается на него. Поэтому нельзя запускать privileged job до того, как владелец вручную создаст и защитит Environment после независимого approval HEAD_CHAT. В рамках текущей задачи Environment/secret не создавались и запуск не инициировался.

## Последовательность локальной проверки

Workflow фиксирует migration baseline перед получением snapshot. На момент последней read-only проверки production:

- latest migration: `20261130210534`;
- PR #16 migration `20261201131228`: отсутствует;
- PR #15 migration `20261201190000`: отсутствует;
- `alce_reviewers=0`, `alce_applications=0`, `alce_application_events=0`;
- bucket `alce-private` — private.

В disposable local stack выполняется:

1. Получение schema-only snapshot production `public`. Supabase CLI v3 использует явный `--remote`; dump не включает строки таблиц, custom roles или управляемые платформой схемы `auth`/ `storage`/ extensions.
2. Восстановление snapshot в свежую локальную БД.
3. Применение миграции PR #16 `20261201131228_alce_event_log_and_assignment_guard.sql`.
4. Применение миграции PR #15 `20261201190000_alce_reviewer_single_service_scope.sql`.
5. Восстановление custom Auth trigger и Alce Storage INSERT policy в локальной базе; создание local private bucket `alce-private`.
6. Выполнение трёх pgTAP файлов:
   - `alce_access_behavior.sql` — 41 assertion;
   - `alce_event_log_behavior.sql` — 15 assertions;
   - `alce_reviewer_single_service_scope.sql` — 8 assertions.
   
   Итого **64 pgTAP assertions**. Workflow проверяет полный TAP plan, последовательность номеров, точное число `ok`, отсутствие `not ok` и SQL errors.
7. Выполнение `scripts/alce-storage-e2e.mjs` через локальные HTTP API Auth, PostgREST и Storage. Ожидается **44 HTTP assertions**; дополнительно проверяется итоговая строка `ALCE_HTTP_ASSERTIONS=44` и `ALCE_STORAGE_E2E_RESULT=PASS`.
8. Остановка disposable stack. В artifact загружаются только логи.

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

- PR #16 client-validation run [46829030338](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46829030338) — **success** на HEAD `4836f79da02db58da2bef4af28ffb39aab69c349`. Это Node syntax check клиентских файлов и HTTP harness, recovery flow и cache version check; это не pgTAP и не Storage HTTP E2E.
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
