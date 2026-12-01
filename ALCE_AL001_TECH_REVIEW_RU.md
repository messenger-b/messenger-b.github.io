# AL-001 TECH — технический review и критерии проверки

[2026-12-01T14:12:28+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: ДОБАВЛЕНИЕ]

## Область и подтверждённая база

- Репозиторий: messenger-b/messenger-b.github.io.
- Проверенный main HEAD: 7dccf76441d2ccb31365af04a9cfea4ad6de8653.
- PR #15: merged; merge commit совпадает с текущим main HEAD.
- Миграция 20261201190000_alce_reviewer_single_service_scope.sql находится в main, но отсутствует в production migration history. Последняя проверенная production-миграция — 20261130210534.
- В production нет строк в alce_reviewers, alce_applications и alce_application_events (проверены только агрегатные counts).
- Приложение использует пользовательский Supabase JWT через supabase-bridge.js. Отдельной Alce Edge Function нет.
- GitHub Actions на main SHA 7dccf764: client-validation и Pages build/deploy завершились success.
- Production не изменялся. Supabase staging branch не создавалась.

## Review PR #15 и сквозных путей

| Компонент | Текущее production-поведение | Требуемое поведение | Результат |
|---|---|---|---|
| alce_reviewers.service_type | Nullable; CHECK разрешает NULL. | NOT NULL, только четыре значения. | FAIL до применения PR #15 |
| Уникальность проверяющего | Уникальность по (user_id, coalesce(service_type,'*')). | Один профиль — одна строка/одно направление. | FAIL до применения PR #15 |
| SELECT alce_applications | Активный проверяющий подходит, если service_type NULL или равен направлению; назначение закрепляет строку. | Только точное направление; очередь открыта до назначения. | FAIL из-за NULL wildcard |
| SELECT alce_application_events | Повторяет NULL wildcard родительского заявления. | История доступна тем же субъектам, что и заявление. | FAIL из-за NULL wildcard |
| Storage SELECT alce-private | Private bucket; владелец или подходящий reviewer через NULL-or-match. | Только владелец или назначенный reviewer по точному направлению. | Частично: приватность есть, scope FAIL до PR #15 |
| Storage INSERT | Путь applications/{application_id}/{applicant_id}; проверяется владелец заявления и статус submitted/needs_info. | Только заявитель своего заявления в разрешённом статусе. | PASS по прочитанной policy; signed-upload E2E не запускался |
| alce_process_application | SECURITY DEFINER, пустой search_path, auth.uid(), блокировка строки, запрет самообработки, закрытых статусов и чужого назначения; но NULL-as-global. | Те же ограничения плюс только точное service_type. | Частично: guardrails есть, scope FAIL до PR #15 |
| Прямое изменение workflow через REST | UPDATE(status, assigned_reviewer_id, public_message) от authenticated отозван. | Workflow только через RPC. | PASS по column privileges |
| GET applications / events | Bridge использует обычную пользовательскую сессию; итоговое разрешение определяет RLS. | Никакого обхода RLS в bridge. | PASS по проверенному коду; негативные E2E ещё не запускались |
| Signed URL | Bridge сначала читает заявление под RLS, затем создаёт signed URL на 300 секунд через Storage API. | Подписывать ссылку только после проверки права на объект. | Путь проверки подтверждён в коде; реальный signed URL E2E UNVERIFIED |
| Admin read | Admin может управлять reviewer rows, но нет общей SELECT policy на applications/events и нет admin Storage SELECT. | AL-003 не расширять до отдельного решения. | PASS: глобальное чтение admin не обнаружено |
| Reviewer self-assignment | UI фильтрует себя из списка, но POST endpoint и admin ALL policy в базе ранее разрешали прямое назначение своей учётной записи через REST. | Не предоставлять admin scope автоматически; отдельное назначение другим admin возможно. | DEFECT: добавлен guard в bridge и WITH CHECK в RLS |
| Event logger | UPDATE ветви соединены IF/ELSIF; максимум одно событие на UPDATE. Очистка public_message также пропускается. | Независимая проверка каждого значимого поля. | DEFECT: заменено отдельной миграцией |

### Важные детали модели workflow

