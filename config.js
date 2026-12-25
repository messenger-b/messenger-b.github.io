// Вставьте сюда 2 значения из Supabase:
// Project Settings -> API -> Project URL и Publishable / anon public key
window.MESSENGER_B_CONFIG = {
  // Release candidate: hosted SQL deployed; merge requires authenticated smoke and CI.
  IDEMPOTENT_TEXT_SEND: true,
  IDEMPOTENT_MEDIA_SEND: true,
  // Public Broadcast/Presence are retired. Enable only after the reviewed backend is deployed.
  AUTHENTICATED_ACTIVITY: true,
  PRIVATE_DATA_CHANNEL: true,
  SUPABASE_URL: 'https://snpdhynodoetuknfvpob.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Y3ATQFAJIJEOgm2n2RRfWA_YXOGzg7R',
  // Публичный VAPID-ключ для подписки браузера. Приватный ключ сюда НЕ добавлять.
  VAPID_PUBLIC_KEY: 'BIg8dnzvYWoJURuuavs5Vb4TJ1whuXQ2SAycb0GRORfezaAZds8S1nYp3KS8CP-SulbstwwEYtO8zf6g5rPChPg',
};