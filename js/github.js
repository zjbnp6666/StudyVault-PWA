(function () {
  "use strict";

  const CONFIG_KEY = "sv.github";
  const CACHE_PREFIX = "sv.gh.cache.";
  const DEFAULT_REPO = "zjbnp6666/studyvault-data";
  const DEFAULT_NOTE_REPO = "zjbnp6666/bao-study";
  const API_ROOT = "https://api.github.com/repos/";

  const FILES = [
    { key: "notes", path: "data/notes.json" },
    { key: "daily", path: "data/daily.json" },
    { key: "tasks", path: "data/tasks.json" },
    { key: "study", path: "data/study.json" },
    { key: "tokenUsage", path: "data/token-usage.json" }
  ];

  function normalizeConfig(config) {
    const source = config && typeof config === "object" ? config : {};
    const token = typeof source.token === "string" ? source.token.trim() : "";
    const rawRepo = typeof source.repo === "string" ? source.repo.trim() : "";
    const repo = rawRepo.replace(/^\/+|\/+$/g, "");
    const rawNoteRepo = typeof source.noteRepo === "string" ? source.noteRepo.trim() : "";
    const noteRepo = rawNoteRepo.replace(/^\/+|\/+$/g, "");
    return {
      token: token,
      repo: repo || DEFAULT_REPO,
      noteRepo: noteRepo || DEFAULT_NOTE_REPO,
      write: source.write === true
    };
  }

  function getConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) {
        return normalizeConfig(null);
      }
      return normalizeConfig(JSON.parse(raw));
    } catch (_) {
      return normalizeConfig(null);
    }
  }

  function setConfig(config) {
    const next = normalizeConfig(config);
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  function cleanPath(path) {
    return String(path || "").replace(/^\/+/, "").replace(/^\.\//, "");
  }

  function cleanRepo(repo) {
    const value = String(repo || "").trim().replace(/^\/+|\/+$/g, "");
    return value || getConfig().repo || DEFAULT_REPO;
  }

  function encodePath(path) {
    return cleanPath(path).split("/").filter(Boolean).map(encodeURIComponent).join("/");
  }

  function apiUrl(repo, path) {
    return API_ROOT + repo + "/contents/" + encodePath(path) + "?ref=main";
  }

  function writeApiUrl(repo, path) {
    return API_ROOT + repo + "/contents/" + encodePath(path);
  }

  function parseContent(text) {
    if (typeof text !== "string") {
      return text;
    }
    try {
      return JSON.parse(text);
    } catch (_) {
      return text;
    }
  }

  function readCache(path) {
    try {
      return localStorage.getItem(CACHE_PREFIX + path);
    } catch (_) {
      return null;
    }
  }

  function writeCache(path, text) {
    try {
      localStorage.setItem(CACHE_PREFIX + path, text);
    } catch (_) {}
  }

  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(String(text == null ? "" : text));
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUtf8(value) {
    const binary = atob(String(value || "").replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  }

  function responseText(response) {
    if (typeof response.text === "function") {
      return response.text();
    }
    if (typeof response.json === "function") {
      return response.json().then((value) => {
        return typeof value === "string" ? value : JSON.stringify(value);
      });
    }
    return Promise.reject(new Error("invalid response"));
  }

  function httpError(response, path) {
    const status = response ? response.status : 0;
    const error = new Error("HTTP " + (status || "error") + " " + path);
    error.status = status;
    return error;
  }

  function readFileMetaIn(repo, path) {
    const key = cleanPath(path);
    const targetRepo = cleanRepo(repo);
    const config = getConfig();
    if (!config.token) {
      return Promise.reject(new Error("缺少 GitHub token"));
    }
    return fetch(apiUrl(targetRepo, key), {
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + config.token,
        Accept: "application/vnd.github+json"
      }
    }).then((response) => {
      if (response && response.status === 404) {
        return { sha: null, text: null };
      }
      if (!response || !response.ok) {
        throw httpError(response, key);
      }
      return response.json().then((data) => {
        const content = data && typeof data.content === "string" ? data.content : "";
        return {
          sha: data && data.sha ? data.sha : null,
          text: content ? base64ToUtf8(content) : ""
        };
      });
    });
  }

  function readFileMeta(path) {
    return readFileMetaIn(getConfig().repo, path);
  }

  function putFileIn(repo, path, text, message, sha) {
    const key = cleanPath(path);
    const targetRepo = cleanRepo(repo);
    const config = getConfig();
    if (!config.token) {
      return Promise.reject(new Error("缺少 GitHub token"));
    }
    const body = {
      message: String(message || "update " + key),
      content: utf8ToBase64(text)
    };
    if (sha) {
      body.sha = sha;
    }
    return fetch(writeApiUrl(targetRepo, key), {
      method: "PUT",
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + config.token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }).then((response) => {
      if (response && response.ok) {
        return response;
      }
      return responseText(response)
        .catch(() => "")
        .then((raw) => {
          const error = httpError(response, key);
          let detail = "";
          try {
            const parsed = JSON.parse(raw);
            detail = parsed && parsed.message ? String(parsed.message) : "";
          } catch (_) {
            detail = String(raw || "").trim();
          }
          error.detail = detail;
          if (detail) {
            error.message += " · " + detail;
          }
          throw error;
        });
    });
  }

  function putFile(path, text, message, sha) {
    return putFileIn(getConfig().repo, path, text, message, sha);
  }

  function isConflictError(error) {
    if (!error) {
      return false;
    }
    if (error.status === 409) {
      return true;
    }
    return error.status === 422 && /sha|conflict|does not match/i.test(
      String(error.detail || "") + " " + String(error.message || "")
    );
  }

  function readFileResultIn(repo, path, cacheKey) {
    const key = cleanPath(path);
    const targetRepo = cleanRepo(repo);
    const storedKey = cacheKey || targetRepo + "/" + key;
    const config = getConfig();
    if (!config.token) {
      return Promise.reject(new Error("缺少 GitHub token"));
    }
    return fetch(apiUrl(targetRepo, key), {
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + config.token,
        Accept: "application/vnd.github.raw"
      }
    }).then((response) => {
      if (!response || !response.ok) {
        throw new Error("HTTP " + (response ? response.status : "error") + " " + key);
      }
      return responseText(response);
    }).then((text) => {
      writeCache(storedKey, text);
      return { value: parseContent(text), source: "github" };
    }).catch((error) => {
      const cached = readCache(storedKey);
      if (cached == null) {
        throw error;
      }
      return { value: parseContent(cached), source: "cache" };
    });
  }

  function readFileResult(path) {
    return readFileResultIn(getConfig().repo, path, cleanPath(path));
  }

  function readFile(path) {
    return readFileResult(path).then((result) => result.value);
  }

  function readFileIn(repo, path) {
    return readFileResultIn(repo, path).then((result) => result.value);
  }

  function writeFileCore(repo, path, text, message, mergeText, cacheKey) {
    const key = cleanPath(path);
    const targetRepo = cleanRepo(repo);
    const storedKey = cacheKey || targetRepo + "/" + key;
    const proposed = String(text == null ? "" : text);
    return readFileMetaIn(targetRepo, key).then((meta) => {
      return putFileIn(targetRepo, key, proposed, message, meta.sha).then(() => proposed).catch((error) => {
        if (!isConflictError(error)) {
          throw error;
        }
        return readFileMetaIn(targetRepo, key).then((fresh) => {
          const merged = typeof mergeText === "function"
            ? mergeText(fresh.text, proposed)
            : proposed;
          const nextText = String(merged == null ? proposed : merged);
          return putFileIn(targetRepo, key, nextText, message, fresh.sha).then(() => nextText);
        });
      });
    }).then((savedText) => {
      writeCache(storedKey, savedText);
      return { value: parseContent(savedText), source: "github" };
    });
  }

  function writeFile(path, text, message, mergeText) {
    return writeFileCore(getConfig().repo, path, text, message, mergeText, cleanPath(path));
  }

  function writeFileIn(repo, path, text, message, mergeText) {
    return writeFileCore(repo, path, text, message, mergeText);
  }

  function loadAll() {
    return Promise.all(FILES.map((file) => {
      return readFileResult(file.path)
        .then((result) => ({ key: file.key, result: result }))
        .catch(() => ({ key: file.key, result: null }));
    })).then((results) => {
      const data = {
        notes: null,
        daily: null,
        tasks: null,
        study: null,
        tokenUsage: null,
        sources: {}
      };
      results.forEach((entry) => {
        data[entry.key] = entry.result ? entry.result.value : null;
        data.sources[entry.key] = entry.result ? entry.result.source : false;
      });
      return data;
    });
  }

  window.STUDYVAULT_GITHUB = {
    getConfig: getConfig,
    setConfig: setConfig,
    readFile: readFile,
    readFileIn: readFileIn,
    writeFile: writeFile,
    writeFileIn: writeFileIn,
    loadAll: loadAll
  };
})();