1. Успешный alce_process_application автоматически назначает заявление вызвавшему его проверяющему.
2. Отдельного API для ручного назначения/снятия ответственного в текущем bridge нет.
3. Прямой UPDATE assigned_reviewer_id от authenticated отозван.
4. Удаление reviewer row администратором не очищает уже записанный assigned_reviewer_id в заявлениях. При удалении/деактивации назначенного проверяющего заявка может остаться недоступной остальным проверяющим. Автоматическую переназначаемость не добавлял: это отдельное продуктовое решение.
5. Никакая admin-глобальная видимость документов, истории или заявлений не добавлялась.

## Матрица поведенческих проверок

**Условные обозначения:** ALLOW — разрешено моделью; DENY — запрещено; AUTO — назначение возникает как результат первого успешного workflow RPC; NO API — отдельный endpoint не реализован. Проверяемое фактическое состояние production до миграции PR #15 отдельно указано в review-таблице выше.

| Субъект | Читать заявление | Читать историю | Документы / signed URL | Обработать / сменить статус | Назначить / снять ответственного | Добавить документ | Изменить public_message | Самоодобрение | Чужое направление |
|---|---|---|---|---|---|---|---|---|---|
| Заявитель | ALLOW: только своё | ALLOW: только своё | ALLOW: только свои файлы, signed URL после RLS-проверки | DENY | DENY | ALLOW: только своё заявление в разрешённом статусе | DENY | DENY | DENY |
| Активный проверяющий того же направления, заявление не назначено | ALLOW: вся неназначенная очередь направления | ALLOW: история этой очереди | ALLOW: документы заявлений доступной очереди | ALLOW через RPC | AUTO: RPC назначает заявление самому вызвавшему; ручное назначение — NO API | DENY: Storage INSERT только для заявителя | ALLOW через RPC | DENY | DENY |
| Активный проверяющий другого направления | ALLOW: только собственная очередь | ALLOW: история собственной очереди | DENY для чужого направления | DENY | DENY | DENY | DENY | DENY | DENY |
| Неактивный проверяющий | DENY по reviewer scope | DENY | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| Назначенный проверяющий | ALLOW: только назначенное ему заявление | ALLOW: история назначенного заявления | ALLOW: документы назначенного заявления | ALLOW через RPC | Снятие/переназначение — NO API; прямой UPDATE запрещён | DENY | ALLOW через RPC | DENY | DENY |
| Другой активный проверяющий того же направления после назначения | DENY для назначенного другому заявления | DENY | DENY: signed URL не должен выдаваться | DENY | DENY | DENY | DENY | DENY | DENY |
| Посторонний пользователь | DENY | DENY | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| Admin Alce / Messenger B без reviewer assignment | DENY: нет глобального admin-read | DENY | DENY: нет глобального Storage доступа | DENY | ALLOW: управление reviewer assignments другим пользователям; самоназначение DENY | DENY | DENY | DENY | DENY |

**Проверка по артефактам:**
- pgTAP alce_access_behavior.sql: 41 assertion, подготовлен, но не выполнен из-за отсутствия воспроизводимого schema baseline в репозитории.
- pgTAP alce_event_log_behavior.sql: 15 assertion для всех 15 комбинаций четырёх изменяемых полей и дополнительных NULL/no-op/removal cases; подготовлен, но не выполнен.
- pgTAP alce_reviewer_single_service_scope.sql: 8 структурных проверок PR #15; подготовлен, но не выполнен.
- Документы/signed URL: путь bridge + Storage policy проверен статически; фактическое создание/чтение объекта и выдача/отзыв signed URL под разными JWT требуют staging E2E.
- Добавление документа: policy проверена статически; HTTP upload под заявителем не запускался.
- Ручное назначение/снятие ответственного отсутствует в текущем API. Это не считается реализованным функционалом и не подменяется прямым UPDATE.

Поведенческие SQL-тесты лежат в:
- supabase/tests/alce_access_behavior.sql
- supabase/tests/alce_event_log_behavior.sql
- supabase/tests/alce_reviewer_single_service_scope.sql

Access test создаёт только синтетические auth.users, профили, reviewer assignments, applications и events в транзакции и завершает ROLLBACK. Storage objects намеренно не вставляются напрямую в системную таблицу.

