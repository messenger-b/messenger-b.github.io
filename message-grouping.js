/* Messenger B — Telegram-like message grouping.
 * Groups consecutive messages from the same sender within five minutes and the same local day.
 * The helper is deliberately pure so it can be tested independently from the DOM.
 */
(() => {
  'use strict';

  const DEFAULT_WINDOW_MS = 5 * 60 * 1000;

  function senderId(message) {
    const value = message?.senderId ?? message?.sender_id ?? message?.sender?.id;
    return value == null ? '' : String(value);
  }

  function timestamp(message) {
    const value = message?.createdAt ?? message?.created_at;
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return NaN;
      return Number.isInteger(value) && value >= 1e9 && value < 1e10 ? value * 1000 : value;
    }
    if (typeof value === 'string' && /^\d{10,13}$/.test(value.trim())) {
      const numeric = Number(value.trim());
      return value.trim().length === 10 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function sameLocalDay(a, b) {
    const da = new Date(a), db = new Date(b);
    return da.getFullYear() === db.getFullYear()
      && da.getMonth() === db.getMonth()
      && da.getDate() === db.getDate();
  }

  function canJoin(previous, current, maxGapMs = DEFAULT_WINDOW_MS) {
    if (!previous || !current) return false;
    const previousSender = senderId(previous);
    const currentSender = senderId(current);
    if (!previousSender || previousSender !== currentSender) return false;
    const a = timestamp(previous), b = timestamp(current);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return false;
    if (!sameLocalDay(a, b) || (b - a) > maxGapMs) return false;
    // Never visually merge a system/event row with ordinary chat messages.
    if (previous.system || current.system || (previous.msgType ?? previous.msg_type) === 'system' || (current.msgType ?? current.msg_type) === 'system') return false;
    return true;
  }

  function positions(messages, maxGapMs = DEFAULT_WINDOW_MS) {
    const items = Array.isArray(messages) ? messages : [];
    return items.map((message, index) => {
      const joinsPrevious = index > 0 && canJoin(items[index - 1], message, maxGapMs);
      const joinsNext = index < items.length - 1 && canJoin(message, items[index + 1], maxGapMs);
      if (joinsPrevious && joinsNext) return 'middle';
      if (joinsPrevious) return 'end';
      if (joinsNext) return 'start';
      return 'single';
    });
  }

  const api = Object.freeze({ canJoin, positions, DEFAULT_WINDOW_MS });
  if (typeof window !== 'undefined') window.MBMessageGrouping = api;
  if (typeof globalThis !== 'undefined') globalThis.MBMessageGrouping = api;
})();
