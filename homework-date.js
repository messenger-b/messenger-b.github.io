(() => {
  'use strict';

  const monthEntries = [
    [1, ['января', 'январь', 'янв']],
    [2, ['февраля', 'февраль', 'фев']],
    [3, ['марта', 'март', 'мар']],
    [4, ['апреля', 'апрель', 'апр']],
    [5, ['мая', 'май']],
    [6, ['июня', 'июнь', 'июн']],
    [7, ['июля', 'июль', 'июл']],
    [8, ['августа', 'август', 'авг']],
    [9, ['сентября', 'сентябрь', 'сен', 'сент']],
    [10, ['октября', 'октябрь', 'окт']],
    [11, ['ноября', 'ноябрь', 'ноя']],
    [12, ['декабря', 'декабрь', 'дек']],
  ];
  const monthPattern = monthEntries.flatMap(([, aliases]) => aliases)
    .sort((a, b) => b.length - a.length)
    .map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');

  function formatDate(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) return null;
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function parseCandidate(value, fallbackYear) {
    const text = String(value || '').trim();
    if (!text) return null;

    let match = text.match(/(?:^|[^\d])(20\d{2})-(\d{1,2})-(\d{1,2})(?=$|[^\d])/);
    if (match) return formatDate(match[1], match[2], match[3]);

    match = text.match(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?(?=$|[^\d])/);
    if (match) {
      let year = match[3] ? Number(match[3]) : fallbackYear;
      if (year < 100) year += 2000;
      return formatDate(year, match[2], match[1]);
    }

    match = text.match(new RegExp(`(?:^|\\D)(\\d{1,2})\\s+(${monthPattern})(?![\\p{L}\\p{N}])\\.?\\s*(20\\d{2}|\\d{2})?(?![\\p{L}\\p{N}])`, 'iu'));
    if (match) {
      const token = match[2].toLocaleLowerCase('ru-RU').replace(/\.$/, '');
      const month = monthEntries.find(([, aliases]) => aliases.some((alias) => token.startsWith(alias)))?.[0];
      let year = match[3] ? Number(match[3]) : fallbackYear;
      if (year < 100) year += 2000;
      return month ? formatDate(year, month, match[1]) : null;
    }
    return null;
  }

  function getSortKey(item, now = new Date()) {
    const year = Number(now.getFullYear()) || new Date().getFullYear();
    for (const candidate of [item?.dueDate, item?.title, item?.description]) {
      const parsed = parseCandidate(candidate, year);
      if (parsed) return parsed;
    }
    return null;
  }

  window.MBHomeworkDate = Object.freeze({ getSortKey });
})();
