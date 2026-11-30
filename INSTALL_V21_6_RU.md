# Messenger B v21.6 — Live Sync

## What changed
- Realtime remains the primary low-latency channel.
- Added a foreground fallback sync every 4 seconds for chat summaries, the currently opened chat, privacy-filtered user presence and the currently visible academic/friends section.
- New messages found by polling are merged into the open message list; previously loaded older history remains in place.
- Reactions, edits, deleted state, poll state and read state are reconciled for the latest 40 messages.
- Chat-list polling detects unseen new last messages and displays one in-app notification without duplicating an event already received through Realtime.
- Presence now uses both Supabase Realtime and the already existing privacy-filtered get_profile_presence_visibility RPC / profiles.last_seen snapshot.
- Presence heartbeat is 12 seconds; DB fallback marks a user online only for a recent timestamp (35 seconds), unless a Realtime leave event has explicitly marked the user offline.
- Polling pauses while the app is backgrounded/offline and resumes immediately when the page becomes visible.

## Deployment
No SQL migration or Edge Function deployment is required.
Merge the PR to main and let GitHub Pages publish. Then hard-refresh the desktop browser; close and reopen the Android PWA so the Service Worker updates.

## Notes
Browser timer polling cannot run reliably while a mobile browser/PWA is suspended by the operating system. System Push remains the background delivery mechanism; 4-second synchronization runs while the app is in the foreground and immediately on return.
