-- Remove non-client table privileges that are not protected by RLS.
-- Restrict user_settings SELECT/INSERT/UPDATE to the explicit client allowlist.
-- app_lock_pin remains accessible only through the dedicated PIN RPC functions.

begin;
revoke truncate, references, trigger, maintain on all tables in schema public from anon, authenticated;

revoke select, insert, update on table public.user_settings from authenticated;

grant select (
  user_id, theme, accent, wallpaper, font_size, bubble_radius, bubble_style,
  compact_mode, animations_enabled, large_emojis, send_on_enter, sound_enabled,
  desktop_notifications, hide_notif_preview, show_last_seen, show_typing,
  allow_dm, allow_group_add, allow_friend_requests, show_read_receipts
) on table public.user_settings to authenticated;

grant insert (
  user_id, theme, accent, wallpaper, font_size, bubble_radius, bubble_style,
  compact_mode, animations_enabled, large_emojis, send_on_enter, sound_enabled,
  desktop_notifications, hide_notif_preview, show_last_seen, show_typing,
  allow_dm, allow_group_add, allow_friend_requests, show_read_receipts
) on table public.user_settings to authenticated;

grant update (
  user_id, theme, accent, wallpaper, font_size, bubble_radius, bubble_style,
  compact_mode, animations_enabled, large_emojis, send_on_enter, sound_enabled,
  desktop_notifications, hide_notif_preview, show_last_seen, show_typing,
  allow_dm, allow_group_add, allow_friend_requests, show_read_receipts
) on table public.user_settings to authenticated;

commit;
notify pgrst, 'reload schema';
