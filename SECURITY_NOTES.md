# Важные изменения безопасности v10

- Публичная регистрация больше не может назначить себе `admin` или `teacher` через user metadata. Первый профиль получает `admin`, остальные — `student`; смена ролей — только через защищённую административную функцию.
- Удалён публичный RPC, который возвращал email по username. Вход выполняется по email; `@username` используется для поиска/упоминаний.
- Чтение профилей ограничено своим профилем, одноклассниками, друзьями, общими чатами и администрацией. Колонка email больше не выдаётся через обычный PostgREST select; пользователь получает только собственный email через RPC.
- Нельзя изменить себе `role` в `chat_members`, переместить сообщение в другой чат или менять sender/chat id прямым UPDATE.
- Добавлять людей в группу может только owner/admin группы. На уровне БД проверяются друзья/одноклассники, блокировки и настройки получателя. Невалидное приглашение отменяет создание группы целиком.
- RLS проверяет право на заявки в друзья, реакции, голосования и push-подписки.
- `show_last_seen` и `show_read_receipts` применяются на серверной стороне через ограниченные RPC.

Если предыдущая версия работала с открытыми политиками, после применения схемы проверьте список администраторов в `profiles`: ранее созданные аккаунты с ролью `admin` автоматически не понижаются.

- `profiles.last_seen` нельзя выбрать напрямую через PostgREST и таблица профилей отключена от Realtime-публикации; время визита возвращает только RPC с проверкой `show_last_seen`.


## Уточнение 2026-12-01 — актуальное состояние

Историческое правило выше о назначении admin первому зарегистрированному профилю больше не действует в production. Миграция security_hardening_core_20261201 изменила публичную регистрацию: новые профили всегда получают student; прежнее назначение класса 7Б сохранено. Существующие административные профили не менялись.

Прямой RPC-вызов sync_user_chats(uuid), ensure_class_chats(bigint) и trigger-only handle_new_user() закрыт для клиентских ролей. Все 32 SECURITY DEFINER функции в public используют пустой search_path. Anonymous EXECUTE снят с четырёх пользовательских RPC. Остаточные authenticated SECURITY DEFINER grants остаются предметом пофункционального анализа; не закрывать их массово.

Вложения Messenger B пока НЕ защищены полностью: messenger-files всё ещё public=true. Для полной приватизации сначала переключить bucket в private через Supabase Dashboard/Storage API, затем применить отдельную миграцию Storage policies и проверить signed URLs для всех нужных ролей.


## Poll privacy and RPC update — 2026-12-01

The browser now uses guarded RPCs for poll creation/voting/results and chat activity. Direct authenticated access to poll_votes (SELECT/INSERT/UPDATE/DELETE) is revoked because the table contains voter user_id and the prior SELECT policy exposed identities even for anonymous polls. Poll results are returned only as per-option counts, the caller's own choices and total voter count. Poll creation and voting validate chat permission/membership, option data, poll state and option index. See SECURITY_HARDENING_20261201.md and migrations 20261130170520 / 20261130170753.
