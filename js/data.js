(function () {
  "use strict";

  const NOTES_URL = "./data/notes.json";
  const DAILY_URL = "./data/daily.json";
  const TASKS_URL = "./data/tasks.json";
  const STUDY_URL = "./data/study.json";
  const TOKEN_URL = "./data/token-usage.json";
  const GITHUB_SCRIPT = "./js/github.js";

  const LOCAL_SOURCES = [
    { key: "notes", url: NOTES_URL },
    { key: "daily", url: DAILY_URL },
    { key: "tasks", url: TASKS_URL },
    { key: "study", url: STUDY_URL },
    { key: "tokenUsage", url: TOKEN_URL }
  ];
  const PRIMARY_KEYS = ["notes", "daily", "tasks"];
  let githubScriptPromise = null;

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function fetchJSON(url) {
    return fetch(url, { cache: "no-store" }).then((response) => {
      if (!response.ok) {
        throw new Error("HTTP " + response.status + " " + url);
      }
      return response.json();
    });
  }

  function mockSource() {
    return window.STUDYVAULT_MOCK || null;
  }

  function configuredToken() {
    const github = window.STUDYVAULT_GITHUB;
    if (github && typeof github.getConfig === "function") {
      try {
        const config = github.getConfig();
        return String(config && config.token || "").trim();
      } catch (_) {}
    }
    try {
      const raw = localStorage.getItem("sv.github");
      if (!raw) {
        return "";
      }
      const config = JSON.parse(raw);
      return String(config && config.token || "").trim();
    } catch (_) {
      return "";
    }
  }

  function ensureGithub() {
    if (window.STUDYVAULT_GITHUB) {
      return Promise.resolve(window.STUDYVAULT_GITHUB);
    }
    if (githubScriptPromise) {
      return githubScriptPromise;
    }
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      return Promise.resolve(null);
    }
    githubScriptPromise = new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = GITHUB_SCRIPT;
      script.async = true;
      script.onload = () => resolve(window.STUDYVAULT_GITHUB || null);
      script.onerror = () => resolve(null);
      const parent = document.head || document.documentElement;
      if (parent) {
        parent.appendChild(script);
      } else {
        resolve(null);
      }
    });
    return githubScriptPromise;
  }

  function collectLocal(results) {
    const payloads = {};
    const sources = {};
    LOCAL_SOURCES.forEach((item, index) => {
      const result = results[index];
      const ok = result && result.status === "fulfilled";
      payloads[item.key] = ok ? result.value : null;
      sources[item.key] = ok ? "local" : false;
    });
    return { payloads: payloads, sources: sources };
  }

  function collectGithub(result) {
    const payloads = {};
    const sources = {};
    const remoteSources = result && result.sources || {};
    LOCAL_SOURCES.forEach((item) => {
      const value = result && result[item.key] != null ? result[item.key] : null;
      payloads[item.key] = value;
      sources[item.key] = value != null ? sourceLabel(remoteSources[item.key] || "github") : false;
    });
    return { payloads: payloads, sources: sources };
  }

  function sourceLabel(value) {
    if (!value) {
      return false;
    }
    return typeof value === "string" ? value : "github";
  }

  function hasPrimary(sources) {
    return PRIMARY_KEYS.some((key) => Boolean(sources[key]));
  }

  function loadGithubData() {
    if (!configuredToken()) {
      return Promise.resolve(null);
    }
    return ensureGithub().then((github) => {
      if (!github || typeof github.loadAll !== "function") {
        return null;
      }
      return github.loadAll();
    }).then((result) => result ? collectGithub(result) : null).catch(() => null);
  }

  function studyDaysOf(payload) {
    if (payload && typeof payload === "object" && payload.days &&
        typeof payload.days === "object") {
      return payload.days;
    }
    return {};
  }

  function mergePayloads(primary, secondary) {
    const payloads = {};
    LOCAL_SOURCES.forEach((item) => {
      payloads[item.key] = primary.payloads[item.key] != null
        ? primary.payloads[item.key]
        : secondary.payloads[item.key];
    });
    return payloads;
  }

  function mergeSources(primary, secondary) {
    const sources = {};
    LOCAL_SOURCES.forEach((item) => {
      sources[item.key] = primary.payloads[item.key] != null
        ? primary.sources[item.key]
        : (secondary.sources[item.key] || false);
    });
    return sources;
  }

  function sourceFrom(payloads, sources, key) {
    return payloads[key] != null ? sourceLabel(sources[key]) : false;
  }

  function finalize(payloads, sources, partial) {
    const mock = mockSource();
    if (payloads.tokenUsage == null && mock && mock.tokenUsage) {
      payloads.tokenUsage = mock.tokenUsage;
      sources.tokenUsage = "mock";
    }
    const data = build(
      payloads.notes,
      payloads.daily,
      payloads.tasks,
      payloads.study,
      payloads.tokenUsage
    );
    data.sources = {
      notes: sourceLabel(sources.notes),
      daily: sourceLabel(sources.daily),
      tasks: sourceLabel(sources.tasks),
      study: sourceLabel(sources.study),
      tokenUsage: sourceLabel(sources.tokenUsage)
    };
    data.partial = partial == null
      ? !(data.sources.notes && data.sources.daily && data.sources.tasks)
      : partial;
    return data;
  }

  function mockResult(local, remote) {
    const mock = mockSource() || {};
    const localPayloads = local ? local.payloads : {};
    const localSources = local ? local.sources : {};
    const remotePayloads = remote ? remote.payloads : {};
    const remoteSources = remote ? remote.sources : {};
    const studyPayload = localPayloads.study != null ? localPayloads.study : remotePayloads.study;
    const tokenPayload = localPayloads.tokenUsage != null
      ? localPayloads.tokenUsage
      : remotePayloads.tokenUsage;
    const dashboard = mock.dashboard || {};
    return {
      meta: Object.assign({ noteCount: 0, dateLabel: "", syncTime: "" }, mock.meta || {}),
      noteCategories: Array.isArray(mock.noteCategories) ? mock.noteCategories.slice() : ["全部"],
      dashboard: {
        today: Array.isArray(dashboard.today) ? dashboard.today.slice() : [],
        tomorrow: Array.isArray(dashboard.tomorrow) ? dashboard.tomorrow.slice() : [],
        unsure: Array.isArray(dashboard.unsure) ? dashboard.unsure.slice() : [],
        aiSummary: Array.isArray(dashboard.aiSummary) ? dashboard.aiSummary.slice() : []
      },
      recentUpdates: Array.isArray(mock.recentUpdates) ? mock.recentUpdates.slice() : [],
      notes: Array.isArray(mock.notes) ? mock.notes.slice() : [],
      tasks: Array.isArray(mock.tasks) ? mock.tasks.slice() : [],
      studyDays: studyDaysOf(studyPayload),
      tokenUsage: tokenPayload != null ? tokenPayload : (mock.tokenUsage || null),
      sources: {
        notes: "mock",
        daily: "mock",
        tasks: "mock",
        study: localPayloads.study != null
          ? sourceLabel(localSources.study)
          : sourceFrom(remotePayloads, remoteSources, "study"),
        tokenUsage: tokenPayload != null
          ? (localPayloads.tokenUsage != null
            ? sourceLabel(localSources.tokenUsage)
            : sourceLabel(remoteSources.tokenUsage))
          : (mock.tokenUsage ? "mock" : false)
      },
      partial: true
    };
  }

  function fnv1a(text) {
    const value = String(text);
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash;
  }

  function noteId(path) {
    return "n" + fnv1a(path).toString(16).padStart(8, "0");
  }

  function mmdd(value) {
    const text = String(value || "");
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
      return text.slice(5, 10);
    }
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function hhmm(value) {
    const text = String(value || "");
    const direct = text.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
    if (direct) {
      return direct[1];
    }
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) {
      return pad(date.getHours()) + ":" + pad(date.getMinutes());
    }
    const loose = text.match(/(\d{1,2}):(\d{2})/);
    return loose ? pad(loose[1]) + ":" + loose[2] : "";
  }

  function oneLine(text) {
    return String(text || "").replace(/[\r\n]+/g, " ").trim();
  }

  function mapNotes(payload) {
    const raw = payload && Array.isArray(payload.notes) ? payload.notes : [];
    return raw.map((item) => {
      const path = String(item.path || item.name || "");
      return {
        id: noteId(path),
        title: String(item.name || path),
        category: String(item.cat || "未分类"),
        date: mmdd(item.mtime),
        summary: oneLine(item.snippet),
        content: String(item.content || "")
      };
    });
  }

  function fallbackItems(day, keywords) {
    // 没有标准小标题时，别让看板空着：取其它小节里的非空文字行。
    if (!day || !Array.isArray(day.sections)) {
      return [];
    }
    const skip = keywords.concat(["AI 工作台", "AI工作台"]);
    const items = [];
    day.sections.forEach((section) => {
      const heading = String(section && section.heading || "");
      if (!heading || skip.some((word) => heading.indexOf(word) !== -1)) {
        return;
      }
      String(section.body || "").split("\n").forEach((line) => {
        const text = line.replace(/^\s*(?:[-*•]|\d+[.)、])\s+/, "").replace(/\*\*|__|`/g, "").trim();
        if (text && text.indexOf("|---") === -1 && items.indexOf(text) === -1) {
          items.push(text);
        }
      });
    });
    return items.slice(0, 6);
  }

  function sectionItems(day, keywords) {
    if (!day || !Array.isArray(day.sections)) {
      return [];
    }
    const section = day.sections.find((item) => {
      const heading = String(item && item.heading || "");
      return keywords.some((keyword) => heading.indexOf(keyword) !== -1);
    });
    if (!section) {
      return keywords.some((keyword) => keyword.indexOf("今天") !== -1)
        ? fallbackItems(day, keywords)
        : [];
    }
    const listMarker = /^(?:[-*]\s+|\d+[.)、]\s*|•\s*)/;
    const inlineMarkdown = /(\*\*|__|`)/g;
    return String(section.body || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => listMarker.test(line))
      .map((line) => line.replace(listMarker, "").replace(inlineMarkdown, "").trim())
      .filter(Boolean);
  }

  function agentFromScript(script) {
    const text = String(script || "").toLowerCase();
    if (text.indexOf("note") !== -1) {
      return "note";
    }
    if (text.indexOf("codex") !== -1) {
      return "codex";
    }
    if (text.indexOf("glm") !== -1) {
      return "glm";
    }
    return "";
  }

  function stripAgentPrefix(title) {
    return String(title || "").replace(/^(codex|glm|note):\s*/i, "");
  }

  function statusLabel(status) {
    if (status === "pending" || status === "done") {
      return "待审";
    }
    if (status === "running") {
      return "执行中";
    }
    if (status === "merged") {
      return "已合并";
    }
    if (status === "failed") {
      return "失败";
    }
    return String(status || "");
  }

  function mapTasks(payload) {
    const raw = payload && Array.isArray(payload.tasks) ? payload.tasks : [];
    return raw.map((item) => {
      const rawStatus = String(item.status || "");
      const status = rawStatus === "done" ? "pending" : rawStatus;
      return {
        id: String(item.id || ""),
        status: status,
        statusLabel: statusLabel(status),
        agent: agentFromScript(item.script),
        title: stripAgentPrefix(item.title),
        repo: String(item.repo || ""),
        time: hhmm(item.updated),
        detail: item.hasPatch ? "patch 已存档" : ""
      };
    });
  }

  function build(notesPayload, dailyPayload, tasksPayload, studyPayload, tokenPayload) {
    const notes = mapNotes(notesPayload);
    const daily = dailyPayload && Array.isArray(dailyPayload.daily) ? dailyPayload.daily : [];
    const rawTasks = tasksPayload && Array.isArray(tasksPayload.tasks) ? tasksPayload.tasks : [];
    const tasks = mapTasks(tasksPayload);
    const day = daily[0] || null;

    const categories = [];
    notes.forEach((note) => {
      if (categories.indexOf(note.category) === -1) {
        categories.push(note.category);
      }
    });

    const counts = { review: 0, running: 0, merged: 0 };
    rawTasks.forEach((item) => {
      const status = item && item.status;
      if (status === "pending" || status === "done") {
        counts.review += 1;
      } else if (status === "running") {
        counts.running += 1;
      } else if (status === "merged") {
        counts.merged += 1;
      }
    });

    const generatedAt = (dailyPayload && dailyPayload.generatedAt)
      || (notesPayload && notesPayload.generatedAt)
      || (tasksPayload && tasksPayload.generatedAt)
      || "";

    return {
      meta: {
        noteCount: notes.length,
        dateLabel: day ? String(day.date) : "",
        syncTime: hhmm(generatedAt)
      },
      noteCategories: ["全部"].concat(categories),
      dashboard: {
        today: sectionItems(day, ["今天干了啥", "今天干了什么"]),
        tomorrow: sectionItems(day, ["明天能干啥", "明天能干什么"]),
        unsure: sectionItems(day, ["我没把握"]),
        aiSummary: [
          { value: counts.review, label: "待审" },
          { value: counts.running, label: "执行中" },
          { value: counts.merged, label: "已合并" }
        ]
      },
      recentUpdates: notes.slice(0, 5).map((note) => {
        return { noteId: note.id, title: note.title, meta: note.category + " · " + note.date };
      }),
      notes: notes,
      tasks: tasks,
      studyDays: studyDaysOf(studyPayload),
      tokenUsage: tokenPayload || null
    };
  }

  function load() {
    return Promise.allSettled([
      fetchJSON(NOTES_URL),
      fetchJSON(DAILY_URL),
      fetchJSON(TASKS_URL),
      fetchJSON(STUDY_URL),
      fetchJSON(TOKEN_URL)
    ]).then((results) => {
      const local = collectLocal(results);
      const localComplete = LOCAL_SOURCES.every((item) => Boolean(local.sources[item.key]));
      if (localComplete) {
        return finalize(local.payloads, local.sources);
      }
      return loadGithubData().then((remote) => {
        if (remote) {
          const payloads = mergePayloads(local, remote);
          const sources = mergeSources(local, remote);
          if (hasPrimary(sources)) {
            return finalize(payloads, sources);
          }
        }
        if (hasPrimary(local.sources)) {
          return finalize(local.payloads, local.sources);
        }
        return mockResult(local, remote);
      });
    });
  }

  window.STUDYVAULT_DATA = { load: load };
})();
