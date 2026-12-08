'use strict';
// Shabbat window: Friday 17:00 up to (not including) Saturday 22:00, America/Detroit, all year.
// Uses Intl so daylight-saving changes are handled; never a fixed UTC offset.

const TZ = 'America/Detroit';
const START = { weekday: 5, minutes: 17 * 60 };
const END = { weekday: 6, minutes: 22 * 60 };
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function detroitParts(date) {
  const p = Object.fromEntries(fmt.formatToParts(date).map(x => [x.type, x.value]));
  return {
    weekday: DAYS[p.weekday],
    hour: Number(p.hour),
    minute: Number(p.minute),
    ymd: `${p.year}-${p.month}-${p.day}`,
  };
}

function inShabbatWindow(date) {
  const { weekday, hour, minute } = detroitParts(date);
  const m = hour * 60 + minute;
  if (weekday === START.weekday) return m >= START.minutes;
  if (weekday === END.weekday) return m < END.minutes;
  return false;
}

// Detroit wall time ('YYYY-MM-DD', 'HH:MM') to a Date. Guess UTC, read back, correct by the difference.
function detroitToDate(ymd, hm) {
  const [y, mo, d] = ymd.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = new Date(want);
  for (let k = 0; k < 2; k++) {
    const p = detroitParts(guess);
    const [py, pmo, pd] = p.ymd.split('-').map(Number);
    const got = Date.UTC(py, pmo - 1, pd, p.hour, p.minute);
    guess = new Date(guess.getTime() + (want - got));
  }
  return guess;
}

module.exports = { detroitParts, inShabbatWindow, detroitToDate, TZ };