## Исправление журнала событий

Новая функция проверяет независимо:

- status → status_changed;
- assigned_reviewer_id → reviewer_assigned / reviewer_unassigned;
- добавление нового пути в attachment_paths → document_added;
- public_message → message, включая очистку текста.

Для каждой записи сохраняются application_id, actor_id, from_status и to_status. INSERT по-прежнему создаёт submitted. Все вставки происходят в той же транзакции, что и UPDATE. Не добавлялись новые event_type; удаление-only изменения массива не маскируются под document_added.

[2026-12-01T14:26:41+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: ДОБАВЛЕНИЕ]

### Дополнительная проблема миграционной последовательности

- В репозитории обнаружен короткий migration filename `20261130_alce_applicant_corrections_v1_2.sql`, содержащий устаревшую копию корректной миграции `20261130121359_alce_applicant_corrections_v1_2.sql`.
- Production `supabase_migrations.schema_migrations` содержит версию `20261130121359`, но не содержит версию `20261130`.
- В свежей локальной Supabase базе короткая версия сортируется до создания `public.alce_applications` и блокирует запуск до тестов.
- Удалена только эта неучтённая дублирующая копия из текущей ветки; каноническая версия `20261130121359` оставлена. Production и история применённых миграций не менялись.
- Это устранение некорректного migration artifact, а не переименование или переписывание уже применённой production-миграции.

[2026-12-01T14:28:58+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: ДОБАВЛЕНИЕ]

### Базовая схема для disposable CI

- Следующая проверка свежей БД выявила, что репозиторные миграции Messenger B зависят от исторической базовой схемы и не стартуют на пустой Supabase БД: первая ALCE-миграция ссылается на `public.profiles`.
- В GitHub Actions добавляется временная копия `supabase-schema.sql` как migration `20261130100000_disposable_legacy_v9_baseline.sql` только внутри disposable checkout перед `supabase start`.
- Сам `supabase-schema.sql` помечен в репозитории как исторический v9 и запрещён для применения к существующей production-базе. В workflow он используется только в отдельной одноразовой локальной базе, после чего поверх него в хронологическом порядке накатываются все отслеживаемые миграции.
- Это не production schema diff и не предложение применять legacy snapshot к production. Точная эквивалентность disposable v9 + migrations и production ещё не доказана; это только доступный в репозитории baseline для CI.

## Тестирование и ограничения

- CONFIRMED: статический review текущего main, PR #15 diff, production policies/RPC/trigger/grants, Supabase migration history, counts без чтения содержимого заявлений.
- PREPARED: SQL tests для 15 комбинаций обновления четырёх полей и поведенческая матрица ролей.
- PREPARED: три pgTAP-файла для запуска после применения актуальной схемы в staging/disposable DB.
- NOT RUN: полный SQL/pgTAP CI. Экспериментальный workflow дошёл до миграций, но остановился до запуска тестов из-за неполного legacy v9 baseline и дефекта SQL-разделителя в исторической миграции; workflow удалён из финального PR, чтобы не маскировать проблему фиктивными schema/RPC stubs.
- NOT RUN локально: в рабочем окружении отсутствуют Supabase CLI, psql и Docker.
- NOT RUN: отдельная платная Supabase staging branch не создавалась.
- NOT RUN: HTTP/Storage E2E загрузки, чтения документа и выдачи signed URL под реальными тестовыми JWT.
- NOT RUN: реальный браузерный UI flow с восемью субъектами.
- Production миграции, RLS, RPC, Storage, Auth, роли, secrets и данные не изменялись.

## Риски и приёмка

1. PR #15 migration ещё не применена в production; NULL wildcard сохраняется до контролируемого применения миграции.
2. Signed URL и upload/download проверяются только на уровне прочитанного кода/policy; обязательна staging E2E проверка.
3. Нет endpoint для безопасного снятия назначения или переназначения после ухода reviewer. Это не реализовывалось.
4. AL-003 остаётся открытой: admin global read не утверждён.
5. Новая migration не должна применяться в production без отдельного разрешения владельца и успешной staging/disposable проверки.

## План выполнения / отката

