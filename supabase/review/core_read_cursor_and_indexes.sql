-- REVIEW CANDIDATE ONLY. Not an applied migration. Run only on a disposable fixture.
-- Actual hosted deployment requires owner approval, generated migration, live
-- preconditions, role inventory, lock budget and independent review.
BEGIN;
REVOKE UPDATE (last_read_at,last_read_message_id) ON public.chat_members FROM authenticated;
CREATE INDEX mb_chat_members_user_chat_idx ON public.chat_members (user_id,chat_id);
CREATE INDEX mb_friendships_addressee_idx ON public.friendships (addressee_id);
CREATE INDEX mb_schedule_class_day_lesson_idx ON public.schedule_items (class_id,day_of_week,lesson_number);
CREATE INDEX mb_homework_class_due_idx ON public.homework_items (class_id,due_date);
CREATE INDEX mb_homework_progress_user_homework_idx ON public.homework_progress (user_id,homework_id);
COMMIT;
