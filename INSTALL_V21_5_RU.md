# Messenger B v21.5 — Desktop + Push

## Included changes
- Desktop chat uses the full available message column at widths >= 821px, regardless of touch/hover pointer capabilities.
- Incoming message rows align left; outgoing rows align right. Long text, images, voice notes and polls can use a wider maximum width; short bubbles remain content-sized.
- App asset query versions and Service Worker cache are bumped to 20261130.7.
- Service Worker de-duplicates individual push events by eventId, not only the parent message ID.
- Newly added reactions invoke send-web-push for the original message author. Removing a reaction does not notify.
- Server response ok:false is logged as a warning for diagnosis.
- Added safe SQL repair for missing push_delivery_attempts, claim_push_delivery and finish_push_delivery. It does not modify Supabase-managed Storage tables.

## Deployment required
1. Run supabase/repairs/20261130_push_delivery_fix.sql in Supabase SQL Editor.
2. Deploy updated Edge Function from Messenger_B_v21_5_send-web-push_index.ts (provided in the release bundle) to the existing send-web-push function.
3. Merge this pull request to main to publish the website.
4. Close/reopen Android PWA; hard refresh desktop browser.

## Correct two-account test
- Account A sends a message to account B: B receives the notification.
- Account B reacts to A's message: A receives the notification.
- A sender does not get a push for their own message, and a reactor does not get a push for their own reaction. This is intentional.
- A test push checks device registration only; it does not exercise message or reaction delivery.
