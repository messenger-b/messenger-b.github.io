# Настройка закрытого хранилища Alce

Файлы паспортов, фото, подписей, логотипов и уставов должны находиться в отдельном **private** bucket. Не используйте публичный `messenger-files`.

## 1. Создать bucket

Supabase Dashboard → Storage → New bucket:

- Name: `alce-private`
- Public bucket: **OFF / Private**
- File size limit: 50 MB (проект Supabase Free; глобальный лимит тарифа)
- Allowed MIME types: `image/jpeg,image/png,image/webp,image/heic,application/pdf`

Не меняйте настройки существующего bucket `messenger-files`.

## 2. Создать Storage policies через интерфейс

Откройте Storage → Policies → bucket `alce-private` → New policy → For full customization. Создайте две политики для `storage.objects`. Не выполняйте `ALTER TABLE storage.objects` и не включайте RLS вручную: таблица Storage управляется Supabase.

### INSERT — заявитель загружает файлы только в своё заявление

Target role: authenticated. Operation: INSERT. В поле WITH CHECK:

```sql
bucket_id = 'alce-private'
and (storage.foldername(name))[1] = 'applications'
and (storage.foldername(name))[3] = (select auth.uid())::text
and exists (
  select 1
  from public.alce_applications a
  where a.id::text = (storage.foldername(name))[2]
    and a.applicant_id = (select auth.uid())
    and a.status in ('submitted', 'needs_info')
)
```

### SELECT — заявитель и назначенный проверяющий читают только разрешённые документы

Target role: authenticated. Operation: SELECT. В поле USING:

```sql
bucket_id = 'alce-private'
and (storage.foldername(name))[1] = 'applications'
and exists (
  select 1
  from public.alce_applications a
  where a.id::text = (storage.foldername(name))[2]
    and (
      a.applicant_id = (select auth.uid())
      or exists (
        select 1
        from public.alce_reviewers r
        where r.user_id = (select auth.uid())
          and r.is_active
          and (r.service_type is null or r.service_type = a.service_type)
          and (a.assigned_reviewer_id is null or a.assigned_reviewer_id = (select auth.uid()))
      )
    )
)
```

Больше политик для UPDATE/DELETE пока не создавайте: загруженные документы неизменяемы, удаление доступно только через отдельную процедуру хранения/сроков.

## 3. Пути файлов

Приложение использует структуру:

`applications/{application_uuid}/{user_uuid}/{field}-{random_uuid}.{ext}`

Поддерживаемые поля:
- passport: `photo`, `signature`
- legal_entity: `logo`, `charter` (PDF)

Приватная ссылка создаётся на 5 минут при открытии файла. Никогда не публикуйте постоянные публичные URL на такие документы.

## 4. Проверка

После создания bucket и двух политик отправьте тестовое заявление с тестовым изображением. Убедитесь, что:
- заявитель видит собственный файл;
- другой ученик не может открыть его;
- назначенный проверяющий может открыть файл только по разрешённому направлению;
- пользователь другого направления получает отказ.

## 5. Повторная загрузка документов после запроса сведений

Если проверяющий присвоил заявлению статус `needs_info`, заявитель может добавить недостающие файлы. Другие поля заявления и его статус остаются недоступны для самостоятельного изменения.

Убедитесь, что INSERT-политика Storage разрешает загрузку не только для `submitted`, но и для `needs_info`. В условии INSERT замените строку:

```sql
and a.status = 'submitted'
```

на:

```sql
and a.status in ('submitted', 'needs_info')
```

## 6. История поступления документов

Начиная с миграции `alce_document_events_v1_3`, каждое изменение списка вложений записывается в журнал заявления как событие «К заявлению добавлен документ».
