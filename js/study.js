(function () {
  "use strict";

  const KEY_PREFIX = "sv.study.minutes.";
  const SESSIONS_KEY = "sv.study.sessions";
  const MAX_SESSIONS = 1000;
  const GOAL_KEY = "sv.study.goal";
  const GOAL_NOTICE_PREFIX = "sv.study.goal-notice.";
  const DEFAULT_GOAL_MINUTES = 180;
  const MAX_GOAL_MINUTES = 1440;
  const POMODORO_MINUTES = 45;
  const POMODORO_FOCUS_OPTIONS = [25, 45];

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  // 日期纪律：任何需要日期的地方都现场 new Date()，禁止在 init 缓存“今天”（跨午夜会写错日期）。
  function dateKeyOf(date) {
    const current = date instanceof Date ? date : new Date();
    return [current.getFullYear(), pad(current.getMonth() + 1), pad(current.getDate())].join("-");
  }

  function todayKey() {
    return dateKeyOf(new Date());
  }

  function storageKey(key) {
    return KEY_PREFIX + key;
  }

  function readMinutes(key) {
    try {
      const raw = localStorage.getItem(storageKey(key));
      if (raw == null || raw === "") {
        return 0;
      }
      const value = Number(raw);
      return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    } catch (_) {
      return 0;
    }
  }

  function getMinutes(key) {
    return readMinutes(key);
  }

  function addMinutes(key, amount) {
    const step = Number(amount) || 0;
    const next = readMinutes(key) + (step > 0 ? Math.round(step) : 0);
    try {
      localStorage.setItem(storageKey(key), String(next));
    } catch (_) {}
    return next;
  }

  function normalizeSession(value) {
    if (!value || typeof value !== "object") {
      return null;
    }
    const minutes = Math.floor(Number(value.minutes));
    const endAt = Number(value.endAt);
    const startAt = Number(value.startAt);
    if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(endAt)) {
      return null;
    }
    return {
      id: String(value.id || endAt + "-" + minutes),
      startAt: Number.isFinite(startAt) ? startAt : endAt - minutes * 60000,
      endAt: endAt,
      minutes: minutes
    };
  }

  function readSessions() {
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .map(normalizeSession)
        .filter(Boolean)
        .sort((a, b) => b.endAt - a.endAt)
        .slice(0, MAX_SESSIONS);
    } catch (_) {
      return [];
    }
  }

  function writeSessions(sessions) {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
    } catch (_) {}
  }

  function getSessions(limit) {
    const sessions = readSessions();
    const count = Math.floor(Number(limit));
    return Number.isFinite(count) && count > 0 ? sessions.slice(0, count) : sessions;
  }

  function mergeSessions(list) {
    const merged = new Map();
    readSessions().forEach((session) => {
      merged.set(session.id, session);
    });
    (Array.isArray(list) ? list : []).forEach((value) => {
      const session = normalizeSession(value);
      if (!session) {
        return;
      }
      const current = merged.get(session.id);
      if (!current || session.endAt > current.endAt ||
          (session.endAt === current.endAt && session.minutes > current.minutes)) {
        merged.set(session.id, session);
      }
    });
    const sessions = Array.from(merged.values())
      .sort((a, b) => b.endAt - a.endAt)
      .slice(0, MAX_SESSIONS);
    // 远端/手动补记的 sessions 也要计入当天总量；只补差额，避免重复累加。
    const daily = {};
    sessions.forEach((session) => {
      const key = dateKeyOf(new Date(session.endAt));
      daily[key] = (daily[key] || 0) + Number(session.minutes || 0);
    });
    Object.keys(daily).forEach((key) => {
      const current = Number(readMinutes(key)) || 0;
      if (daily[key] > current) {
        addMinutes(key, daily[key] - current);
      }
    });
    writeSessions(sessions);
    document.dispatchEvent(new CustomEvent("study-updated"));
    return sessions;
  }

  function normalizeGoal(value) {
    const minutes = Math.round(Number(value));
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return DEFAULT_GOAL_MINUTES;
    }
    return Math.min(MAX_GOAL_MINUTES, Math.max(1, minutes));
  }

  function getGoal() {
    try {
      const raw = localStorage.getItem(GOAL_KEY);
      return raw == null || raw === "" ? DEFAULT_GOAL_MINUTES : normalizeGoal(raw);
    } catch (_) {
      return DEFAULT_GOAL_MINUTES;
    }
  }

  function setGoal(value) {
    const goal = normalizeGoal(value);
    try {
      localStorage.setItem(GOAL_KEY, String(goal));
    } catch (_) {}
    return goal;
  }

  // 达成提示每天最多一次；日期现算，跨午夜后自动换新 key。
  function consumeGoalNotice() {
    const key = todayKey();
    if (readMinutes(key) < getGoal()) {
      return false;
    }
    try {
      const noticeKey = GOAL_NOTICE_PREFIX + key;
      if (localStorage.getItem(noticeKey) === "1") {
        return false;
      }
      localStorage.setItem(noticeKey, "1");
      return true;
    } catch (_) {
      return false;
    }
  }

  // 本周一 00:00 至今（含今天），按自然周。
  function weekTotal() {
    const now = new Date();
    const mondayOffset = (now.getDay() + 6) % 7;
    let sum = 0;
    for (let i = mondayOffset; i >= 0; i -= 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      sum += readMinutes(dateKeyOf(day));
    }
    return sum;
  }

  // 本周一至周日 7 天的分钟数序列（周一在前），供「本周学习」条形图；
  // 每次调用现场取今天，不缓存，跨午夜/跨周自然翻转。
  function weekSeries() {
    const now = new Date();
    const mondayOffset = (now.getDay() + 6) % 7;
    const labels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    const today = dateKeyOf(now);
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset + i);
      const key = dateKeyOf(day);
      days.push({
        label: labels[i],
        key: key,
        minutes: readMinutes(key),
        isToday: key === today
      });
    }
    return days;
  }

  // 最近 total 天（含今天），标签只保留日期，今天由 isToday 标记。
  // 每次调用都现场取当前日期，不缓存跨午夜结果。
  function recentSeries(total) {
    const count = Number.isInteger(Number(total)) && Number(total) > 0
      ? Math.min(Number(total), 60)
      : 14;
    const now = new Date();
    const today = dateKeyOf(now);
    const days = [];
    for (let i = count - 1; i >= 0; i -= 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = dateKeyOf(day);
      days.push({
        label: pad(day.getMonth() + 1) + "-" + pad(day.getDate()),
        key: key,
        date: key,
        minutes: readMinutes(key),
        isToday: key === today
      });
    }
    return days;
  }

  // 从今天往前数连续有学习记录的天数；今天为 0 时从昨天起算。
  function streakDays() {
    const now = new Date();
    const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let count = 0;
    if (readMinutes(dateKeyOf(cursor)) <= 0) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (readMinutes(dateKeyOf(cursor)) > 0) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }

  // month 取 1-based（12 月传 12）；days 为 7 列对齐数组，行首补位为 null；
  // isToday 在每次调用时用当时的今天判断，不缓存。
  function normalizeYearMonth(year, month) {
    const now = new Date();
    const y = Number(year);
    const m = Number(month);
    return {
      year: Number.isInteger(y) && y >= 1 && y <= 9999 ? y : now.getFullYear(),
      month: Number.isInteger(m) && m >= 1 && m <= 12 ? m : now.getMonth() + 1
    };
  }

  function monthData(year, month) {
    const now = new Date();
    const normalized = normalizeYearMonth(year, month);
    const y = normalized.year;
    const m = normalized.month;
    const first = new Date(y, m - 1, 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // 周一开头
    const today = todayKey();
    const days = [];
    let total = 0;
    for (let i = 0; i < lead; i += 1) {
      days.push(null);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const key = dateKeyOf(new Date(y, m - 1, d));
      const minutes = readMinutes(key);
      total += minutes;
      days.push({ day: d, minutes: minutes, isToday: key === today });
    }
    while (days.length % 7 !== 0) {
      days.push(null);
    }
    return { year: y, month: m, days: days, total: total };
  }

  // 按实际专注分钟数累加，并按预定结束时刻记到当天：跨午夜时以结束时刻的本地日期为准。
  function recordPomodoro(minutes, endAtMs) {
    const sessionMinutes = Math.floor(Number(minutes));
    const requestedEndAt = Number(endAtMs);
    const completedAt = new Date(Number.isFinite(requestedEndAt) ? requestedEndAt : Date.now());
    if (!Number.isFinite(sessionMinutes) || sessionMinutes <= 0) {
      return getMinutes(dateKeyOf(completedAt));
    }
    const key = dateKeyOf(completedAt);
    const endAt = completedAt.getTime();
    const session = {
      id: endAt + "-" + sessionMinutes,
      startAt: endAt - sessionMinutes * 60000,
      endAt: endAt,
      minutes: sessionMinutes
    };
    const sessions = readSessions().filter((item) => item.id !== session.id);
    sessions.unshift(session);
    sessions.sort((a, b) => b.endAt - a.endAt);
    writeSessions(sessions);

    const value = addMinutes(key, sessionMinutes);
    document.dispatchEvent(new CustomEvent("study-updated"));
    return value;
  }

  function seedStudyData(payload) {
    if (!payload || typeof payload !== "object" || !payload.days || typeof payload.days !== "object") {
      return;
    }
    Object.keys(payload.days).forEach((key) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        return;
      }
      const minutes = Number(payload.days[key]);
      if (!Number.isFinite(minutes) || minutes < 0) {
        return;
      }
      try {
        if (localStorage.getItem(storageKey(key)) == null) {
          localStorage.setItem(storageKey(key), String(Math.floor(minutes)));
        }
      } catch (_) {}
    });
  }

  function init() {
    fetch("./data/study.json", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.json();
      })
      .then(seedStudyData)
      .catch(() => {})
      .then(() => {
        document.dispatchEvent(new CustomEvent("study-updated"));
      });

    // 只探测存储可用性，不缓存任何日期。
    return {
      todayKey: todayKey(),
      todayMinutes: getMinutes(todayKey()),
      weekMinutes: weekTotal()
    };
  }

  window.STUDYVAULT_STUDY = {
    FOCUS_MINUTES: POMODORO_MINUTES,
    FOCUS_OPTIONS: POMODORO_FOCUS_OPTIONS.slice(),
    BREAK_MINUTES: 5,
    DEFAULT_GOAL_MINUTES: DEFAULT_GOAL_MINUTES,
    todayKey: todayKey,
    getMinutes: getMinutes,
    addMinutes: addMinutes,
    getGoal: getGoal,
    setGoal: setGoal,
    consumeGoalNotice: consumeGoalNotice,
    streakDays: streakDays,
    weekTotal: weekTotal,
    weekSeries: weekSeries,
    recentSeries: recentSeries,
    monthData: monthData,
    recordPomodoro: recordPomodoro,
    getSessions: getSessions,
    mergeSessions: mergeSessions,
    init: init
  };
})();
