(function () {
  "use strict";

  const mock = window.STUDYVAULT_MOCK;
  if (!mock) {
    return;
  }

  const PAGES = ["dashboard", "notes", "tasks", "logs", "profile", "editor"];
  const TASK_FILTERS = [
    { value: "全部", label: "全部" },
    { value: "pending", label: "待审" },
    { value: "running", label: "执行中" },
    { value: "merged", label: "已合并" },
    { value: "failed", label: "失败" }
  ];
  const LOG_KEY_PREFIX = "studyvault.log.";
  const THEME_KEY = "studyvault.theme";
  const DRAFT_KEY_PREFIX = "sv.editor.draft.";
  const EDITOR_DRAFT_DELAY = 400;
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const GITHUB_CONFIG_KEY = "sv.github";
  const GITHUB_DEFAULT_REPO = "zjbnp6666/studyvault-data";
  const GITHUB_DEFAULT_NOTE_REPO = "zjbnp6666/bao-study";
  const GITHUB_LOG_PREFIX = "data/logs/";
  const GITHUB_STUDY_PATH = "data/study.json";
  const GITHUB_STUDY_MESSAGE = "study: update from desktop";
  const GITHUB_SESSIONS_PATH = "data/study-sessions.json";
  const GITHUB_SESSIONS_MESSAGE = "study: sync sessions";
  const GITHUB_PUBLISH_DELAY = 2000;
  const STUDY_MINUTES_PREFIX = "sv.study.minutes.";
  const SW_PROMPT_KEY = "sv.sw.prompted";
  const SW_RELOAD_KEY = "sv.sw.auto-reloaded";
  const GITHUB_SOURCE_LABELS = {
    notes: "笔记",
    daily: "看板",
    tasks: "任务",
    study: "学习时长",
    tokenUsage: "Token"
  };

  const state = {
    page: "dashboard",
    noteQuery: "",
    noteCategory: "全部",
    taskFilter: "全部",
    selectedNoteId: mock.meta.defaultNoteId || mock.notes[0].id,
    editorLoaded: false,
    editorNew: false,
    editorDraftId: "",
    editorPath: "",
    editorDirty: false,
    notePaths: {},
    logDateKey: "",
    logSavedAt: null,
    logSyncText: "",
    studyMonth: null,
    weeklyNotes: null,
    weeklyTasks: null,
    realDataLoaded: false,
    tokenUsageSource: "",
    githubApplied: false,
    ghSyncedAt: "",
    githubStatusText: "",
    githubLastWriteAt: "",
    githubLastWriteError: "",
    lastRefreshAt: ""
  };

  let toastTimer = 0;
  let goalReachedLast = null;
  let editorDraftTimer = 0;
  let githubPublishTimer = 0;
  let githubPublishInFlight = false;
  let githubPublishQueued = false;
  let serviceWorkerRegistration = null;
  let swUpdatePrompted = false;
  let swUpdateReady = false;
  let swReloading = false;
  let lastAutoRefresh = 0;

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.from((root || document).querySelectorAll(selector));
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[char];
    });
  }

  function setText(selector, value) {
    const element = $(selector);
    if (element) {
      element.textContent = String(value);
    }
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function getLocalDateKey(date) {
    const current = date || new Date();
    return [current.getFullYear(), pad(current.getMonth() + 1), pad(current.getDate())].join("-");
  }

  function formatDateLabel(date) {
    const current = date || new Date();
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return pad(current.getMonth() + 1) + "-" + pad(current.getDate()) + " " + weekdays[current.getDay()];
  }

  function formatClock(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return pad(date.getHours()) + ":" + pad(date.getMinutes());
  }

  function formatSessionDate(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function currentClock() {
    return formatClock(new Date().toISOString());
  }

  function cleanNotePath(path) {
    return String(path || "").trim().replace(/^\/+/, "").replace(/^\.\//, "");
  }

  function fnv1a(text) {
    const value = String(text);
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash;
  }

  function noteIdFromPath(path) {
    return "n" + fnv1a(path).toString(16).padStart(8, "0");
  }

  function rememberNotePaths(payload) {
    const list = Array.isArray(payload)
      ? payload
      : (payload && Array.isArray(payload.notes) ? payload.notes : []);
    list.forEach((item) => {
      const path = cleanNotePath(item && (item.path || item.name));
      if (!path) {
        return;
      }
      const title = String(item && (item.name || item.title) || "").trim();
      state.notePaths[noteIdFromPath(path)] = path;
      if (title) {
        state.notePaths["title:" + title] = path;
      }
    });
  }

  function pathForNote(note) {
    if (!note) {
      return "";
    }
    const direct = cleanNotePath(note.path);
    if (direct) {
      return direct;
    }
    return state.notePaths[note.id] || state.notePaths["title:" + note.title] || "";
  }

  function safeNoteFilename(title) {
    const value = String(title || "")
      .trim()
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/^[.\s]+|[.\s]+$/g, "");
    return value || "未命名笔记";
  }

  function newNotePath(title) {
    return "inbox/" + safeNoteFilename(title) + ".md";
  }

  function sourceTag(value) {
    const text = String(value == null ? "" : value).trim();
    if (!text) {
      return "";
    }
    if (text === "github") {
      return "GitHub";
    }
    if (text === "local") {
      return "本地";
    }
    if (text === "mock") {
      return "示例";
    }
    return text;
  }

  function summarizeSources(sources) {
    const found = { github: false, local: false, mock: false };
    if (sources && typeof sources === "object") {
      ["notes", "daily", "tasks", "study", "tokenUsage"].forEach((key) => {
        const tag = String(sources[key] == null ? "" : sources[key]).toLowerCase();
        if (tag.indexOf("github") !== -1) {
          found.github = true;
        } else if (tag.indexOf("local") !== -1) {
          found.local = true;
        } else if (tag.indexOf("mock") !== -1) {
          found.mock = true;
        }
      });
    }
    const parts = [];
    if (found.github) {
      parts.push("GitHub");
    }
    if (found.local) {
      parts.push("本地");
    }
    if (found.mock) {
      parts.push("示例");
    }
    return parts.join(" + ") || "示例";
  }

  function formatHours(minutes) {
    const hours = Math.round(((Number(minutes) || 0) / 60) * 10) / 10;
    return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
  }

  function timestampValue(value) {
    if (value instanceof Date) {
      return value.getTime();
    }
    if (typeof value === "number") {
      return value < 1000000000000 ? value * 1000 : value;
    }
    const text = String(value == null ? "" : value).trim();
    if (!text) {
      return NaN;
    }
    let parsed = new Date(text).getTime();
    if (Number.isNaN(parsed)) {
      parsed = new Date(text.replace(" ", "T")).getTime();
    }
    return parsed;
  }

  function isWithinLastWeek(value, now) {
    const time = timestampValue(value);
    return Number.isFinite(time) && time <= now && time >= now - WEEK_MS;
  }

  function countRecentNotes(notes, now) {
    if (!Array.isArray(notes)) {
      return 0;
    }
    return notes.filter((note) => note && isWithinLastWeek(note.mtime, now)).length;
  }

  function countRecentTasks(tasks, now) {
    if (!Array.isArray(tasks)) {
      return 0;
    }
    const dated = tasks.filter((task) => {
      return task && task.updated != null && String(task.updated).trim() !== "";
    });
    if (!dated.length) {
      return tasks.length;
    }
    return dated.filter((task) => isWithinLastWeek(task.updated, now)).length;
  }

  function metricMarkup(items) {
    return items.map((item) => {
      // 守卫：统计值（含「小时」）缺省时回退 0，不渲染 "undefined"
      const value = item && item.value != null ? item.value : 0;
      const label = item && item.label != null ? item.label : "";
      return '<div class="metric">' +
        '<span class="metric-value">' + escapeHTML(value) + '</span>' +
        '<span class="metric-label">' + escapeHTML(label) + '</span>' +
        '</div>';
    }).join("");
  }

  function statusClass(status) {
    return status === "pending" ? "status-pending" :
      status === "running" ? "status-running" :
        status === "merged" ? "status-merged" : "status-failed";
  }

  function statusLabel(task) {
    return task.statusLabel || {
      pending: "待审",
      running: "执行中",
      merged: "已合并",
      failed: "失败"
    }[task.status] || task.status;
  }

  function renderList(selector, items) {
    const list = $(selector);
    if (!list) {
      return;
    }
    list.innerHTML = items.map((item) => "<li>" + escapeHTML(item) + "</li>").join("");
  }

  function renderDashboard() {
    const dashboard = mock.dashboard;

    renderList("#today-list", dashboard.today);
    renderList("#tomorrow-list", dashboard.tomorrow);
    renderList("#unsure-list", dashboard.unsure);
    setText("#today-count", dashboard.today.length + " 条");
    setText("#tomorrow-count", dashboard.tomorrow.length + " 条");
    setText("#unsure-count", dashboard.unsure.length + " 条");

    const aiMetrics = $("#ai-metrics");
    if (aiMetrics) {
      aiMetrics.innerHTML = metricMarkup(dashboard.aiSummary);
    }

    const aiTasks = $("#ai-tasks");
    if (aiTasks) {
      aiTasks.innerHTML = mock.tasks.map((task) => {
        return '<article class="mini-task">' +
          '<div class="task-top">' +
          '<span class="task-id">' + escapeHTML(task.id) + '</span>' +
          '<span class="status ' + statusClass(task.status) + '">' + escapeHTML(statusLabel(task)) + '</span>' +
          '</div>' +
          '<h3 class="task-name">' + escapeHTML(task.agent + ": " + task.title) + '</h3>' +
          '<p class="task-meta">' + escapeHTML(task.repo + " · " + task.time + (task.detail ? " · " + task.detail : "")) + '</p>' +
          '</article>';
      }).join("");
    }

    const recentList = $("#recent-list");
    if (recentList) {
      recentList.innerHTML = mock.recentUpdates.map((item) => {
        return '<button class="recent-item" type="button" data-note-id="' + escapeHTML(item.noteId) + '">' +
          '<span class="recent-copy">' +
          '<span class="recent-title">' + escapeHTML(item.title) + '</span>' +
          '<span class="recent-meta">' + escapeHTML(item.meta) + '</span>' +
          '</span>' +
          '<svg class="icon" aria-hidden="true"><use href="#icon-arrow"></use></svg>' +
          '</button>';
      }).join("");
    }

    setText("#quick-log-date", mock.meta.dateLabel);
    const quickLogList = $("#quick-log-list");
    if (quickLogList) {
      quickLogList.innerHTML = dashboard.today.slice(0, 3).map((item) => {
        return "<li>" + escapeHTML(item) + "</li>";
      }).join("");
    }

    renderWeeklyMetrics();
  }

  function renderWeeklyMetrics() {
    const study = studyModule();
    const weekMinutes = study ? Number(study.weekTotal()) || 0 : 0;
    const now = Date.now();
    let notesValue = mock.weekly[0] ? mock.weekly[0].value : 0;
    let tasksValue = mock.weekly[1] ? mock.weekly[1].value : 0;

    if (state.weeklyNotes) {
      notesValue = countRecentNotes(state.weeklyNotes, now);
    } else if (state.realDataLoaded && mock.notes.some((note) => note && note.mtime != null)) {
      notesValue = countRecentNotes(mock.notes, now);
    }

    if (state.weeklyTasks) {
      tasksValue = countRecentTasks(state.weeklyTasks, now);
    } else if (state.realDataLoaded) {
      tasksValue = countRecentTasks(mock.tasks, now);
    }

    const markup = metricMarkup([
      { value: notesValue, label: "笔记" },
      { value: tasksValue, label: "任务" },
      { value: formatHours(weekMinutes), label: "小时" }
    ]);
    ["#week-metrics-dashboard", "#week-metrics-logs"].forEach((selector) => {
      const container = $(selector);
      if (container) {
        container.innerHTML = markup;
      }
    });
  }

  function formatTokenTotal(tokens) {
    const value = Math.max(0, Math.round(Number(tokens) || 0));
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function normalizeTokenUsage(source) {
    if (!source || !Array.isArray(source.models)) {
      return null;
    }
    const models = source.models.map((model) => {
      return {
        key: model.key || model.label || "model",
        label: model.label || model.key || "Model",
        real: Number(model.real != null ? model.real : model.tokens) || 0,
        cache: Number(model.cache) || 0,
        calls: Number(model.calls) || 0
      };
    });
    const totals = source.totals || {};
    const history = Array.isArray(source.history) ? source.history.map((item) => {
      const perModel = item && item.models || {};
      return {
        date: String(item && item.date || ""),
        total: Number(item && item.total) || 0,
        models: {
          claude: Number(perModel.claude) || 0,
          codex: Number(perModel.codex) || 0,
          glm: Number(perModel.glm) || 0,
          workbuddy: Number(perModel.workbuddy) || 0
        }
      };
    }).filter((item) => item.date) : [];
    return {
      date: source.date || "",
      totals: {
        real: totals.real != null ? Number(totals.real) || 0 : models.reduce((sum, model) => sum + model.real, 0),
        cache: totals.cache != null ? Number(totals.cache) || 0 : models.reduce((sum, model) => sum + model.cache, 0)
      },
      models: models,
      history: history
    };
  }

  function tokenModelsMarkup(usage) {
    const models = usage.models.slice().sort((a, b) => (b.real + b.cache) - (a.real + a.cache));
    return '<div class="token-models">' +
      models.map((model) => {
        return '<div class="token-model-card">' +
          '<span class="token-model-name">' + escapeHTML(model.label) + '</span>' +
          '<span class="token-model-real">' + escapeHTML(formatTokenTotal(model.real + model.cache)) + '</span>' +
          '</div>';
      }).join("") +
      '</div>';
  }

  function tokenTotalMarkup(usage) {
    const total = (Number(usage.totals.real) || 0) + (Number(usage.totals.cache) || 0);
    return '<div class="token-total">' +
      '<span class="token-total-label">总计</span>' +
      '<span class="token-total-value">' + escapeHTML(formatTokenTotal(total)) + '</span>' +
      '</div>';
  }

  function tokenHistoryMarkup(usage) {
    const history = (usage.history || []).slice(-7);
    if (!history.length) {
      return "";
    }
    const today = studyModule() ? studyModule().todayKey() : "";
    const rows = history.slice().reverse().map((item) => {
      const monthDay = item.date.slice(5);
      const isToday = item.date === today || item.date === usage.date;
      const parts = [
        ["Claude", item.models.claude],
        ["Codex", item.models.codex],
        ["GLM", item.models.glm],
        ["WorkBuddy", item.models.workbuddy]
      ].filter((pair) => pair[1] > 0)
        .map((pair) => pair[0] + " " + formatTokenTotal(pair[1]));
      return '<div class="token-log-row">' +
        '<span class="token-log-date">' + escapeHTML(monthDay) + (isToday ? " 今天" : "") + '</span>' +
        '<span class="token-log-total">' + escapeHTML(item.total > 0 ? formatTokenTotal(item.total) : "—") + '</span>' +
        '<span class="token-log-break">' + escapeHTML(parts.length ? parts.join(" · ") : "无记录") + '</span>' +
        '</div>';
    }).join("");
    return '<div class="token-log">' +
      '<div class="token-log-head"><span>近 7 天日志</span><span>总计</span></div>' +
      '<div class="token-log-rows">' + rows + '</div>' +
      '</div>';
  }

  function tokenNoteText(usage) {
    return (usage.date ? usage.date + " · " : "") + "总计 = 输入 + 输出 + 缓存";
  }

  function renderTokenCard(source, sourceTag) {
    const usage = normalizeTokenUsage(source || mock.tokenUsage);
    if (!usage) {
      return;
    }
    const markup = tokenModelsMarkup(usage) + tokenTotalMarkup(usage) + tokenHistoryMarkup(usage);
    $$('[data-mount="token-usage"]').forEach((mount) => {
      mount.innerHTML = markup;
    });
    $$("[data-token-note]").forEach((note) => {
      note.textContent = tokenNoteText(usage);
    });
    $$("[data-token-meta]").forEach((meta) => {
      const base = usage.date || "今日 · mock";
      meta.textContent = sourceTag ? base + " · " + sourceTag : base;
    });
  }

  // Token 卡优先级：GitHub tokenUsage → 本地 data/token-usage.json → mock。
  // GitHub 已渲染时（tokenUsageSource === "github"），本地结果不再覆盖。
  function loadTokenUsage() {
    if (typeof fetch !== "function") {
      return;
    }
    fetch("./data/token-usage.json", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          throw new Error("token usage fetch failed");
        }
        return response.json();
      })
      .then((data) => {
        if (state.tokenUsageSource === "github") {
          return;
        }
        const usage = normalizeTokenUsage(data);
        if (usage) {
          state.tokenUsageSource = "local";
          renderTokenCard(data, "本地");
        } else {
          state.tokenUsageSource = "mock";
          renderTokenCard(mock.tokenUsage, "示例");
        }
      })
      .catch(() => {
        if (state.tokenUsageSource === "github") {
          return;
        }
        state.tokenUsageSource = "mock";
        renderTokenCard(mock.tokenUsage, "示例");
      });
  }

  function renderProfile() {
    const profile = mock.profile;
    if (!profile) {
      return;
    }

    setText("#profile-name", profile.name);
    setText("#profile-role", profile.role);
    const githubConfig = readGithubConfig();
    setText("#profile-github", state.githubStatusText ||
      (githubConfig.token ? profile.github : "未连接 · " + (githubConfig.write ? "可写已开启" : "只读")));

    const metrics = $("#profile-metrics");
    if (metrics) {
      const study = studyModule();
      const todayMinutes = study ? Number(study.getMinutes(study.todayKey())) || 0 : 0;
      const weekMinutes = study ? Number(study.weekTotal()) || 0 : 0;
      metrics.innerHTML = metricMarkup([
        { value: mock.notes.length, label: "笔记" },
        { value: mock.tasks.length, label: "任务" },
        { value: formatHours(weekMinutes), label: "小时" },
        { value: mock.tasks.filter((task) => task.status === "merged").length, label: "审查" },
        { value: todayMinutes, label: "今日分钟" },
        { value: weekMinutes, label: "本周分钟" }
      ]);
    }

    const skills = $("#skill-list");
    if (skills) {
      skills.innerHTML = mock.skills.map((skill) => {
        return '<div class="skill-row">' +
          '<span class="skill-name">' + escapeHTML(skill.name) + '</span>' +
          '<span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:' + skill.level + '%"></span></span>' +
          '<span class="skill-pct">' + skill.level + '%</span>' +
          '</div>';
      }).join("");
    }
  }

  function renderNoteFilters() {
    const filters = $("#note-filters");
    if (!filters) {
      return;
    }
    filters.innerHTML = mock.noteCategories.map((category) => {
      const active = category === state.noteCategory;
      return '<button class="chip' + (active ? " is-active" : "") + '" type="button" ' +
        'data-note-category="' + escapeHTML(category) + '" aria-pressed="' + String(active) + '">' +
        escapeHTML(category) + '</button>';
    }).join("");
  }

  function renderNotes() {
    const list = $("#notes-list");
    const resultMeta = $("#notes-result-meta");
    if (!list) {
      return;
    }

    const query = state.noteQuery.trim().toLocaleLowerCase("zh-CN");
    const filtered = mock.notes.filter((note) => {
      const categoryMatches = state.noteCategory === "全部" || note.category === state.noteCategory;
      const haystack = [note.title, note.category, note.summary, note.content].join("\n").toLocaleLowerCase("zh-CN");
      return categoryMatches && (!query || haystack.includes(query));
    });

    if (resultMeta) {
      const filtering = Boolean(query) || state.noteCategory !== "全部";
      resultMeta.textContent = filtering
        ? filtered.length + " 条结果 / 共 " + mock.meta.noteCount + " 篇"
        : "最近更新 · 共 " + mock.meta.noteCount + " 篇";
    }

    if (!filtered.length) {
      list.innerHTML = '<div class="empty-state">没有匹配的笔记。<br>换个关键词或分类试试。</div>';
      return;
    }

    list.innerHTML = filtered.map((note) => {
      return '<button class="note-row" type="button" data-note-id="' + escapeHTML(note.id) + '">' +
        '<span class="note-copy">' +
        '<span class="note-title">' + escapeHTML(note.title) + '</span>' +
        '<span class="note-meta">' + escapeHTML(note.category + " · " + note.date) + '</span>' +
        '</span>' +
        '<svg class="icon" aria-hidden="true"><use href="#icon-arrow"></use></svg>' +
        '</button>';
    }).join("");
  }

  function renderEditorCategories() {
    const select = $("#editor-category");
    if (!select) {
      return;
    }
    select.innerHTML = mock.noteCategories
      .filter((category) => category !== "全部")
      .map((category) => '<option value="' + escapeHTML(category) + '">' + escapeHTML(category) + '</option>')
      .join("");
  }

  function updateEditorMeta() {
    const category = $("#editor-category");
    const meta = $("#editor-note-meta");
    if (meta) {
      const draftLabel = state.editorNew ? "新草稿" : "草稿";
      meta.textContent = (category && category.value ? category.value : "未分类") + " · " + draftLabel;
    }
  }

  // ----- 编辑器本地草稿 -----
  // 键：sv.editor.draft.<noteId>（新建笔记用 new-<Date.now()>，下次打开时续写最新一份）。
  // 输入 400ms 防抖落盘；切笔记 / 离开编辑页 / 页面隐藏时立即冲刷，避免丢最后几秒的输入。
  function readEditorDraft(draftId) {
    try {
      const raw = localStorage.getItem(DRAFT_KEY_PREFIX + draftId);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function validDraftCategory(value) {
    if (typeof value === "string" && value !== "全部" && mock.noteCategories.indexOf(value) !== -1) {
      return value;
    }
    return "";
  }

  function setEditorDraftStatus(clock) {
    const saveState = $("#editor-save-state");
    if (saveState) {
      saveState.classList.add("is-draft");
    }
    const suffix = clock ? " · " + clock : "";
    setText("#editor-save-state", "本地草稿" + suffix);
    setText("#editor-status", "本地草稿" + suffix + " · 未推送");
  }

  function clearEditorDraftTag() {
    const saveState = $("#editor-save-state");
    if (saveState) {
      saveState.classList.remove("is-draft");
    }
  }

  function saveEditorDraft() {
    const draftId = state.editorDraftId;
    const title = $("#editor-title");
    const body = $("#editor-body");
    const category = $("#editor-category");
    if (!draftId || !title || !body || !category) {
      return false;
    }
    const record = {
      title: title.value,
      body: body.value,
      category: category.value,
      updatedAt: new Date().toISOString()
    };
    try {
      localStorage.setItem(DRAFT_KEY_PREFIX + draftId, JSON.stringify(record));
      state.editorDirty = false;
      setEditorDraftStatus(formatClock(record.updatedAt));
      return true;
    } catch (_) {
      setText("#editor-save-state", "草稿保存失败 · 本机存储不可用");
      return false;
    }
  }

  function scheduleEditorDraftSave() {
    state.editorDirty = true;
    window.clearTimeout(editorDraftTimer);
    editorDraftTimer = window.setTimeout(() => {
      editorDraftTimer = 0;
      saveEditorDraft();
    }, EDITOR_DRAFT_DELAY);
  }

  function flushEditorDraft() {
    if (!state.editorDirty) {
      return true;
    }
    window.clearTimeout(editorDraftTimer);
    editorDraftTimer = 0;
    return saveEditorDraft();
  }

  function clearEditorDraftAfterPush() {
    window.clearTimeout(editorDraftTimer);
    editorDraftTimer = 0;
    state.editorDirty = false;
    try {
      localStorage.removeItem(DRAFT_KEY_PREFIX + state.editorDraftId);
    } catch (_) {}
    clearEditorDraftTag();
  }

  function loadEditorNote(noteId) {
    flushEditorDraft();

    const note = mock.notes.find((item) => item.id === noteId) || mock.notes[0];
    if (!note) {
      return;
    }

    state.selectedNoteId = note.id;
    state.editorLoaded = true;
    state.editorNew = false;
    state.editorDraftId = note.id;
    state.editorPath = pathForNote(note);

    const title = $("#editor-title");
    const body = $("#editor-body");
    const category = $("#editor-category");
    const draft = readEditorDraft(note.id);

    if (draft) {
      if (title) {
        title.value = typeof draft.title === "string" ? draft.title : note.title;
        title.placeholder = "笔记标题";
      }
      if (body) {
        body.value = typeof draft.body === "string" ? draft.body : note.content;
      }
      if (category) {
        category.value = validDraftCategory(draft.category) || note.category;
      }
      updateEditorMeta();
      setEditorDraftStatus(formatClock(draft.updatedAt));
      return;
    }

    if (title) {
      title.value = note.title;
      title.placeholder = "笔记标题";
    }
    if (body) {
      body.value = note.content;
    }
    if (category) {
      category.value = note.category;
    }

    updateEditorMeta();
    clearEditorDraftTag();
    setText("#editor-save-state", "离线已缓存");
    setText("#editor-status", "离线已缓存 · 待推送 2 处改动");
  }

  function openNewNote() {
    flushEditorDraft();

    const fallbackCategory = mock.noteCategories.find((item) => item !== "全部") || "";
    state.editorNew = true;
    state.editorLoaded = true;
    state.editorDraftId = "new-" + Date.now();
    state.editorPath = "";

    const title = $("#editor-title");
    const body = $("#editor-body");
    const category = $("#editor-category");

    if (title) {
      title.value = "";
      title.placeholder = "新笔记标题";
    }
    if (body) {
      body.value = "";
    }
    if (category) {
      category.value = fallbackCategory;
    }

    updateEditorMeta();
    clearEditorDraftTag();
    setText("#editor-save-state", "新草稿 · 未保存");
    setText("#editor-status", "新草稿 · 仅本机 · 未推送");
    requestPage("editor");
  }

  function openNote(noteId) {
    loadEditorNote(noteId);
    requestPage("editor");
  }

  function editorPushPath(title) {
    if (state.editorPath) {
      return state.editorPath;
    }
    if (state.editorNew) {
      return newNotePath(title);
    }
    const note = mock.notes.find((item) => item.id === state.selectedNoteId);
    const knownPath = pathForNote(note);
    if (knownPath) {
      state.editorPath = knownPath;
      return knownPath;
    }
    return newNotePath(title);
  }

  function pushEditorNote() {
    const titleField = $("#editor-title");
    const bodyField = $("#editor-body");
    const title = titleField ? titleField.value.trim() : "";
    if (!title) {
      setText("#editor-status", "推送失败 · 先填写笔记标题");
      titleField && titleField.focus();
      return Promise.resolve(false);
    }

    const config = readGithubConfig();
    if (!config.token) {
      const message = "token 为空 · 无法写入笔记仓";
      setText("#editor-status", "推送失败 · " + message);
      showToast("推送失败：" + message);
      markGithubWrite("笔记 " + title, new Error(message));
      return Promise.resolve(false);
    }

    const github = githubModule();
    if (!github || typeof github.writeFileIn !== "function") {
      const message = "GitHub 模块未加载";
      setText("#editor-status", "推送失败 · " + message);
      showToast("推送失败：" + message);
      markGithubWrite("笔记 " + title, new Error(message));
      return Promise.resolve(false);
    }

    const path = editorPushPath(title);
    const content = bodyField ? bodyField.value : "";
    const message = "note: update " + path;
    setText("#editor-save-state", "推送中…");
    setText("#editor-status", "推送中… · " + path);

    return github.writeFileIn(config.noteRepo, path, content, message).then(() => {
      const clock = currentClock();
      clearEditorDraftAfterPush();
      state.editorNew = false;
      state.editorPath = path;
      state.notePaths["title:" + title] = path;
      setText("#editor-save-state", "GitHub · " + clock);
      setText("#editor-status", "已推送 GitHub · " + clock + " · " + path);
      markGithubWrite("笔记 " + path, null);
      showToast("已推送 GitHub");
      return true;
    }).catch((error) => {
      const authError = error && (error.status === 403 ||
        /(?:^|\D)403(?:\D|$)/.test(String(error.message || "")));
      const detail = authError
        ? "token 需要笔记仓 Contents 读写权限"
        : githubErrorText(error);
      setText("#editor-save-state", "推送失败");
      setText("#editor-status", authError ? detail : "推送失败 · " + detail);
      markGithubWrite("笔记 " + path, error);
      showToast(authError ? detail : "推送失败：" + detail);
      return false;
    });
  }

  function applyMarkdown(action) {
    const body = $("#editor-body");
    if (!body) {
      return;
    }

    const start = body.selectionStart;
    const end = body.selectionEnd;
    const selected = body.value.slice(start, end);
    let prefix = "";
    let suffix = "";
    let placeholder = "";

    if (action === "heading") {
      prefix = "# ";
    } else if (action === "bold") {
      prefix = "**";
      suffix = "**";
      placeholder = "加粗文字";
    } else if (action === "italic") {
      prefix = "*";
      suffix = "*";
      placeholder = "斜体文字";
    } else if (action === "list") {
      prefix = "- ";
    } else if (action === "code") {
      prefix = "`";
      suffix = "`";
      placeholder = "code";
    } else if (action === "quote") {
      prefix = "> ";
    } else if (action === "link") {
      prefix = "[";
      suffix = "](url)";
      placeholder = "链接文字";
    } else {
      return;
    }

    const insertedText = selected || placeholder;
    const insertion = prefix + insertedText + suffix;
    body.value = body.value.slice(0, start) + insertion + body.value.slice(end);

    const selectionStart = selected ? start + insertion.length : start + prefix.length;
    const selectionEnd = selected ? selectionStart : selectionStart + placeholder.length;
    body.focus();
    body.setSelectionRange(selectionStart, selectionEnd);
    body.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function renderTaskFilters() {
    const filters = $("#task-filters");
    if (!filters) {
      return;
    }
    filters.innerHTML = TASK_FILTERS.map((filter) => {
      const active = filter.value === state.taskFilter;
      return '<button class="chip' + (active ? " is-active" : "") + '" type="button" ' +
        'data-task-status="' + escapeHTML(filter.value) + '" aria-pressed="' + String(active) + '">' +
        escapeHTML(filter.label) + '</button>';
    }).join("");
  }

  function renderTasks() {
    const list = $("#task-list");
    const resultMeta = $("#task-result-meta");
    if (!list) {
      return;
    }

    const filtered = state.taskFilter === "全部"
      ? mock.tasks
      : mock.tasks.filter((task) => task.status === state.taskFilter);

    if (resultMeta) {
      resultMeta.textContent = filtered.length + " / " + mock.tasks.length + " 条任务";
    }

    if (!filtered.length) {
      list.innerHTML = '<div class="empty-state">这个状态下没有任务。</div>';
      return;
    }

    list.innerHTML = filtered.map((task) => {
      const actions = task.status === "pending"
        ? '<div class="task-actions">' +
          '<button class="btn btn-primary btn-small" type="button" data-task-action="merge" data-task-id="' + escapeHTML(task.id) + '">合并</button>' +
          '<button class="btn btn-small" type="button" data-task-action="patch" data-task-id="' + escapeHTML(task.id) + '">看补丁</button>' +
          '</div>'
        : "";

      return '<article class="task-card">' +
        '<div class="task-top">' +
        '<span class="task-id">' + escapeHTML(task.id) + '</span>' +
        '<span class="status ' + statusClass(task.status) + '">' + escapeHTML(statusLabel(task)) + '</span>' +
        '</div>' +
        '<h3 class="task-name">' + escapeHTML(task.agent + ": " + task.title) + '</h3>' +
        '<p class="task-meta">' + escapeHTML(task.repo + " · " + task.time + (task.detail ? " · " + task.detail : "")) + '</p>' +
        actions +
        '</article>';
    }).join("");
  }

  // ----- v4 番茄钟 + 学习时长 -----
  // 计时基于绝对结束时间戳（Date.now() + 剩余毫秒），不依赖 setInterval 精度；
  // 切页只是 hidden，计时状态不重置。
  const POMODORO_DEFAULT_FOCUS_MINUTES = 45;
  const POMODORO_FOCUS_OPTIONS = [25, 45];
  const POMODORO_ALARM_NOTES = [880, 660, 990, 740];
  const POMODORO_ALARM_NOTE_MS = 120;
  const POMODORO_ALARM_GAP_MS = 80;
  const POMODORO_ALARM_CYCLE_MS = 1200;
  const POMODORO_ALARM_TEST_MS = 3000;
  const POMODORO_STATE_KEY = "sv.pomodoro";
  const POMODORO_PENDING_KEY = "sv.pomodoro.pendingCompleted";
  // 完成提醒只在刚结束的 60 秒内重放一次（防刷新丢提醒）；过期或已有新一轮专注时一律丢掉。
  const POMODORO_PENDING_MAX_AGE_MS = 60 * 1000;
  const pomodoro = {
    focusMinutes: POMODORO_DEFAULT_FOCUS_MINUTES,
    running: false,
    completed: false,
    endAt: 0,
    remainingMs: POMODORO_DEFAULT_FOCUS_MINUTES * 60000,
    timerId: 0
  };
  let pomodoroAudioContext = null;
  let pomodoroAlarmBuffer = null;
  let pomodoroAlarmSource = null;
  let pomodoroAlarmGain = null;
  let pomodoroAlarmStopTimer = 0;
  let pomodoroAlarmAutoStopMs = 0;
  let pomodoroAlarmRequestId = 0;
  let pomodoroTitleTimer = 0;
  let pomodoroTitleBase = "";
  let pomodoroNotification = null;

  function studyModule() {
    return window.STUDYVAULT_STUDY || null;
  }

  function savePomodoroState() {
    try {
      localStorage.setItem(POMODORO_STATE_KEY, JSON.stringify({
        focusMinutes: pomodoro.focusMinutes,
        endAt: pomodoro.endAt,
        remainingMs: pomodoro.remainingMs,
        running: pomodoro.running
      }));
    } catch (_) {}
  }

  function clearPomodoroState() {
    try {
      localStorage.removeItem(POMODORO_STATE_KEY);
    } catch (_) {}
  }

  function readPomodoroState() {
    try {
      const raw = localStorage.getItem(POMODORO_STATE_KEY);
      if (!raw) {
        return null;
      }
      const saved = JSON.parse(raw);
      return saved && typeof saved === "object" ? saved : null;
    } catch (_) {
      return null;
    }
  }

  function savePomodoroPendingCompleted(minutes, at) {
    try {
      localStorage.setItem(POMODORO_PENDING_KEY, JSON.stringify({
        minutes: Number(minutes),
        at: Number(at)
      }));
    } catch (_) {}
  }

  function readPomodoroPendingCompleted() {
    try {
      const raw = localStorage.getItem(POMODORO_PENDING_KEY);
      if (!raw) {
        return null;
      }
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") {
        return null;
      }
      const minutes = Number(saved.minutes);
      const at = Number(saved.at);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        return null;
      }
      return {
        minutes: minutes,
        at: Number.isFinite(at) ? at : Date.now()
      };
    } catch (_) {
      return null;
    }
  }

  function clearPomodoroPendingCompleted() {
    try {
      localStorage.removeItem(POMODORO_PENDING_KEY);
    } catch (_) {}
  }

  function runPomodoroClock() {
    stopPomodoroTimer();
    pomodoro.timerId = window.setInterval(tickPomodoro, 250);
  }

  function restorePomodoroState() {
    const saved = readPomodoroState();
    if (!saved) {
      return "none";
    }
    const focusMinutes = Number(saved.focusMinutes);
    if (POMODORO_FOCUS_OPTIONS.indexOf(focusMinutes) === -1) {
      clearPomodoroState();
      return "none";
    }
    const duration = focusMinutes * 60000;
    const storedRemaining = Number(saved.remainingMs);
    const remainingMs = Number.isFinite(storedRemaining)
      ? Math.min(duration, Math.max(0, storedRemaining))
      : duration;
    const endAt = Number(saved.endAt);
    pomodoro.focusMinutes = focusMinutes;

    if (saved.running === true) {
      if (!Number.isFinite(endAt) || endAt <= 0) {
        clearPomodoroState();
        return "none";
      }
      const now = Date.now();
      pomodoro.endAt = endAt;
      if (endAt > now) {
        pomodoro.running = true;
        pomodoro.completed = false;
        pomodoro.remainingMs = endAt - now;
        runPomodoroClock();
        savePomodoroState();
        return "running";
      }
      pomodoro.running = true;
      pomodoro.completed = false;
      pomodoro.remainingMs = 0;
      completePomodoro();
      return "completed";
    }

    pomodoro.running = false;
    pomodoro.completed = false;
    pomodoro.endAt = 0;
    pomodoro.remainingMs = remainingMs;
    return "idle";
  }

  function pomodoroDuration() {
    return pomodoro.focusMinutes * 60000;
  }

  function stopPomodoroTimer() {
    if (pomodoro.timerId) {
      window.clearInterval(pomodoro.timerId);
      pomodoro.timerId = 0;
    }
  }

  function formatPomodoroTime(remainingMs) {
    const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    return pad(Math.floor(totalSeconds / 60)) + ":" + pad(totalSeconds % 60);
  }

  function pomodoroStateText() {
    const status = pomodoro.running ? "进行中"
      : pomodoro.completed || pomodoro.remainingMs >= pomodoroDuration() ? "待开始" : "已暂停";
    return "专注 " + pomodoro.focusMinutes + " 分 · " + status;
  }

  function ensurePomodoroAudio() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) {
      return null;
    }
    if (!pomodoroAudioContext) {
      try {
        pomodoroAudioContext = new AudioCtor();
      } catch (_) {
        return null;
      }
    }
    if (pomodoroAudioContext.state === "suspended") {
      pomodoroAudioContext.resume().catch(() => {});
    }
    return pomodoroAudioContext;
  }

  // 以 AudioBuffer 合成一个 1.2 秒循环：方波/锯齿波交替演奏 880/660/990/740Hz。
  function pomodoroAlarmSound(context) {
    if (pomodoroAlarmBuffer) {
      return pomodoroAlarmBuffer;
    }
    const sampleRate = context.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * (POMODORO_ALARM_CYCLE_MS / 1000)));
    const buffer = context.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    const stepMs = POMODORO_ALARM_NOTE_MS + POMODORO_ALARM_GAP_MS;
    const noteSamples = Math.floor(sampleRate * (POMODORO_ALARM_NOTE_MS / 1000));
    const attackSamples = Math.max(1, Math.floor(sampleRate * 0.006));
    const releaseSamples = Math.max(1, Math.floor(sampleRate * 0.012));

    POMODORO_ALARM_NOTES.forEach((frequency, index) => {
      const start = Math.floor(sampleRate * (index * stepMs / 1000));
      const waveform = index % 2 === 0 ? "square" : "sawtooth";
      let phase = 0;
      for (let i = 0; i < noteSamples && start + i < length; i += 1) {
        phase += frequency / sampleRate;
        if (phase >= 1) {
          phase -= Math.floor(phase);
        }
        const wave = waveform === "square" ? (phase < 0.5 ? 1 : -1) : (phase * 2 - 1);
        const envelope = Math.min(1, i / attackSamples, (noteSamples - i) / releaseSamples);
        data[start + i] = wave * Math.max(0, envelope) * 0.22;
      }
    });
    pomodoroAlarmBuffer = buffer;
    return buffer;
  }

  function setPomodoroSoundPrompt(visible) {
    const button = $("#pomodoro-sound-enable");
    if (button) {
      button.hidden = !visible;
    }
  }

  function pomodoroNotificationPermission() {
    if (!("Notification" in window)) {
      return "unsupported";
    }
    return Notification.permission || "default";
  }

  function renderPomodoroNotificationState() {
    const permission = pomodoroNotificationPermission();
    const status = $("#pomodoro-notify-status");
    const button = $("#pomodoro-notify");
    const hint = $("#pomodoro-modal-hint");

    if (status) {
      if (permission === "granted") {
        status.textContent = "系统通知已开启";
      } else if (permission === "denied") {
        status.textContent = "系统通知被拦截";
      } else if (permission === "unsupported") {
        status.textContent = "浏览器不支持通知";
      } else {
        status.textContent = "系统通知未开启";
      }
    }

    if (button) {
      button.hidden = permission !== "default" && permission !== "denied";
    }

    if (hint) {
      hint.hidden = permission === "granted";
    }
  }

  function resumePomodoroAudio(context) {
    if (!context || context.state === "closed") {
      return Promise.reject(new Error("AudioContext unavailable"));
    }
    if (context.state !== "suspended") {
      return Promise.resolve(context);
    }
    try {
      return Promise.resolve(context.resume()).then(() => {
        if (context.state !== "running") {
          throw new Error("AudioContext resume failed");
        }
        return context;
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function playPomodoroAlarm(autoStopMs) {
    if (pomodoroAlarmSource) {
      setPomodoroSoundPrompt(false);
      return;
    }
    const context = pomodoroAudioContext;
    if (!context) {
      setPomodoroSoundPrompt(true);
      return;
    }
    try {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = pomodoroAlarmSound(context);
      source.loop = true;
      gain.gain.value = 0.35;
      source.connect(gain);
      gain.connect(context.destination);
      source.start();
      pomodoroAlarmSource = source;
      pomodoroAlarmGain = gain;
      if (pomodoroAlarmStopTimer) {
        window.clearTimeout(pomodoroAlarmStopTimer);
        pomodoroAlarmStopTimer = 0;
      }
      if (autoStopMs > 0) {
        pomodoroAlarmStopTimer = window.setTimeout(() => {
          pomodoroAlarmStopTimer = 0;
          stopPomodoroAlarm();
        }, autoStopMs);
      }
      setPomodoroSoundPrompt(false);
    } catch (_) {
      stopPomodoroAlarm();
      setPomodoroSoundPrompt(true);
    }
  }

  function startPomodoroAlarm(autoStopMs) {
    const requestedStopMs = Number(autoStopMs);
    pomodoroAlarmAutoStopMs = Number.isFinite(requestedStopMs) && requestedStopMs > 0
      ? requestedStopMs
      : 0;
    const context = ensurePomodoroAudio();
    if (!context) {
      setPomodoroSoundPrompt(true);
      return;
    }
    if (pomodoroAlarmSource) {
      setPomodoroSoundPrompt(false);
      return;
    }
    const requestId = ++pomodoroAlarmRequestId;
    resumePomodoroAudio(context)
      .then(() => {
        if (requestId === pomodoroAlarmRequestId) {
          playPomodoroAlarm(pomodoroAlarmAutoStopMs);
        }
      })
      .catch(() => {
        if (requestId === pomodoroAlarmRequestId) {
          setPomodoroSoundPrompt(true);
        }
      });
  }

  function stopPomodoroAlarm() {
    pomodoroAlarmRequestId += 1;
    pomodoroAlarmAutoStopMs = 0;
    if (pomodoroAlarmStopTimer) {
      window.clearTimeout(pomodoroAlarmStopTimer);
      pomodoroAlarmStopTimer = 0;
    }
    if (pomodoroAlarmSource) {
      try {
        pomodoroAlarmSource.stop();
      } catch (_) {}
      try {
        pomodoroAlarmSource.disconnect();
      } catch (_) {}
      pomodoroAlarmSource = null;
    }
    if (pomodoroAlarmGain) {
      try {
        pomodoroAlarmGain.disconnect();
      } catch (_) {}
      pomodoroAlarmGain = null;
    }
    setPomodoroSoundPrompt(false);
  }

  function startPomodoroTitleFlash() {
    if (pomodoroTitleTimer) {
      return;
    }
    pomodoroTitleBase = pageTitle(state.page) + " · StudyVault";
    let alertVisible = true;
    document.title = "⏰ 专注完成";
    pomodoroTitleTimer = window.setInterval(() => {
      alertVisible = !alertVisible;
      document.title = alertVisible ? "⏰ 专注完成" : pomodoroTitleBase;
    }, 800);
  }

  function stopPomodoroTitleFlash() {
    if (pomodoroTitleTimer) {
      window.clearInterval(pomodoroTitleTimer);
      pomodoroTitleTimer = 0;
    }
    pomodoroTitleBase = "";
    document.title = pageTitle(state.page) + " · StudyVault";
  }

  function requestPomodoroNotificationPermission() {
    if (!("Notification" in window)) {
      renderPomodoroNotificationState();
      return Promise.resolve("unsupported");
    }
    if (Notification.permission !== "default") {
      renderPomodoroNotificationState();
      return Promise.resolve(Notification.permission);
    }
    let result;
    try {
      result = Notification.requestPermission();
    } catch (_) {
      renderPomodoroNotificationState();
      return Promise.resolve(Notification.permission || "default");
    }
    return Promise.resolve(result)
      .catch(() => Notification.permission || "default")
      .then((permission) => {
        renderPomodoroNotificationState();
        return permission;
      });
  }

  function sendPomodoroNotification(minutes) {
    const notifyMinutes = Number(minutes) || pomodoro.focusMinutes;
    if (!("Notification" in window) || Notification.permission !== "granted" || pomodoroNotification) {
      return;
    }
    try {
      pomodoroNotification = new Notification("专注完成 +" + notifyMinutes + " 分钟", {
        body: "点「重置」停止闹铃",
        tag: "studyvault-pomodoro",
        requireInteraction: true,
        silent: true
      });
      pomodoroNotification.onclick = () => {
        window.focus();
      };
      pomodoroNotification.onclose = () => {
        pomodoroNotification = null;
      };
    } catch (_) {
      pomodoroNotification = null;
    }
  }

  function clearPomodoroNotification() {
    if (!pomodoroNotification) {
      return;
    }
    try {
      pomodoroNotification.close();
    } catch (_) {}
    pomodoroNotification = null;
  }

  function showPomodoroModal(minutes) {
    const modal = $("#pomodoro-modal");
    if (!modal) {
      return;
    }
    const modalMinutes = Number(minutes) || pomodoro.focusMinutes;
    setText("#pomodoro-modal-title", "专注完成 +" + modalMinutes + " 分钟");
    renderPomodoroNotificationState();
    setPomodoroSoundPrompt(false);
    modal.hidden = false;
    const resetButton = $("#pomodoro-modal-reset");
    if (resetButton) {
      resetButton.focus();
    }
  }

  function restorePomodoroPendingCompletion() {
    const pending = readPomodoroPendingCompleted();
    if (!pending) {
      return false;
    }
    // 正在计时的新一轮专注优先：旧的完成提醒直接丢弃，不能盖掉还有剩余时间的计时。
    // 超过 10 分钟的旧提醒同理，避免每次刷新都弹一次「专注完成」。
    if (pomodoro.running || Date.now() - pending.at > POMODORO_PENDING_MAX_AGE_MS) {
      clearPomodoroPendingCompleted();
      return false;
    }
    // 完成提醒重新弹出时只重放提醒，绝不再写 study 分钟。
    if (POMODORO_FOCUS_OPTIONS.indexOf(pending.minutes) !== -1) {
      pomodoro.focusMinutes = pending.minutes;
    }
    pomodoro.completed = true;
    pomodoro.remainingMs = 0;
    renderPomodoro();
    try {
      window.focus();
    } catch (_) {}
    showToast("专注完成 +" + pending.minutes + " 分钟");
    showPomodoroModal(pending.minutes);
    startPomodoroAlarm();
    startPomodoroTitleFlash();
    sendPomodoroNotification(pending.minutes);
    // 只重放一次：重放后清掉，后续刷新不再重复提醒。
    clearPomodoroPendingCompleted();
    return true;
  }

  function testPomodoroAlert() {
    showPomodoroModal();
    startPomodoroAlarm(POMODORO_ALARM_TEST_MS);
  }

  function hidePomodoroModal() {
    const modal = $("#pomodoro-modal");
    if (modal) {
      modal.hidden = true;
    }
    // 用户已经看到过提醒，关掉后不再通过刷新重放。
    clearPomodoroPendingCompleted();
  }

  function renderPomodoroTime() {
    setText("#pomodoro-time", formatPomodoroTime(pomodoro.remainingMs));
  }

  function renderPomodoro() {
    renderPomodoroTime();
    setText("#pomodoro-state", pomodoroStateText());
    const toggle = $("#pomodoro-toggle");
    if (toggle) {
      toggle.textContent = pomodoro.running ? "暂停" : "开始";
    }
    const endButton = $("#pomodoro-end");
    if (endButton) {
      endButton.hidden = !pomodoro.running;
    }
    $$("[data-pomodoro-minutes]").forEach((button) => {
      const active = Number(button.dataset.pomodoroMinutes) === pomodoro.focusMinutes;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderPomodoroNotificationState();
  }

  function tickPomodoro() {
    if (!pomodoro.running) {
      return;
    }
    const remaining = pomodoro.endAt - Date.now();
    if (remaining <= 0) {
      completePomodoro();
      return;
    }
    pomodoro.remainingMs = remaining;
    savePomodoroState();
    renderPomodoroTime();
  }

  function startPomodoro() {
    if (pomodoro.running) {
      return;
    }
    // 新一轮专注开始，上一轮的完成提醒作废。
    clearPomodoroPendingCompleted();
    stopPomodoroAlarm();
    ensurePomodoroAudio();
    requestPomodoroNotificationPermission();
    if (pomodoro.remainingMs <= 0) {
      pomodoro.remainingMs = pomodoroDuration();
    }
    pomodoro.completed = false;
    pomodoro.endAt = Date.now() + pomodoro.remainingMs;
    pomodoro.running = true;
    runPomodoroClock();
    renderPomodoro();
    savePomodoroState();
  }

  function pausePomodoro() {
    if (!pomodoro.running) {
      return;
    }
    pomodoro.remainingMs = Math.max(0, pomodoro.endAt - Date.now());
    pomodoro.running = false;
    stopPomodoroTimer();
    renderPomodoro();
    savePomodoroState();
  }

  function resetPomodoro() {
    pomodoro.running = false;
    stopPomodoroTimer();
    stopPomodoroAlarm();
    stopPomodoroTitleFlash();
    clearPomodoroNotification();
    hidePomodoroModal();
    pomodoro.completed = false;
    pomodoro.remainingMs = pomodoroDuration();
    renderPomodoro();
    clearPomodoroState();
    clearPomodoroPendingCompleted();
  }

  function setPomodoroFocusMinutes(minutes) {
    const next = Number(minutes);
    if (POMODORO_FOCUS_OPTIONS.indexOf(next) === -1) {
      return;
    }
    if (next === pomodoro.focusMinutes) {
      showToast("已选 " + next + " 分钟");
      return;
    }
    pomodoro.running = false;
    stopPomodoroTimer();
    pomodoro.focusMinutes = next;
    pomodoro.completed = false;
    pomodoro.remainingMs = pomodoroDuration();
    renderPomodoro();
    savePomodoroState();
  }

  function endPomodoroEarly() {
    if (!pomodoro.running) {
      return;
    }
    const now = Date.now();
    const remainingMs = Math.max(0, pomodoro.endAt - now);
    const elapsedMinutes = Math.floor(Math.max(0, pomodoroDuration() - remainingMs) / 60000);
    pomodoro.remainingMs = remainingMs;
    pomodoro.running = false;
    stopPomodoroTimer();
    if (elapsedMinutes >= 1) {
      const study = studyModule();
      if (study && typeof study.recordPomodoro === "function") {
        study.recordPomodoro(elapsedMinutes, now);
      }
      showToast("已记录 " + elapsedMinutes + " 分钟");
    }
    resetPomodoro();
  }

  function completePomodoro() {
    pomodoro.running = false;
    stopPomodoroTimer();
    const focusMinutes = pomodoro.focusMinutes;
    const completedAt = pomodoro.endAt || Date.now();
    const study = studyModule();
    if (study && typeof study.recordPomodoro === "function") {
      study.recordPomodoro(focusMinutes, completedAt);
    }
    savePomodoroPendingCompleted(focusMinutes, completedAt);
    pomodoro.completed = true;
    pomodoro.remainingMs = 0;
    renderPomodoro();
    clearPomodoroState();
    try {
      window.focus();
    } catch (_) {}
    showToast("专注完成 +" + focusMinutes + " 分钟");
    showPomodoroModal();
    startPomodoroAlarm();
    startPomodoroTitleFlash();
    sendPomodoroNotification(focusMinutes);
  }

  function renderStudyStats() {
    const study = studyModule();
    const todayMinutes = study ? Number(study.getMinutes(study.todayKey())) || 0 : 0;
    const weekMinutes = study ? Number(study.weekTotal()) || 0 : 0;
    setText("#pomodoro-today", String(todayMinutes));
    setText("#pomodoro-week", formatHours(weekMinutes));

    const goal = study && typeof study.getGoal === "function"
      ? Number(study.getGoal()) || 180
      : 180;
    const streak = study && typeof study.streakDays === "function" ? study.streakDays() : 0;
    const percent = goal > 0 ? Math.min(100, Math.round((todayMinutes / goal) * 100)) : 0;
    const reached = todayMinutes >= goal;

    $$("[data-study-goal-progress]").forEach((element) => {
      element.textContent = todayMinutes + "/" + goal;
    });
    $$("[data-study-streak]").forEach((element) => {
      element.textContent = "连续 " + streak + " 天";
    });
    $$("[data-study-goal-input]").forEach((input) => {
      if (document.activeElement !== input) {
        input.value = String(goal);
      }
    });
    $$("[data-study-goal-bar]").forEach((bar) => {
      bar.style.width = percent + "%";
      const track = bar.parentElement;
      if (track) {
        track.setAttribute("aria-valuemax", String(goal));
        track.setAttribute("aria-valuenow", String(Math.min(todayMinutes, goal)));
        track.setAttribute("aria-valuetext", todayMinutes + "/" + goal + " 分钟");
      }
    });

    // 首次渲染只记录基线，避免每次打开页面都弹一次；之后跨过目标才提示。
    if (goalReachedLast === null) {
      goalReachedLast = reached;
    } else if (reached && !goalReachedLast) {
      if (study && typeof study.consumeGoalNotice === "function" && study.consumeGoalNotice()) {
        // 让番茄钟自己的完成 toast 先出现，再显示目标达成。
        window.setTimeout(() => showToast("今日目标达成"), 0);
      }
      goalReachedLast = reached;
    } else {
      goalReachedLast = reached;
    }

    $$(".side-foot p").forEach((line) => {
      const text = line.textContent.trim();
      if (text.indexOf("今日专注") === 0) {
        line.textContent = "今日专注 " + todayMinutes + " 分钟";
      } else if (text.indexOf("本周") === 0) {
        line.textContent = "本周 " + formatHours(weekMinutes) + " 小时";
      }
    });
  }

  function renderStudySessions() {
    const list = $("#study-session-list");
    if (!list) {
      return;
    }
    const study = studyModule();
    const sessions = study && typeof study.getSessions === "function"
      ? study.getSessions(20)
      : [];
    setText("#study-session-count", sessions.length ? "最近 " + sessions.length + " 条" : "最近 20 条");

    if (!sessions.length) {
      list.innerHTML = '<li class="study-session-empty">暂无真实时间段记录</li>';
      return;
    }

    const today = getLocalDateKey(new Date());
    list.innerHTML = sessions.map((session) => {
      const isToday = getLocalDateKey(new Date(session.endAt)) === today;
      return '<li class="study-session-item' + (isToday ? " is-today" : "") + '">' +
        '<span class="study-session-date">' + escapeHTML(formatSessionDate(session.endAt)) +
        (isToday ? '<small>今天</small>' : "") + '</span>' +
        '<span class="study-session-time">' + escapeHTML(formatClock(session.startAt)) + "–" +
        escapeHTML(formatClock(session.endAt)) + '</span>' +
        '<span class="study-session-minutes">' + escapeHTML(session.minutes) + ' 分钟</span>' +
        '</li>';
    }).join("");
  }

  function monthViewFromToday() {
    // 每次渲染现场取当前年月，不缓存；用户切月后才固定视图。
    const parts = getLocalDateKey().split("-");
    return { year: Number(parts[0]), month: Number(parts[1]) };
  }

  function renderStudyMonth() {
    const study = studyModule();
    const grid = $("#study-calendar");
    if (!study || !grid) {
      return;
    }
    const view = state.studyMonth || monthViewFromToday();
    const data = study.monthData(view.year, view.month);
    const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
    let html = weekdays.map((name) => '<span class="calendar-weekday">' + name + '</span>').join("");
    html += data.days.map((cell) => {
      if (!cell) {
        return '<div class="calendar-cell is-empty" aria-hidden="true"></div>';
      }
      const className = "calendar-cell" + (cell.isToday ? " is-today" : "");
      const minutesClass = "calendar-min" + (cell.minutes > 0 ? "" : " is-zero");
      return '<div class="' + className + '">' +
        '<span class="calendar-day">' + cell.day + '</span>' +
        '<span class="' + minutesClass + '">' + cell.minutes + '</span>' +
        '</div>';
    }).join("");
    grid.innerHTML = html;

    // 月历标题动态跟随当前视图年月，切上/下月同步，不再写死「本月」
    setText("#study-month-label", data.year + "年" + pad(data.month) + "月");
    setText("#study-month-total", data.year + "年" + pad(data.month) + "月 合计 " + data.total + " 分钟");
  }

  function renderStudyWeekBars() {
    const study = studyModule();
    const mounts = $$('[data-mount="study-week-bars"]');
    if (!mounts.length || !study || typeof study.weekSeries !== "function") {
      return;
    }
    const days = typeof study.recentSeries === "function"
      ? study.recentSeries(14)
      : study.weekSeries();
    const max = days.reduce((peak, day) => Math.max(peak, day.minutes), 0);
    const markup = '<div class="week-bars">' + days.map((day) => {
      const percent = day.minutes > 0 && max > 0
        ? Math.max(4, Math.round((day.minutes / max) * 100))
        : 0;
      const minutesClass = "week-bar-min" + (day.minutes > 0 ? "" : " is-zero");
      return '<div class="week-bar-col' + (day.isToday ? " is-today" : "") + '">' +
        '<span class="' + minutesClass + '">' + day.minutes + '</span>' +
        '<span class="week-bar-track" aria-hidden="true"><span class="week-bar-fill" style="height:' + percent + '%"></span></span>' +
        '<span class="week-bar-label">' + escapeHTML(day.label) + '</span>' +
        '</div>';
    }).join("") + '</div>';
    mounts.forEach((mount) => {
      mount.innerHTML = markup;
    });
  }

  function shiftStudyMonth(delta) {
    const base = state.studyMonth || monthViewFromToday();
    let year = base.year;
    let month = base.month + delta;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    if (month > 12) {
      month = 1;
      year += 1;
    }
    state.studyMonth = { year: year, month: month };
    renderStudyMonth();
  }

  function renderStudyAll() {
    renderStudyStats();
    renderStudySessions();
    renderWeeklyMetrics();
    renderProfile();
    if (state.realDataLoaded) {
      markProfileStatsLocal();
    }
    renderStudyMonth();
    renderStudyWeekBars();
  }

  function initLogs() {
    state.logDateKey = getLocalDateKey();
    setText("#log-date", formatDateLabel());

    let saved = null;
    try {
      const raw = localStorage.getItem(LOG_KEY_PREFIX + state.logDateKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          saved = parsed;
        }
      }
    } catch (_) {}

    const data = saved || mock.logs;
    const fields = {
      today: $("#log-today"),
      tomorrow: $("#log-tomorrow"),
      unsure: $("#log-unsure")
    };

    Object.keys(fields).forEach((key) => {
      if (fields[key]) {
        fields[key].value = typeof data[key] === "string" ? data[key] : "";
      }
    });

    if (saved && saved.updatedAt) {
      state.logSavedAt = saved.updatedAt;
      setLogSaveState(saved.updatedAt);
      setLogSyncState("本机记录 · 未重新同步", false);
    } else {
      setText("#log-save-state", "示例草稿 · 尚未保存");
      hydrateLogFromGithub(state.logDateKey, logFieldValues());
    }
  }

  function setLogSaveState(isoString) {
    const clock = formatClock(isoString);
    setText("#log-save-state", "已保存到本机" + (clock ? " · " + clock : ""));
  }

  function setLogSyncState(text, isError) {
    state.logSyncText = String(text || "");
    const status = $("#log-sync-state");
    if (!status) {
      return;
    }
    status.textContent = state.logSyncText;
    status.classList.toggle("is-error", Boolean(isError));
  }

  function logPathForDate(dateKey) {
    return GITHUB_LOG_PREFIX + dateKey + ".md";
  }

  function logFieldValues() {
    return {
      today: ($("#log-today") && $("#log-today").value) || "",
      tomorrow: ($("#log-tomorrow") && $("#log-tomorrow").value) || "",
      unsure: ($("#log-unsure") && $("#log-unsure").value) || ""
    };
  }

  function fillLogFields(values) {
    const fields = {
      today: $("#log-today"),
      tomorrow: $("#log-tomorrow"),
      unsure: $("#log-unsure")
    };
    Object.keys(fields).forEach((key) => {
      if (fields[key]) {
        fields[key].value = typeof values[key] === "string" ? values[key] : "";
      }
    });
  }

  function buildLogMarkdown(values, dateKey) {
    const section = (value) => String(value || "").trim() || "-";
    return "# " + dateKey + " 学习日志\n\n" +
      "## 今天干了啥\n\n" + section(values.today) + "\n\n" +
      "## 明天能干啥\n\n" + section(values.tomorrow) + "\n\n" +
      "## 我没把握的\n\n" + section(values.unsure) + "\n";
  }

  function parseLogMarkdown(text) {
    const result = { today: [], tomorrow: [], unsure: [] };
    let current = "";
    String(text || "").replace(/\r\n?/g, "\n").split("\n").forEach((line) => {
      const heading = line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const title = heading[1];
        if (/今天干了(?:什么|啥)/.test(title)) {
          current = "today";
        } else if (/明天能干(?:什么|啥)/.test(title)) {
          current = "tomorrow";
        } else if (/我没把握/.test(title)) {
          current = "unsure";
        } else {
          current = "";
        }
        return;
      }
      if (current) {
        result[current].push(line);
      }
    });
    return {
      today: result.today.join("\n").trim(),
      tomorrow: result.tomorrow.join("\n").trim(),
      unsure: result.unsure.join("\n").trim()
    };
  }

  function hydrateLogFromGithub(dateKey, baseline) {
    const config = readGithubConfig();
    const github = githubModule();
    if (!config.token) {
      setLogSyncState("GitHub 未连接 · 仅本机", false);
      return Promise.resolve(false);
    }
    if (!github || typeof github.readFileIn !== "function") {
      setLogSyncState("读取失败 · GitHub 模块未加载", true);
      return Promise.resolve(false);
    }

    const initial = baseline || logFieldValues();
    setLogSyncState("读取 GitHub…", false);
    return github.readFileIn(config.repo, logPathForDate(dateKey)).then((raw) => {
      if (state.logDateKey !== dateKey || dateKey !== getLocalDateKey()) {
        return false;
      }
      const current = logFieldValues();
      if (JSON.stringify(current) !== JSON.stringify(initial)) {
        setLogSyncState("本机已改动 · 未同步", false);
        return false;
      }
      const text = raw && typeof raw === "object" && "value" in raw ? raw.value : raw;
      const parsed = parseLogMarkdown(text);
      if (!parsed.today && !parsed.tomorrow && !parsed.unsure) {
        setLogSyncState("GitHub 无当日日志 · 仅本机", false);
        return false;
      }
      fillLogFields(parsed);
      setText("#log-save-state", "GitHub 回填 · 尚未保存本机");
      setLogSyncState("已从 GitHub 回填 · " + currentClock(), false);
      return true;
    }).catch((error) => {
      if (state.logDateKey !== dateKey) {
        return false;
      }
      if ((error && error.status === 404) ||
          /(?:^|\D)404(?:\D|$)/.test(String(error && error.message || ""))) {
        setLogSyncState("GitHub 无当日日志 · 仅本机", false);
        return false;
      }
      setLogSyncState("读取失败 · " + githubErrorText(error), true);
      return false;
    });
  }

  function syncLogToGithub(dateKey, values, localSaved) {
    const config = readGithubConfig();
    const github = githubModule();
    const path = logPathForDate(dateKey);
    if (!github || typeof github.writeFileIn !== "function") {
      const error = new Error("GitHub 模块未加载");
      setLogSyncState("同步失败 · " + error.message, true);
      markGithubWrite("日志 " + dateKey, error);
      showToast("日志同步失败：" + error.message);
      return Promise.resolve(false);
    }

    setLogSyncState("正在同步…", false);
    return github.writeFileIn(
      config.repo,
      path,
      buildLogMarkdown(values, dateKey),
      "log: update " + dateKey
    ).then(() => {
      const clock = currentClock();
      setLogSyncState("已同步 · " + clock, false);
      markGithubWrite("日志 " + dateKey, null);
      showToast("日志已同步");
      return true;
    }).catch((error) => {
      const detail = githubErrorText(error);
      setLogSyncState("同步失败 · " + detail, true);
      markGithubWrite("日志 " + dateKey, error);
      showToast((localSaved ? "日志同步失败：" : "日志保存失败：") + detail);
      return false;
    });
  }

  function submitLog() {
    const dateKey = getLocalDateKey();
    state.logDateKey = dateKey;
    setText("#log-date", formatDateLabel());
    const values = {
      today: ($("#log-today") && $("#log-today").value) || "",
      tomorrow: ($("#log-tomorrow") && $("#log-tomorrow").value) || "",
      unsure: ($("#log-unsure") && $("#log-unsure").value) || "",
      updatedAt: new Date().toISOString()
    };

    let localSaved = false;
    try {
      localStorage.setItem(LOG_KEY_PREFIX + dateKey, JSON.stringify(values));
      state.logSavedAt = values.updatedAt;
      setLogSaveState(values.updatedAt);
      localSaved = true;
    } catch (_) {
      setText("#log-save-state", "保存失败 · 浏览器本地存储不可用");
    }

    const config = readGithubConfig();
    if (!config.token) {
      const message = "未配置 GitHub token";
      setLogSyncState("同步失败 · " + message, true);
      markGithubWrite("日志 " + dateKey, new Error(message));
      showToast((localSaved ? "日志已存本机 · " : "") + "同步失败：" + message);
      return Promise.resolve(false);
    }
    return syncLogToGithub(dateKey, values, localSaved);
  }

  function syncStaticMeta() {
    setText("#notes-count", mock.meta.noteCount);
    setText("#task-count", mock.tasks.length + " 条");
    setText("#side-sync-time", mock.meta.syncTime);
    setText("#last-sync-time", mock.meta.syncTime);

    const noteCount = $('[data-count="notes"]');
    const taskCount = $('[data-count="tasks"]');
    const dashboardCount = $('[data-count="dashboard"]');
    if (noteCount) {
      noteCount.textContent = String(mock.meta.noteCount);
    }
    if (taskCount) {
      taskCount.textContent = String(mock.tasks.length);
    }
    if (dashboardCount) {
      dashboardCount.textContent = String(mock.dashboard.today.length + mock.dashboard.unsure.length - 2);
    }
  }

  function pageMeta(page) {
    if (page === "dashboard") {
      return mock.meta.dateLabel;
    }
    if (page === "notes") {
      return mock.meta.noteCount + " 篇 · 离线可用";
    }
    if (page === "editor") {
      return "全屏 · Markdown 本地草稿";
    }
    if (page === "tasks") {
      return "AI 工作台 · " + mock.tasks.length + " 条";
    }
    if (page === "profile") {
      return "统计 · 技能树 · Token";
    }
    return formatDateLabel() + " · 仅保存在本机";
  }

  function pageTitle(page) {
    return {
      dashboard: "看板",
      notes: "笔记",
      editor: "编辑笔记",
      tasks: "任务",
      logs: "日志",
      profile: "我的"
    }[page];
  }

  function applyPage(page, options) {
    const nextPage = PAGES.includes(page) ? page : "dashboard";
    const config = options || {};
    if (state.page === "editor" && nextPage !== "editor") {
      flushEditorDraft();
    }
    state.page = nextPage;

    $$(".page").forEach((section) => {
      section.hidden = section.dataset.page !== nextPage;
    });

    const editorOverlay = $("#page-editor");
    if (editorOverlay) {
      editorOverlay.hidden = nextPage !== "editor";
    }
    document.body.classList.toggle("editor-open", nextPage === "editor");

    $$(".nav-item, .mobile-tab").forEach((button) => {
      const active = button.dataset.nav === nextPage;
      button.classList.toggle("is-active", active);
      if (active) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    });

    setText("#page-title", pageTitle(nextPage));
    setText("#page-meta", pageMeta(nextPage));
    const baseTitle = pageTitle(nextPage) + " · StudyVault";
    if (pomodoroTitleTimer) {
      pomodoroTitleBase = baseTitle;
    } else {
      document.title = baseTitle;
    }

    if (nextPage === "profile") {
      renderStudyWeekBars();
    }

    if (nextPage === "editor" && !state.editorLoaded) {
      loadEditorNote(state.selectedNoteId);
    }

    if (config.replaceHash && window.location.hash !== "#" + nextPage) {
      try {
        history.replaceState(null, "", "#" + nextPage);
      } catch (_) {}
    }

    const main = $("#main-content");
    if (main) {
      main.scrollTop = 0;
    }
    const editorScroll = $(".editor-scroll");
    if (editorScroll) {
      editorScroll.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }

  function pageFromHash() {
    const page = window.location.hash.replace(/^#/, "");
    return PAGES.includes(page) ? page : "dashboard";
  }

  function requestPage(page) {
    if (!PAGES.includes(page)) {
      return;
    }
    if (window.location.hash === "#" + page) {
      applyPage(page);
    } else {
      window.location.hash = page;
    }
  }

  function currentTheme() {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  }

  function updateThemeButton() {
    const theme = currentTheme();
    const targetLabel = theme === "dark" ? "亮色" : "深色";

    $$("[data-theme-icon]").forEach((use) => {
      use.setAttribute("href", theme === "dark" ? "#icon-sun" : "#icon-moon");
    });
    $$("[data-theme-label]").forEach((label) => {
      label.textContent = targetLabel;
    });
    $$("[data-theme-toggle]").forEach((button) => {
      button.setAttribute("aria-label", "切换为" + targetLabel + "模式");
    });
  }

  function toggleTheme() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_) {}

    const themeColor = $("#theme-color-meta");
    if (themeColor) {
      themeColor.setAttribute("content", next === "dark" ? "#1b1b1b" : "#f5f2e9");
    }
    updateThemeButton();
  }

  function showToast(message) {
    const toast = $("#toast");
    if (!toast) {
      return;
    }
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
    }, 2600);
  }

  function markDataSource(text) {
    setText("#profile-data-source", text);
    if (state.lastRefreshAt) {
      setText("#side-sync-time", state.lastRefreshAt);
      setText("#last-sync-time", state.lastRefreshAt);
    }
    if (!isGithubConfigured()) {
      setGithubStatus(text + " · GitHub 未连接", false);
    }
  }

  function markProfileStatsLocal() {
    const metrics = $("#profile-metrics");
    const block = metrics ? metrics.closest(".block") : null;
    const meta = block ? $(".section-meta", block) : null;
    if (meta) {
      meta.textContent = "累计 · 本地";
    }
  }

  function dataSourceText(real) {
    const sync = mock.meta.syncTime || "已加载";
    const refreshed = state.lastRefreshAt || currentClock();
    const source = summarizeSources(real.sources);
    if (real.partial) {
      const loaded = [];
      if (real.sources && real.sources.notes) {
        loaded.push("笔记");
      }
      if (real.sources && real.sources.daily) {
        loaded.push("看板");
      }
      if (real.sources && real.sources.tasks) {
        loaded.push("任务");
      }
      return source + " · 生成 " + sync + " · 刷新 " + refreshed +
        (loaded.length ? " · " + loaded.join("/") : "");
    }
    return source + " · 生成 " + sync + " · 刷新 " + refreshed;
  }

  function applyRealData(real) {
    if (!real || typeof real !== "object") {
      return;
    }
    state.realDataLoaded = true;
    state.lastRefreshAt = currentClock();
    rememberNotePaths(state.weeklyNotes);
    if (!state.weeklyNotes && Array.isArray(real.notes) &&
        real.notes.some((note) => note && note.mtime != null)) {
      state.weeklyNotes = real.notes;
    }
    if (!state.weeklyTasks && Array.isArray(real.tasks) &&
        real.tasks.some((task) => task && task.updated != null)) {
      state.weeklyTasks = real.tasks;
    }

    const sources = real.sources || { notes: true, daily: true, tasks: true };
    if (sources.notes) {
      mock.notes = real.notes || [];
      mock.noteCategories = real.noteCategories || ["全部"];
      mock.recentUpdates = real.recentUpdates || [];
      if (real.meta) {
        mock.meta.noteCount = real.meta.noteCount;
      }
    }
    if (sources.daily) {
      const dashboard = real.dashboard || {};
      mock.dashboard.today = dashboard.today || [];
      mock.dashboard.tomorrow = dashboard.tomorrow || [];
      mock.dashboard.unsure = dashboard.unsure || [];
      if (real.meta) {
        mock.meta.dateLabel = real.meta.dateLabel;
      }
    }
    if (sources.tasks) {
      mock.tasks = real.tasks || [];
      mock.dashboard.aiSummary = real.dashboard && real.dashboard.aiSummary || [];
    }
    if (real.meta && real.meta.syncTime) {
      mock.meta.syncTime = real.meta.syncTime;
    }

    if (real.studyDays) {
      seedGithubStudyDays(real.studyDays);
    }
    if (real.tokenUsage && normalizeTokenUsage(real.tokenUsage) &&
        (state.tokenUsageSource !== "github" || String(sources.tokenUsage) === "github")) {
      state.tokenUsageSource = String(sources.tokenUsage || "local");
      renderTokenCard(real.tokenUsage, sourceTag(sources.tokenUsage));
    }

    if (state.noteCategory !== "全部" && mock.noteCategories.indexOf(state.noteCategory) === -1) {
      state.noteCategory = "全部";
    }

    syncStaticMeta();
    renderDashboard();
    renderProfile();
    markProfileStatsLocal();
    renderNoteFilters();
    renderNotes();
    renderEditorCategories();
    const editorHasDirtyDraft = state.page === "editor" && state.editorDirty;
    if (!editorHasDirtyDraft && mock.notes.length && !mock.notes.some((note) => note.id === state.selectedNoteId)) {
      loadEditorNote(state.selectedNoteId);
    }
    renderTaskFilters();
    renderTasks();
    setText("#page-meta", pageMeta(state.page));
    if (!state.githubApplied) {
      markDataSource(dataSourceText(real));
    }
  }

  function startRealData() {
    const data = window.STUDYVAULT_DATA;
    if (!data || typeof data.load !== "function") {
      return;
    }
    Promise.all([data.load(), loadWeeklySources()])
      .then((results) => {
        const real = results[0];
        applyRealData(real);
      })
      .catch(() => {
        state.lastRefreshAt = currentClock();
        markDataSource("示例 · 最近刷新 " + state.lastRefreshAt);
      });
  }

  function loadWeeklySources() {
    if (typeof fetch !== "function") {
      return Promise.resolve();
    }
    const read = (url, key) => {
      return fetch(url, { cache: "no-store" })
        .then((response) => {
          if (!response.ok) {
            throw new Error("weekly source fetch failed");
          }
          return response.json();
        })
        .then((payload) => Array.isArray(payload && payload[key]) ? payload[key] : null)
        .catch(() => null);
    };

    return Promise.all([
      read("./data/notes.json", "notes"),
      read("./data/tasks.json", "tasks")
    ]).then((results) => {
      if (results[0]) {
        state.weeklyNotes = results[0];
        rememberNotePaths(results[0]);
      }
      if (results[1]) {
        state.weeklyTasks = results[1];
      }
    });
  }

  // ----- GitHub 同步：数据仓读取；学习时长/日志/笔记按配置写回 -----
  // 配置存 localStorage 'sv.github' = {token, repo}；已配置 token 时启动即 loadAll() 拉私有仓：
  // studyDays 只填缺失日期灌进 STUDYVAULT_STUDY，tokenUsage 优先级高于本地 data/*.json。
  function githubModule() {
    return window.STUDYVAULT_GITHUB || null;
  }

  function readGithubConfig() {
    const github = githubModule();
    if (github && typeof github.getConfig === "function") {
      try {
        return github.getConfig();
      } catch (_) {}
    }
    try {
      const raw = localStorage.getItem(GITHUB_CONFIG_KEY);
      if (!raw) {
        return {
          token: "",
          repo: GITHUB_DEFAULT_REPO,
          noteRepo: GITHUB_DEFAULT_NOTE_REPO,
          write: false
        };
      }
      const parsed = JSON.parse(raw);
      const config = parsed && typeof parsed === "object" ? parsed : {};
      return {
        token: String(config.token || "").trim(),
        repo: String(config.repo || "").trim() || GITHUB_DEFAULT_REPO,
        noteRepo: String(config.noteRepo || "").trim() || GITHUB_DEFAULT_NOTE_REPO,
        write: config.write === true
      };
    } catch (_) {
      return {
        token: "",
        repo: GITHUB_DEFAULT_REPO,
        noteRepo: GITHUB_DEFAULT_NOTE_REPO,
        write: false
      };
    }
  }

  function isGithubConfigured() {
    return Boolean(readGithubConfig().token);
  }

  function githubModeText(write) {
    return write ? "自动发布开 · 手动写回" : "自动发布关 · 手动写回";
  }

  function updateGithubModeUI(config) {
    const source = config || readGithubConfig();
    const toggle = $("#gh-write");
    if (toggle) {
      toggle.checked = source.write === true;
    }
    setText("#gh-mode", githubModeText(source.write === true));
  }

  function saveGithubConfig(config) {
    const next = {
      token: String(config && config.token || "").trim(),
      repo: String(config && config.repo || "").trim() || GITHUB_DEFAULT_REPO,
      noteRepo: String(config && config.noteRepo || "").trim() || GITHUB_DEFAULT_NOTE_REPO,
      write: Boolean(config && config.write)
    };
    const github = githubModule();
    if (github && typeof github.setConfig === "function") {
      try {
        github.setConfig(next);
      } catch (_) {}
    } else {
      try {
        localStorage.setItem(GITHUB_CONFIG_KEY, JSON.stringify(next));
      } catch (_) {}
    }
    return next;
  }

  function initGithubCard() {
    const config = readGithubConfig();
    const tokenInput = $("#gh-token");
    const repoInput = $("#gh-repo");
    const noteRepoInput = $("#gh-note-repo");
    if (tokenInput) {
      tokenInput.value = config.token || "";
    }
    if (repoInput) {
      repoInput.value = config.repo || GITHUB_DEFAULT_REPO;
    }
    if (noteRepoInput) {
      noteRepoInput.value = config.noteRepo || GITHUB_DEFAULT_NOTE_REPO;
    }
    updateGithubModeUI(config);
    setText("#profile-github", config.token
      ? "连接中… · " + (config.write ? "自动发布开" : "自动发布关")
      : "未连接 · " + (config.write ? "自动发布开" : "自动发布关"));
  }

  function setGithubStatus(text, isError) {
    const status = $("#gh-status");
    if (!status) {
      return;
    }
    status.textContent = String(text);
    status.classList.toggle("is-error", Boolean(isError));
  }

  function githubErrorText(error) {
    if (!error) {
      return "未知错误";
    }
    const message = String(error.detail || error.message || error || "").trim();
    return message || "未知错误";
  }

  function setGithubWriteStatus(text, isError) {
    const status = $("#gh-write-status");
    if (!status) {
      return;
    }
    status.textContent = text;
    status.classList.toggle("is-error", Boolean(isError));
  }

  function markGithubWrite(label, error) {
    const clock = currentClock();
    const target = String(label || "文件");
    if (error) {
      state.githubLastWriteAt = clock;
      state.githubLastWriteError = githubErrorText(error);
      const message = "写回失败 " + clock + " · " + target + " · " + state.githubLastWriteError;
      setGithubWriteStatus(message, true);
      setGithubStatus(message, true);
      return;
    }
    state.githubLastWriteAt = clock;
    state.githubLastWriteError = "";
    const message = "最近写回 " + clock + " · " + target;
    setGithubWriteStatus(message, false);
    setGithubStatus(message, false);
  }

  // 按日期取 max 合并：远端更大时覆盖本机番茄钟数据，较小时保留本机。
  function seedGithubStudyDays(days) {
    const study = studyModule();
    if (!study || !days || typeof days !== "object") {
      return false;
    }
    let seeded = false;
    Object.keys(days).forEach((key) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        return;
      }
      const minutes = Number(days[key]);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        return;
      }
      const next = Math.floor(minutes);
      const current = Number(study.getMinutes(key)) || 0;
      if (next > current) {
        study.addMinutes(key, next - current);
        seeded = true;
      }
    });
    return seeded;
  }

  function applyGithubData(result) {
    if (!result || typeof result !== "object") {
      return false;
    }
    const sources = result.sources || {};
    const parts = [];
    const clock = formatClock(new Date().toISOString());
    const config = readGithubConfig();
    rememberNotePaths(result.notes);

    if (sources.study) {
      parts.push(GITHUB_SOURCE_LABELS.study);
    }
    if (result.tokenUsage && normalizeTokenUsage(result.tokenUsage)) {
      state.tokenUsageSource = "github";
      renderTokenCard(result.tokenUsage, "GitHub");
      parts.push(GITHUB_SOURCE_LABELS.tokenUsage);
    }
    ["notes", "daily", "tasks"].forEach((key) => {
      if (sources[key]) {
        parts.push(GITHUB_SOURCE_LABELS[key]);
      }
    });
    if (!parts.length) {
      return false;
    }

    state.githubApplied = true;
    state.ghSyncedAt = clock;
    state.lastRefreshAt = clock;
    state.githubStatusText = "已连接 · " + githubModeText(config.write) + " · " + config.repo + " · 刷新 " + clock;
    if (seedGithubStudyDays(result.study && result.study.days)) {
      // study-updated 链路里的 renderProfile 会读 state.githubStatusText，需先置好再派发
      document.dispatchEvent(new CustomEvent("study-updated"));
    }
    setText("#profile-github", state.githubStatusText);
    mock.meta.syncTime = clock;
    syncStaticMeta();
    markDataSource("GitHub · 最近刷新 " + clock + " · " + parts.join(" / "));
    return true;
  }

  function pullGithubStudyDays() {
    const github = githubModule();
    if (!github || typeof github.readFile !== "function" || !isGithubConfigured()) {
      return Promise.resolve(false);
    }
    return github.readFile(GITHUB_STUDY_PATH).then((payload) => {
      const study = parseStudyPayload(payload);
      const merged = seedGithubStudyDays(study && study.days);
      if (merged) {
        document.dispatchEvent(new CustomEvent("study-updated"));
      }
      return merged;
    }).catch(() => false);
  }

  function pullGithubStudySessions() {
    const github = githubModule();
    const config = readGithubConfig();
    if (!github || typeof github.readFileIn !== "function" || !config.token) {
      return Promise.resolve(false);
    }
    return github.readFileIn(config.repo, GITHUB_SESSIONS_PATH).then((payload) => {
      const sessions = parseSessionList(payload);
      if (!sessions.length) {
        return false;
      }
      const study = studyModule();
      if (!study || typeof study.mergeSessions !== "function") {
        return false;
      }
      study.mergeSessions(sessions);
      return true;
    }).catch(() => false);
  }

  function syncGithubData() {
    const github = githubModule();
    const mode = githubModeText(readGithubConfig().write);
    if (!github || typeof github.loadAll !== "function") {
      setGithubStatus("GitHub 模块未加载 · 请刷新后重试", true);
      return Promise.resolve(false);
    }
    setGithubStatus("同步中… · " + mode, false);
    return pullGithubStudySessions().then(() => pullGithubStudyDays()).then(() => github.loadAll()).then((result) => {
      if (applyGithubData(result)) {
        setGithubStatus("已同步 GitHub · " + mode + " · " + state.ghSyncedAt, false);
        showToast("GitHub 同步完成");
        return true;
      } else {
        setGithubStatus("同步失败 · " + mode + " · 检查 token / 数据仓 / 网络", true);
        showToast("GitHub 同步失败");
        return false;
      }
    }).catch(() => {
      setGithubStatus("同步失败 · " + mode + " · 检查 token / 数据仓 / 网络", true);
      showToast("GitHub 同步失败");
      return false;
    });
  }

  function refreshAllData() {
    const button = $("#gh-refresh");
    if (button) {
      button.disabled = true;
    }
    setGithubStatus("刷新中… · 本地 / GitHub", false);

    const data = window.STUDYVAULT_DATA;
    const github = githubModule();
    const localJob = data && typeof data.load === "function"
      ? Promise.resolve().then(() => data.load()).then((real) => ({ value: real })).catch(() => null)
      : Promise.resolve(null);
    const remoteJob = github && isGithubConfigured() && typeof github.loadAll === "function"
      ? Promise.resolve().then(() => github.loadAll()).then((remote) => ({ value: remote })).catch(() => null)
      : Promise.resolve(null);

    return Promise.all([localJob, remoteJob]).then((results) => {
      const local = results[0] && results[0].value;
      const remote = results[1] && results[1].value;

      if (local) {
        applyRealData(local);
      }
      if (remote) {
        applyGithubData(remote);
      }

      const sources = Object.assign({}, local && local.sources || {});
      if (remote && remote.sources) {
        Object.keys(remote.sources).forEach((key) => {
          if (remote.sources[key]) {
            sources[key] = remote.sources[key];
          }
        });
      }

      const remoteToken = remote && remote.tokenUsage && normalizeTokenUsage(remote.tokenUsage)
        ? remote.tokenUsage
        : null;
      const localToken = local && local.tokenUsage && normalizeTokenUsage(local.tokenUsage)
        ? local.tokenUsage
        : null;
      if (remoteToken) {
        state.tokenUsageSource = "github";
        renderTokenCard(remoteToken, "GitHub");
      } else if (localToken) {
        state.tokenUsageSource = String(local.sources && local.sources.tokenUsage || "local");
        renderTokenCard(localToken, sourceTag(local.sources && local.sources.tokenUsage));
      } else {
        loadTokenUsage();
      }

      if (!(remote && remote.study && remote.study.days)) {
        seedGithubStudyDays(local && local.studyDays);
      }

      const refreshAt = currentClock();
      state.lastRefreshAt = refreshAt;
      const sourceText = summarizeSources(sources);
      markDataSource(sourceText + " · 最近刷新 " + refreshAt);
      renderStudyAll();
      renderTasks();
      renderProfile();
      setText("#page-meta", pageMeta(state.page));
      setGithubStatus(sourceText + " · 最近刷新 " + refreshAt, false);
      showToast("数据已刷新");
      return true;
    }).catch(() => {
      const refreshAt = currentClock();
      state.lastRefreshAt = refreshAt;
      markDataSource("示例 · 最近刷新 " + refreshAt);
      renderStudyAll();
      renderTasks();
      renderProfile();
      setGithubStatus("刷新失败 · 沿用缓存 · " + refreshAt, true);
      showToast("数据已刷新");
      return false;
    }).then((result) => {
      if (button) {
        button.disabled = false;
      }
      return result;
    });
  }

  function saveGithubSettings() {
    const tokenInput = $("#gh-token");
    const repoInput = $("#gh-repo");
    const noteRepoInput = $("#gh-note-repo");
    const writeToggle = $("#gh-write");
    const token = tokenInput ? tokenInput.value.trim() : "";
    const repo = repoInput ? repoInput.value.trim() : "";
    const noteRepo = noteRepoInput ? noteRepoInput.value.trim() : "";
    const write = writeToggle ? writeToggle.checked : readGithubConfig().write;
    const config = saveGithubConfig({
      token: token,
      repo: repo,
      noteRepo: noteRepo,
      write: write
    });

    updateGithubModeUI(config);

    if (!token) {
      state.githubApplied = false;
      state.ghSyncedAt = "";
      state.githubStatusText = "";
      state.tokenUsageSource = "";
      setText("#profile-github", "未连接 · " + (write ? "自动发布开" : "自动发布关"));
      setGithubStatus("已保存 · 未连接 · " + githubModeText(write), false);
      loadTokenUsage();
      showToast("GitHub 配置已保存（未设置 token）");
      return;
    }
    return syncGithubData().then(() => {
      if (!readGithubConfig().write) {
        return false;
      }
      window.clearTimeout(githubPublishTimer);
      githubPublishTimer = 0;
      return publishGithubStudy();
    });
  }

  function toggleGithubWriteMode() {
    const toggle = $("#gh-write");
    const current = readGithubConfig();
    const write = Boolean(toggle && toggle.checked);
    const config = saveGithubConfig({
      token: current.token,
      repo: current.repo,
      noteRepo: current.noteRepo,
      write: write
    });
    updateGithubModeUI(config);

    if (!write) {
      window.clearTimeout(githubPublishTimer);
      githubPublishTimer = 0;
      githubPublishQueued = false;
    }

    const mode = githubModeText(write);
    if (!config.token) {
      state.githubStatusText = "";
      setText("#profile-github", "未连接 · " + (write ? "自动发布开" : "自动发布关"));
      setGithubStatus("已保存 · 未连接 · " + mode, false);
    } else {
      state.githubStatusText = "已连接 · " + mode + " · " + config.repo +
        (state.ghSyncedAt ? " · " + state.ghSyncedAt : "");
      setText("#profile-github", state.githubStatusText);
      setGithubStatus("已保存 · " + mode + (write ? " · 学习记录更新后自动发布" : ""), false);
    }
    showToast(write ? "已开启自动发布 · 仅学习时长" : "已关闭自动发布");
  }

  function startGithubData() {
    initGithubCard();
    if (!isGithubConfigured()) {
      setGithubStatus("未连接 · " + githubModeText(readGithubConfig().write), false);
      return;
    }
    syncGithubData();
  }

  function readLocalStudyDays() {
    const days = {};
    try {
      for (let index = 0; index < localStorage.length; index += 1) {
        const storageKey = localStorage.key(index);
        if (!storageKey || storageKey.indexOf(STUDY_MINUTES_PREFIX) !== 0) {
          continue;
        }
        const dateKey = storageKey.slice(STUDY_MINUTES_PREFIX.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
          continue;
        }
        const minutes = Math.floor(Number(localStorage.getItem(storageKey)));
        if (!Number.isFinite(minutes) || minutes < 0) {
          continue;
        }
        days[dateKey] = Math.max(days[dateKey] || 0, minutes);
      }
    } catch (_) {}
    return days;
  }

  function parseStudyPayload(text) {
    if (text && typeof text === "object" && !Array.isArray(text)) {
      return text;
    }
    if (typeof text !== "string" || !text.trim()) {
      return {};
    }
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function mergeStudyPayload(remote, localDays) {
    const payload = Object.assign({}, parseStudyPayload(remote));
    const remoteDays = payload.days && typeof payload.days === "object" ? payload.days : {};
    const days = {};

    Object.keys(remoteDays).forEach((dateKey) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        return;
      }
      const minutes = Math.floor(Number(remoteDays[dateKey]));
      if (Number.isFinite(minutes) && minutes >= 0) {
        days[dateKey] = minutes;
      }
    });
    Object.keys(localDays || {}).forEach((dateKey) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        return;
      }
      const minutes = Math.floor(Number(localDays[dateKey]));
      if (Number.isFinite(minutes) && minutes >= 0) {
        days[dateKey] = Math.max(days[dateKey] || 0, minutes);
      }
    });

    payload.days = days;
    return payload;
  }

  function studyPayloadText(remote, localDays) {
    return JSON.stringify(mergeStudyPayload(remote, localDays), null, 2) + "\n";
  }

  function mergeStudyText(remoteText) {
    return studyPayloadText(parseStudyPayload(remoteText), readLocalStudyDays());
  }

  function readLocalStudySessions() {
    const study = studyModule();
    return study && typeof study.getSessions === "function" ? study.getSessions() : [];
  }

  function normalizeSessionItem(value) {
    if (!value || typeof value !== "object") {
      return null;
    }
    const minutes = Math.floor(Number(value.minutes));
    const endAt = Number(value.endAt);
    if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(endAt)) {
      return null;
    }
    const startAt = Number(value.startAt);
    return {
      id: String(value.id || endAt + "-" + minutes),
      startAt: Number.isFinite(startAt) ? startAt : endAt - minutes * 60000,
      endAt: endAt,
      minutes: minutes
    };
  }

  function parseSessionList(value) {
    if (Array.isArray(value)) {
      return value;
    }
    if (typeof value !== "string" || !value.trim()) {
      return [];
    }
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function unionSessionLists(first, second) {
    const merged = new Map();
    const add = (value) => {
      const session = normalizeSessionItem(value);
      if (!session) {
        return;
      }
      const current = merged.get(session.id);
      if (!current || session.endAt > current.endAt ||
          (session.endAt === current.endAt && session.minutes > current.minutes)) {
        merged.set(session.id, session);
      }
    };
    (Array.isArray(first) ? first : []).forEach(add);
    (Array.isArray(second) ? second : []).forEach(add);
    return Array.from(merged.values())
      .sort((a, b) => b.endAt - a.endAt)
      .slice(0, 1000);
  }

  function sessionsPayloadText(remote, local) {
    return JSON.stringify(unionSessionLists(remote, local), null, 2) + "\n";
  }

  function mergeSessionText(remoteText) {
    return sessionsPayloadText(parseSessionList(remoteText), readLocalStudySessions());
  }

  function publishGithubStudySessions(config, github) {
    const local = readLocalStudySessions();
    return github.readFileIn(config.repo, GITHUB_SESSIONS_PATH)
      .catch((error) => {
        if (error && /HTTP\s+404\b/.test(String(error.message || ""))) {
          return [];
        }
        throw error;
      })
      .then((remote) => {
        const text = sessionsPayloadText(remote, local);
        return github.writeFileIn(
          config.repo,
          GITHUB_SESSIONS_PATH,
          text,
          GITHUB_SESSIONS_MESSAGE,
          mergeSessionText
        );
      });
  }

  function finishGithubPublish() {
    githubPublishInFlight = false;
    if (githubPublishQueued) {
      githubPublishQueued = false;
      scheduleGithubStudyPublish();
    }
  }

  function publishGithubStudy() {
    const config = readGithubConfig();
    if (!config.write || !config.token) {
      return Promise.resolve(false);
    }
    const github = githubModule();
    if (!github || typeof github.readFile !== "function" || typeof github.writeFile !== "function" ||
        typeof github.readFileIn !== "function" || typeof github.writeFileIn !== "function") {
      setGithubStatus("发布失败 · GitHub 模块未加载 · 可写 · 学习时长 + 会话", true);
      return Promise.resolve(false);
    }
    if (githubPublishInFlight) {
      githubPublishQueued = true;
      return Promise.resolve(false);
    }

    githubPublishInFlight = true;
    setGithubStatus("发布中… · 可写 · 学习时长 + 会话", false);
    return github.readFile(GITHUB_STUDY_PATH).then((remote) => {
      const latest = readGithubConfig();
      if (!latest.write || !latest.token) {
        return false;
      }
      const text = studyPayloadText(remote, readLocalStudyDays());
      return github.writeFile(
        GITHUB_STUDY_PATH,
        text,
        GITHUB_STUDY_MESSAGE,
        mergeStudyText
      ).then(() => publishGithubStudySessions(config, github)).then(() => {
        const latestConfig = readGithubConfig();
        const clock = formatClock(new Date().toISOString());
        state.githubLastWriteAt = clock;
        state.githubLastWriteError = "";
        setGithubWriteStatus("最近写回 " + clock + " · 学习时长 + 会话", false);
        if (!latestConfig.write) {
          setGithubStatus("已发布 " + clock + " · 当前只读", false);
          return true;
        }
        state.githubStatusText = "已连接 · 可写 · " + latestConfig.repo + " · 已发布 " + clock;
        setText("#profile-github", state.githubStatusText);
        setGithubStatus("已发布 " + clock + " · 可写 · 学习时长 + 会话", false);
        showToast("学习时长与会话已发布");
        return true;
      });
    }).catch((error) => {
      if (!readGithubConfig().write) {
        return false;
      }
      const message = error && error.message ? error.message : "未知错误";
      const failedAt = currentClock();
      state.githubLastWriteAt = failedAt;
      state.githubLastWriteError = githubErrorText(error);
      setGithubWriteStatus("写回失败 " + failedAt + " · 学习时长 + 会话 · " + state.githubLastWriteError, true);
      setGithubStatus("发布失败 · " + message + " · 可写 · 学习时长 + 会话", true);
      showToast("学习时长与会话发布失败");
      return false;
    }).then((result) => {
      finishGithubPublish();
      return result;
    });
  }

  function scheduleGithubStudyPublish() {
    const config = readGithubConfig();
    if (!config.write || !config.token) {
      return;
    }
    window.clearTimeout(githubPublishTimer);
    githubPublishTimer = window.setTimeout(() => {
      githubPublishTimer = 0;
      const latest = readGithubConfig();
      if (latest.write && latest.token) {
        publishGithubStudy();
      }
    }, GITHUB_PUBLISH_DELAY);
  }

  function flushGithubStudyPublish() {
    const pending = Boolean(githubPublishTimer) || githubPublishQueued;
    if (!pending) {
      return;
    }
    window.clearTimeout(githubPublishTimer);
    githubPublishTimer = 0;
    const config = readGithubConfig();
    if (!config.write || !config.token) {
      githubPublishQueued = false;
      return;
    }
    if (githubPublishInFlight) {
      githubPublishQueued = true;
      return;
    }
    githubPublishQueued = false;
    publishGithubStudy();
  }

  function bindEvents() {
    document.addEventListener("click", (event) => {
      const goTarget = event.target.closest("[data-go]");
      if (goTarget) {
        event.preventDefault();
        requestPage(goTarget.dataset.go);
        return;
      }

      const navTarget = event.target.closest("[data-nav]");
      if (navTarget) {
        event.preventDefault();
        requestPage(navTarget.dataset.nav);
        return;
      }

      const noteTarget = event.target.closest("[data-note-id]");
      if (noteTarget) {
        openNote(noteTarget.dataset.noteId);
        return;
      }

      const noteCategory = event.target.closest("[data-note-category]");
      if (noteCategory) {
        state.noteCategory = noteCategory.dataset.noteCategory;
        renderNoteFilters();
        renderNotes();
        return;
      }

      const taskStatus = event.target.closest("[data-task-status]");
      if (taskStatus) {
        state.taskFilter = taskStatus.dataset.taskStatus;
        renderTaskFilters();
        renderTasks();
        return;
      }

      const taskAction = event.target.closest("[data-task-action]");
      if (taskAction) {
        const actionLabel = taskAction.dataset.taskAction === "merge" ? "合并" : "补丁预览";
        showToast(taskAction.dataset.taskId + " " + actionLabel + "：第一阶段仅 UI");
      }
    });

    const notesSearch = $("#notes-search");
    if (notesSearch) {
      notesSearch.addEventListener("input", () => {
        state.noteQuery = notesSearch.value;
        renderNotes();
      });
    }

    const newNoteButton = $('[data-action="new-note"]');
    if (newNoteButton) {
      newNoteButton.addEventListener("click", openNewNote);
    }

    $$("[data-theme-toggle]").forEach((button) => {
      button.addEventListener("click", toggleTheme);
    });

    const toolbar = $(".editor-toolbar");
    if (toolbar) {
      toolbar.addEventListener("click", (event) => {
        const button = event.target.closest("[data-md-action]");
        if (button) {
          applyMarkdown(button.dataset.mdAction);
        }
      });
    }

    ["#editor-title", "#editor-body", "#editor-category"].forEach((selector) => {
      const field = $(selector);
      if (!field) {
        return;
      }
      field.addEventListener("input", scheduleEditorDraftSave);
      field.addEventListener("change", () => {
        updateEditorMeta();
        scheduleEditorDraftSave();
      });
    });

    const pushButton = $("#editor-push");
    if (pushButton) {
      pushButton.addEventListener("click", () => {
        flushEditorDraft();
        pushEditorNote();
      });
    }

    const logForm = $("#log-form");
    if (logForm) {
      logForm.addEventListener("submit", (event) => {
        event.preventDefault();
        submitLog();
      });
    }

    const pomodoroToggle = $("#pomodoro-toggle");
    if (pomodoroToggle) {
      pomodoroToggle.addEventListener("click", () => {
        if (pomodoro.running) {
          pausePomodoro();
        } else {
          startPomodoro();
        }
      });
    }

    const pomodoroReset = $("#pomodoro-reset");
    if (pomodoroReset) {
      pomodoroReset.addEventListener("click", resetPomodoro);
    }

    const pomodoroEnd = $("#pomodoro-end");
    if (pomodoroEnd) {
      pomodoroEnd.addEventListener("click", endPomodoroEarly);
    }

    const pomodoroTest = $("#pomodoro-test");
    if (pomodoroTest) {
      pomodoroTest.addEventListener("click", testPomodoroAlert);
    }

    const pomodoroModalReset = $("#pomodoro-modal-reset");
    if (pomodoroModalReset) {
      pomodoroModalReset.addEventListener("click", resetPomodoro);
    }

    const pomodoroModalClose = $("#pomodoro-modal-close");
    if (pomodoroModalClose) {
      pomodoroModalClose.addEventListener("click", hidePomodoroModal);
    }

    const pomodoroSoundEnable = $("#pomodoro-sound-enable");
    if (pomodoroSoundEnable) {
      pomodoroSoundEnable.addEventListener("click", () => {
        startPomodoroAlarm(pomodoroAlarmAutoStopMs);
      });
    }

    const pomodoroNotify = $("#pomodoro-notify");
    if (pomodoroNotify) {
      pomodoroNotify.addEventListener("click", () => {
        requestPomodoroNotificationPermission().then((permission) => {
          if (permission === "granted") {
            showToast("系统通知已开启");
          } else if (permission === "denied") {
            showToast("通知被拦截，请在浏览器设置中允许");
          } else if (permission === "unsupported") {
            showToast("当前浏览器不支持系统通知");
          } else {
            showToast("未开启系统通知");
          }
        });
      });
    }

    $$("[data-pomodoro-minutes]").forEach((button) => {
      button.addEventListener("click", () => {
        setPomodoroFocusMinutes(button.dataset.pomodoroMinutes);
      });
    });

    $$("[data-study-goal-input]").forEach((input) => {
      const commitGoal = () => {
        const study = studyModule();
        if (!study || typeof study.setGoal !== "function") {
          return;
        }
        const goal = study.setGoal(input.value);
        renderStudyStats();
        showToast("每日目标设为 " + goal + " 分钟");
      };
      input.addEventListener("change", commitGoal);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          input.blur();
        }
      });
    });

    const monthPrev = $("#study-month-prev");
    if (monthPrev) {
      monthPrev.addEventListener("click", () => {
        shiftStudyMonth(-1);
      });
    }

    const monthNext = $("#study-month-next");
    if (monthNext) {
      monthNext.addEventListener("click", () => {
        shiftStudyMonth(1);
      });
    }

    const ghSaveButton = $("#gh-save");
    if (ghSaveButton) {
      ghSaveButton.addEventListener("click", saveGithubSettings);
    }

    const ghRefreshButton = $("#gh-refresh");
    if (ghRefreshButton) {
      ghRefreshButton.addEventListener("click", refreshAllData);
    }

    const updateBanner = $("#update-banner");
    if (updateBanner) {
      updateBanner.addEventListener("click", () => {
        window.location.reload();
      });
    }

    const ghWriteToggle = $("#gh-write");
    if (ghWriteToggle) {
      ghWriteToggle.addEventListener("change", toggleGithubWriteMode);
    }

    document.addEventListener("study-updated", renderStudyAll);
    document.addEventListener("study-updated", scheduleGithubStudyPublish);

    // 页面一直开着跨过零点时，主动换到新一天的数据
    let lastDayKey = "";
    const currentDayKey = () => {
      const study = studyModule();
      return study ? study.todayKey() : "";
    };
    lastDayKey = currentDayKey();
    window.setInterval(() => {
      if (document.visibilityState !== "visible" || state.page === "editor") {
        return;
      }
      const key = currentDayKey();
      if (!key) {
        return;
      }
      if (lastDayKey && key !== lastDayKey) {
        lastDayKey = key;
        refreshAllData().catch(() => {});
      } else {
        lastDayKey = key;
      }
    }, 60000);

    // 后台标签的 interval 会被节流，回到前台立刻按 endAt 校准一次
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        refreshServiceWorker();
        renderStudyWeekBars();
        renderPomodoroNotificationState();
        if (pomodoro.running) {
          tickPomodoro();
        }
        const now = Date.now();
        if (state.page !== "editor" && now - lastAutoRefresh > 60000) {
          lastAutoRefresh = now;
          refreshAllData().catch(() => {});
        }
      } else {
        flushEditorDraft();
        flushGithubStudyPublish();
      }
    });

    // 刷新 / 关闭前把防抖里没落盘的草稿写掉
    window.addEventListener("pagehide", () => {
      flushEditorDraft();
      flushGithubStudyPublish();
    });

    window.addEventListener("hashchange", () => {
      const page = pageFromHash();
      applyPage(page);
      if (page === "profile") {
        renderStudyWeekBars();
      }
    });
  }

  function sessionFlag(key) {
    try {
      return sessionStorage.getItem(key) === "1";
    } catch (_) {
      return false;
    }
  }

  function setSessionFlag(key) {
    try {
      sessionStorage.setItem(key, "1");
    } catch (_) {}
  }

  function showUpdateBanner() {
    if (swUpdatePrompted || sessionFlag(SW_PROMPT_KEY)) {
      return;
    }
    const banner = $("#update-banner");
    if (!banner) {
      return;
    }
    swUpdatePrompted = true;
    setSessionFlag(SW_PROMPT_KEY);
    banner.hidden = false;
  }

  function watchServiceWorker(worker) {
    if (!worker) {
      return;
    }
    const markReady = () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        swUpdateReady = true;
        showUpdateBanner();
      }
    };
    if (worker.state === "installed") {
      markReady();
    } else {
      worker.addEventListener("statechange", markReady);
    }
  }

  function refreshServiceWorker() {
    if (!serviceWorkerRegistration || typeof serviceWorkerRegistration.update !== "function") {
      return;
    }
    const pending = serviceWorkerRegistration.update();
    if (pending && typeof pending.catch === "function") {
      pending.catch(() => {});
    }
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    if (window.location.protocol !== "http:" && window.location.protocol !== "https:") {
      return;
    }

    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // 首次安装由 clients.claim 触发，没有旧版本可换，不刷新；只处理真正的更新。
      if ((!hadController && !swUpdateReady) || swReloading) {
        return;
      }
      if (sessionFlag(SW_RELOAD_KEY)) {
        return;
      }
      swReloading = true;
      setSessionFlag(SW_RELOAD_KEY);
      window.location.reload();
    });

    const start = () => {
      navigator.serviceWorker.register("./sw.js").then((registration) => {
        serviceWorkerRegistration = registration;
        watchServiceWorker(registration.installing);
        watchServiceWorker(registration.waiting);
        registration.addEventListener("updatefound", () => {
          watchServiceWorker(registration.installing);
          watchServiceWorker(registration.waiting);
        });
      }).catch(() => {});
    };

    if (document.readyState === "complete") {
      start();
    } else {
      window.addEventListener("load", start, { once: true });
    }
  }

  function init() {
    const study = studyModule();
    if (study && typeof study.init === "function") {
      study.init();
    }
    syncStaticMeta();
    renderDashboard();
    renderTokenCard(mock.tokenUsage);
    loadTokenUsage();
    renderProfile();
    renderNoteFilters();
    renderNotes();
    renderEditorCategories();
    loadEditorNote(state.selectedNoteId);
    renderTaskFilters();
    renderTasks();
    initLogs();
    initGithubCard();
    bindEvents();
    const pomodoroRestoreResult = restorePomodoroState();
    if (pomodoroRestoreResult !== "completed") {
      restorePomodoroPendingCompletion();
    }
    renderPomodoro();
    renderStudyStats();
    renderStudySessions();
    renderStudyMonth();
    renderStudyWeekBars();
    updateThemeButton();
    applyPage(pageFromHash(), { replaceHash: true });
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        startRealData();
        startGithubData();
      }, { once: true });
    } else {
      startRealData();
      startGithubData();
    }
    registerServiceWorker();
  }

  init();
})();
