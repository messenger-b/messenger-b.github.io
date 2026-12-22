# AL-001 — действующий регламент безопасной валидации

**Дата сверки GitHub:** 2026-12-23. **P0 / OPEN / NOT SECURITY ACCEPTED.**

Этот документ заменяет прежнюю процедуру production snapshot. Исторический регламент сохранён в [предыдущей редакции Git](https://github.com/messenger-b/messenger-b.github.io/blob/177158bdf03d5668f1b9481c9619509c660578a7/ALCE_VALIDATION_RUNBOOK_RU.md) только для аудита; его команды и шаги настройки не являются действующими инструкциями.

## 1. Текущий trust boundary

- [PR #16](https://github.com/messenger-b/messenger-b.github.io/pull/16) — кандидат Alce hardening, тесты SQL/HTTP; открыт, не слит.
- [PR #17](https://github.com/messenger-b/messenger-b.github.io/pull/17) — отдельный Draft, security remediation; открыт, не слит.
- На проверенном HEAD PR #17 `4368226088a4e3eae058783fdf758f656281bb0d` workflow `.github/workflows/alce-validation-trusted.yml` является **identity preflight only**, а не production validation. Он проверяет exact open PR HEAD, принадлежность репозиторию, base main и существование обязательных файлов. Запуск допускается с main; workflow ещё не находится в main.
- В workflow отсутствуют Environment, production secret, schema dump/restore, checkout и исполнение PR SQL/JS, Docker, публикация artifacts.
- Маркеры результата: `ALCE_TARGET_IDENTITY=PASS`, `ALCE_PRODUCTION_SCHEMA_ACCESS=BLOCKED`, `ALCE_PRIVILEGED_VALIDATION=BLOCKED`, `ALCE_EXECUTION_MODE=IDENTITY_PREFLIGHT_ONLY`. Первый маркер не является приёмкой безопасности Alce.
- F-006 (недопустимость раскрытия production schema недоверенному коду) остаётся blocker. Не восстанавливать ранее предложенный snapshot pipeline и не настраивать production credentials на основании старых описаний PR.

## 2. Сверенные результаты CI

| PR | HEAD, к которому относится результат | Workflow | Результат |
|---|---|---|---|
| #16 | `177158bdf03d5668f1b9481c9619509c660578a7` | [Validate client and AL-001 tests](https://github.com/messenger-b/messenger-b.github.io/actions/runs/46858418289) | success |
| #17 | `4368226088a4e3eae058783fdf758f656281bb0d` | [Validate client and recovery flow](https://github.com/messenger-b/messenger-b.github.io/actions/runs/47047474195) | success |
| #17 | `4368226088a4e3eae058783fdf758f656281bb0d` | [ALCE trusted workflow security lint](https://github.com/messenger-b/messenger-b.github.io/actions/runs/47047474240) | success |

Результаты относятся только к указанным SHA. При любом изменении веток повторно сверить live HEAD, список файлов и CI. Документационный коммит не наследует формальный статус CI предыдущего SHA.

PR #16: статический учёт 41 + 15 + 8 = 64 pgTAP assertions, 44 HTTP assertions, проверка синтаксиса JS и recovery/cache. PR #17: статические проверки trust boundary и синтетические тесты PostgreSQL privilege inventory. Это не выполнение прикладных SQL/Storage тестов.

**64 pgTAP и 44 HTTP E2E: фактическое выполнение не подтверждено.**

## 3. Безопасный порядок дальнейшей работы

1. Сверить live HEAD PR #16/#17, точный diff, тестовые результаты и текущую конфигурацию workflow. Независимо рассмотреть security remediation.
2. Отдельно восстановить воспроизводимый, проверенный baseline Alce без production rows, credentials и закрытых метаданных. Приоритет — версионируемые schema definitions и миграции из проверенного источника, синтетические данные и изолированный disposable Supabase. Не выдавать mock/stub за эквивалент production.
3. Исторические blockers: missing migration source `20261130181002`, malformed historical SQL `20261130204602_alce_reviewer_processing_rpc_20261201.sql`, legacy v9 baseline. Проверить их по актуальной migration history через отдельно авторизованный доступ. Не переписывать применённую историю и не запускать legacy baseline на production.
4. На проверенном disposable baseline применить ожидающие миграции в порядке версий: `20261201131228_alce_event_log_and_assignment_guard.sql`, затем `20261201190000_alce_reviewer_single_service_scope.sql`. Восстановить необходимые Auth/Storage customizations из проверенного источника.
5. Выполнить `supabase/tests/alce_access_behavior.sql` (41), `supabase/tests/alce_event_log_behavior.sql` (15), `supabase/tests/alce_reviewer_single_service_scope.sql` (8) и `scripts/alce-storage-e2e.mjs` (44 HTTP assertions). Только локальные тестовые пользователи, локальные ключи и синтетические вложения. Проверить полный TAP plan, отсутствие failures, точный итог HTTP harness, отрицательные тесты и постусловия.
6. Проверить applicant/reviewer/admin scope, cross-scope denial, direct PATCH denial, RPC, audit log, Storage upload/read, signed URL issuance/expiry/renewal. Ранее выданная signed URL — bearer link и может работать до TTL; запрет новой выдачи не равен мгновенному отзыву.
7. Зафиксировать точный SHA, baseline provenance, результаты, ограничения и независимое решение по F-006. Только после этого рассматривать merge и отдельный production rollout с согласованием владельца.

## 4. Production — исторические сведения, не текущая проверка

По отчётам предыдущей работы latest applied migration была `20261130210534`, миграции PR #15/#16 отсутствовали, Alce reviewers/applications/events = 0/0/0, bucket `alce-private` private. Это исторические данные; 2026-12-23 production не перепроверялся. Не использовать их для автоматического решения о rollout.

## 5. Запреты до отдельного решения

Не создавать/менять production роли, grants, Environment, secrets или labels для старого snapshot workflow. Не запрашивать production URI, не выдавать SELECT на пользовательские таблицы, не выполнять production dump, PR SQL на production, платное branching или изменения данных. Не сливать PR #16/#17 и не применять миграции без отдельных решений владельца и успешной проверки.

AL-001 остаётся **P0 OPEN / NOT SECURITY ACCEPTED**. F-006 и фактическое SQL/HTTP E2E остаются блокерами.
