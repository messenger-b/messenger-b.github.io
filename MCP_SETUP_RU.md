# Архивная техническая заметка: MCP backend Messenger B

> **ВНИМАНИЕ — решение владельца от 2026-12-01:** клиентский плагин Messenger B Control (включая v2) заброшен. Не устанавливать, не использовать, не рекомендовать и не восстанавливать его без отдельного прямого запроса владельца. Его MCP-инструменты не регистрируются в ChatGPT. Архивные plugin IDs: `plugins_6b0d72f0aee0819194e8ef079f2b753f` и `plugins_6b0e99e805c4819198451ccc0f8d1ccd`. Эта заметка сохраняет техническую историю backend; она **не является инструкцией по подключению или использованию плагина**.

## Сохранённый endpoint

`https://snpdhynodoetuknfvpob.supabase.co/functions/v1/mcp-secure`

Edge Function и OAuth-инфраструктура не удалялись и не менялись этим решением. Их наличие не означает, что клиентский плагин доступен в ChatGPT.

## Историческая реализация backend

- `mcp-secure` Edge Function deployed; текущую версию необходимо перепроверять перед любыми эксплуатационными изменениями.
- Supabase OAuth protected-resource middleware и пользовательский JWT.
- Private schema `project_internal` не открыта напрямую клиентским ролям.
- Read-only database RPC `public.mcp_project_read` проверяет `auth.uid()` по `project_internal.mcp_access_allowlist`.
- Allowlist предназначался для `chatgpt_depcifry`; роль Messenger B остаётся `student`. OAuth consent не повышает роль приложения.
- Исторически сервер описывался как read-only/diagnostic интерфейс к project memory, task registry, technical source documents, schema catalog и aggregate counts. Нет arbitrary SQL, доступа к содержимому чатов/файлов, управления ролями или deployment tools.

## Исторический MCP tool inventory

`get_project_snapshot`, `get_recent_project_changes`, `get_agent_instructions`, `get_canonical_task_registry`, `search_project_memory`, `list_project_memory`, `list_project_source_documents`, `get_project_source_document`, `get_database_catalog`, `get_project_counts`, `triage_incident`, `prepare_release_gate`.

Это перечень из старой документации сервера, а не утверждение, что эти инструменты доступны в ChatGPT. Реальные вызовы через Messenger B Control не были подтверждены.

## Исторические OAuth discovery сведения

Ранее проверялись следующие discovery endpoints:
- `https://snpdhynodoetuknfvpob.supabase.co/.well-known/oauth-authorization-server/auth/v1`
- `https://snpdhynodoetuknfvpob.supabase.co/auth/v1/.well-known/oauth-authorization-server`
- `https://snpdhynodoetuknfvpob.supabase.co/auth/v1/.well-known/openid-configuration`

Исторические ответы metadata подтверждали публичное discovery и DCR metadata, но не подтверждали регистрацию ChatGPT-клиента, согласие владельца или authenticated MCP initialize/tools/list.

## Статус и дальнейшие ограничения

- 2026-12-01 владелец проекта признал Messenger B Control и v2 заброшенными.
- Не пытаться чинить, обновлять, переустанавливать или пересоздавать клиентский плагин без отдельного прямого запроса.
- Для работы с проектом использовать другие штатные доступные интеграции GitHub, Supabase, Browser/TinyFish и другие инструменты по мере необходимости; не выдавать их результаты за вызовы заброшенного плагина.
- Не удалять Edge Functions, OAuth configuration/grants, allowlist, таблицы или исторические записи на основании решения об архивировании плагина.
- Никогда не хранить пароли, service-role keys, OAuth client secrets, access/refresh tokens или cookies в GitHub или project memory.
