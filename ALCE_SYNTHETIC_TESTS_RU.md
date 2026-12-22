# AL-001 — отдельный синтетический тестовый контур

Этот контур **не является production validation** и не разрешает доступ к production schema, credentials или данным. Он проверяет фактические SQL-миграции Alce и реальные HTTP-вызовы Auth/PostgREST/Storage в одноразовом локальном Supabase на GitHub Actions.

- Предыдущий baseline: PR #16, commit 3e045b6823fff6d987db081f074572b521625131.
- CLI 3.5.0, PostgreSQL major 17; GitHub Actions закреплены полными SHA. Фактический image ID PostgreSQL выводится при запуске. Полная immutable manifest-equivalence всех сервисов с production не заявляется.
- Профильный fixture реализует только требуемый Alce контракт (profile ID, имя, роль, own-row read, локальный auth trigger). Это не production schema и не проверка всей модели Messenger B.
- SQL Alce берётся из репозитория в порядке версий. Исправление отсутствующего разделителя исторического RPC производится только во временной копии. История применённых миграций не меняется.
- Подготовлены 64 pgTAP и 44 HTTP assertions; runner требует точную TAP-нумерацию и отсутствие not ok, и HTTP PASS-маркеры. Тестовые ключи генерируются локальным CLI, HTTP ограничен loopback. Никаких production secrets, snapshot, external DB URL или привилегированного dispatch.
- Временный stack удаляется после выполнения. Workflow не публикует dump или credentials.
- Полный F-006 / production equivalence / security acceptance остаются заблокированы; итог синтетических тестов не изменяет этот статус.

Для запуска используется только непривилегированный PR workflow `.github/workflows/alce-synthetic.yml`. Не запускайте fixture на существующем проекте.