- Проверить PR CI и локальные disposable SQL tests.
- На staging применить все миграции в штатном порядке и повторить синтетические сценарии; не создавать платную branch без оценки стоимости и отдельного согласования.
- Production не трогать до отдельного письменного разрешения.
- Если ошибка обнаружится в disposable среде — удалить/пересоздать её и повторить тесты.
- Если после отдельного будущего разрешения проблема возникнет уже в production, останавливать rollout и выпускать только reviewed forward-fix migration; не использовать DROP ... CASCADE и не редактировать миграционную историю.

[2026-12-01T14:39:18+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: УТОЧНЕНИЕ]

### Итог эксперимента с disposable CI и статус тестов

- Экспериментальный workflow не включён в финальное дерево PR. Причина: текущий репозиторий не воспроизводит актуальную production schema из чистой базы без исторического snapshot и временных подмен функций. Продолжение через дополнительные mock/stub могло бы дать ложную уверенность в parity и маскировать реальные ошибки.
- В репозитории есть короткая дублирующая миграция `20261130_alce_applicant_corrections_v1_2.sql`; она удалена из ветки, поскольку production history содержит только каноническую `20261130121359_alce_applicant_corrections_v1_2`. Короткая версия ломала сортировку миграций на чистой базе.
- Исторический `supabase-schema.sql` помечен как legacy v9. В одноразовой CI-копии выявлена зависимость определения `get_message_read_status()` от `is_chat_member()`, объявляемой позже; также в snapshot отсутствуют несколько более поздних RPC, на которые ссылаются миграции.
- При попытке пройти дальше обнаружено, что исходный файл `20261130204602_alce_reviewer_processing_rpc_20261201.sql` в GitHub не содержит завершающую точку с запятой после определения функции перед `REVOKE`. Production function существует и проверена через `pg_get_functiondef`; применённую migration history и этот исторический файл не переписывал.
- Все эти проблемы привели к остановке `supabase start` до этапа `supabase test db`. Следовательно, pgTAP assertions не выполнялись и не считаются passed.
- Клиентский GitHub Actions workflow завершался success на проверенных head commits; V8 parser check для изменённого `supabase-bridge.js` также прошёл. Это не заменяет SQL-тестирование.
- Корректный следующий этап: развернуть согласованную staging/disposable DB, основанную на актуальном schema baseline, применить миграции в порядке production и выполнить тестовые SQL-файлы. Платная Supabase branch не создавалась.


[2026-12-01T14:40:48+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: УТОЧНЕНИЕ]

- Матрица доступа деталирована по операциям; alce_access_behavior.sql дополнен пятью проверками (разрешённое изменение публичного сообщения через RPC, сохранение сообщения, аудит-событие, запрет прямого изменения статуса и запрет прямого изменения публичного сообщения). План теста — 41 assertion.
- В финальном дереве PR нет экспериментального .github/workflows/supabase-db-tests.yml; все SQL-тесты остаются подготовленными для staging/disposable базы. Никакой результат pgTAP не заявляется как успешно пройденный.


[2026-12-01T14:45:47+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: УТОЧНЕНИЕ]

- Термин «production не изменялся» относится к runtime/application state: production migrations, RLS, RPC, Storage, Auth, роли, secrets и реальные заявления не изменялись.
- По разрешению Agents.md после завершения проверки были сделаны только аддитивные записи проектной документации: одна новая строка в project_internal.source_documents и одна новая индексная строка в project_internal.memory_entries. Существующие записи общей памяти не перезаписывались и не удалялись.


[2026-12-01T14:46:57+01:00 | Europe/Amsterdam | РОЛЬ: ПРОГРАММИСТ | ТИП: УТОЧНЕНИЕ]

- После первичного отчёта были внесены только документационные уточнения. Текущий HEAD ветки и PR #16: 40855ccadc33f97809c73978ea6d9193ba1e45b6. Commit 022c304f0987176d2fa1b565ed027dfed1eae4a8 был HEAD на момент первоначальной записи отчёта; код, миграция и SQL-тесты после него не менялись.
- На текущем HEAD GitHub Action client-validation завершился success: https://github.com/messenger-b/messenger-b.github.io/actions/runs/46659876317.
- PR #16 остаётся open, mergeable, not merged.
