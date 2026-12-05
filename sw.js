"use strict";

const CACHE_NAME = "studyvault-shell-v42";
const APP_SHELL = [
  "./",
  "./index.html",
  "./css/tokens.css",
  "./css/app.css",
  "./data/token-usage.json",
  "./js/mock.js",
  "./js/data.js",
  "./js/study.js",
  "./js/app.js",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/capability-map-light.svg",
  "./icons/capability-map-dark.svg"
];

self.addEventListener("install", (event) => {
  // 必须绕过 HTTP 缓存：否则新版本 SW 可能把浏览器里过期的 app.js/index.html
  // 原样抄进新缓存，界面看着版本号变了，实际还在跑旧代码。
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(APP_SHELL.map((url) => (
        fetch(new Request(url, { cache: "reload" })).then((response) => {
          if (!response || response.status !== 200) {
            throw new Error("precache failed: " + url + " " + (response && response.status));
          }
          return cache.put(url, response);
        })
      ))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => {
        if (key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return undefined;
      })))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (url.pathname.includes("/data/")) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request, { ignoreSearch: true })
            .then((cached) => cached || Response.error());
        })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(event.request, { cache: "no-cache" })
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => {
          if (event.request.mode === "navigate") {
            return caches.match("./index.html");
          }
          return cached || Response.error();
        });

      return cached || network;
    })
  );
});
