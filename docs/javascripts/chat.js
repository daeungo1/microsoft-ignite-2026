/* Site agent panel — vanilla JS, no dependencies. Logic: chat-agent.js (window.IgniteChatAgent). */
(function () {
  "use strict";

  var A = window.IgniteChatAgent;
  var G = window.IgniteChatGuide;
  if (!A || !window.fetch || !window.ReadableStream || !window.TextDecoder) return;

  var script = document.currentScript;
  var SITE_ROOT = new URL("..", script && script.src ? script.src : location.href).href;
  var KEYNOTE_URL = new URL("sessions/KEY01-microsoft-ignite-opening-keynote/", SITE_ROOT);
  var K = { auth: "icn-chat-auth", legacyToken: "icn-chat-token", profile: "icn-chat-profile", history: "icn-chat-history", open: "icn-chat-open", model: "icn-chat-model", welcome: "icn-chat-welcome" };
  var HISTORY_LIMIT = 12;
  var homeMount = document.getElementById("icn-chat-home");
  var guidePage = null;
  var guideDraft = null;
  var currentSuggestions = null;
  var automaticallyOpened = false;
  function suggestions() { return document.getElementById("icn-chat-home") ? HOME_SUGGESTIONS : PAGE_SUGGESTIONS; }
  var HOME_SUGGESTIONS = ["키노트의 핵심 의제가 뭐야?", "노트가 정리된 세션은 어떤 게 있어?", "키노트 노트의 GA 섹션 보여 줘", "Security 토픽 Breakout 을 카탈로그에서 보여 줘"];
  var PAGE_SUGGESTIONS = ["이 페이지 내용을 요약해 줘", "지금 보는 섹션 설명해 줘", "이 노트와 관련된 세션을 카탈로그에서 보여 줘"];
  var inline = false;

  // ---------- storage (private mode / disabled storage must not break the page) ----------

  function get(area, key) { try { return window[area].getItem(key); } catch (e) { return null; } }
  function set(area, key, value) { try { window[area].setItem(key, value); } catch (e) { /* ignore */ } }
  function del(area, key) { try { window[area].removeItem(key); } catch (e) { /* ignore */ } }
  function getJson(area, key, fallback) { try { return JSON.parse(get(area, key)) || fallback; } catch (e) { return fallback; } }

  // GitHub sign-in token from device flow. Tab-scoped (sessionStorage) on purpose: nothing outlives the tab.
  del("sessionStorage", K.legacyToken);
  del("localStorage", K.legacyToken);

  function auth() { return getJson("sessionStorage", K.auth, null); }
  function token() { var a = auth(); return (a && a.access) || ""; }
  function saveAuth(a) { set("sessionStorage", K.auth, JSON.stringify(a)); }

  // Every way of dropping the sign-in also drops the conversation: the next account must not see it
  // or send it to its Copilot.
  function forget() {
    del("sessionStorage", K.auth);
    del("sessionStorage", K.profile);
    del("sessionStorage", K.history);
    del("sessionStorage", K.welcome);
    history = [];
    welcome = null;
    guideDraft = null;
    clearFollowups();
  }

  // Pages writes the public endpoint config at build time; a hosted App serves it directly.
  var configReq = null;
  var hostedAgent = null;
  var configReady = false;
  function agentConfig() {
    configReq = configReq || fetch(SITE_ROOT + "agent.json").then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (c) { return c || {}; }, function () { return {}; });
    return configReq;
  }

  function relay() {
    return agentConfig().then(function (c) { return c.relay || ""; });
  }

  // GitHub App tokens expire (8h); refresh a few minutes early through the relay.
  function freshToken() {
    var a = auth();
    if (!a) return Promise.reject(new A.ChatError("auth", "다시 로그인해 주세요."));
    if (!a.expiresAt || Date.now() < a.expiresAt - 5 * 60 * 1000) return Promise.resolve(a.access);
    return relay().then(function (r) { return A.refreshLogin(fetch.bind(window), a, r); })
      .then(function (n) {
        // Signed out or signed in again while refreshing: don't bring the old account back.
        var now = auth();
        if (!now) throw new A.ChatError("auth", "다시 로그인해 주세요.");
        if (now.access !== a.access) return now.access;
        saveAuth(n);
        return n.access;
      });
  }

  var history = getJson("sessionStorage", K.history, []);
  function saveHistory() { set("sessionStorage", K.history, JSON.stringify(history.slice(-HISTORY_LIMIT * 2))); }
  var welcome = get("sessionStorage", K.welcome);
  function finishWelcome(result) {
    welcome = result;
    set("sessionStorage", K.welcome, result);
  }

  // ---------- DOM ----------

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  var fab = el("button", { class: "icn-chat-fab", type: "button", "aria-expanded": "false", "aria-controls": "icn-chat", onclick: function () { toggle(); } }, [
    el("span", { "aria-hidden": "true", text: "💬" }), el("span", { text: "노트에 물어보기" })
  ]);
  var userBox = el("div", { class: "icn-chat__user" });
  var newBtn = el("button", { class: "icn-chat__icon", type: "button", title: "새 대화", "aria-label": "새 대화", text: "↺", onclick: function () { if (hostedAgent) hostedAgent.reset(); else resetChat(); } });
  var closeBtn = el("button", { class: "icn-chat__icon", type: "button", title: "닫기", "aria-label": "닫기", text: "✕", onclick: function () { toggle(false); } });
  var body = el("div", { class: "icn-chat__body", "aria-live": "polite" });
  var guideHost = el("section", { class: "icn-chat-guide", "aria-label": "세션 읽기 가이드", hidden: "" });
  var modelSel = el("select", { class: "icn-chat__model", "aria-label": "모델 선택", onchange: function () { set("localStorage", K.model, modelSel.value); } });
  var input = el("textarea", { class: "icn-chat__input", rows: "2", placeholder: "이 사이트 노트에 대해 물어보세요 (Enter 전송 · Shift+Enter 줄바꿈)", "aria-label": "질문" });
  var sendBtn = el("button", { class: "icn-chat__send", type: "button", text: "보내기", onclick: function () { busy ? stop() : submit(); } });
  var foot = el("footer", { class: "icn-chat__foot" }, [
    el("div", { class: "icn-chat__row" }, [input, sendBtn]),
    el("div", { class: "icn-chat__meta" }, [
      modelSel,
      el("span", { text: "노트만 근거 · 본인 Copilot 사용량 차감" }),
      el("button", { class: "icn-chat__link", type: "button", text: "연결 해제", onclick: function () { disconnect(); } })
    ])
  ]);
  var panel = el("section", { class: "icn-chat", id: "icn-chat", role: "dialog", "aria-label": "노트 Agent", hidden: "" }, [
    el("header", { class: "icn-chat__head" }, [
      el("div", { class: "icn-chat__title" }, [el("strong", { text: "노트 Agent" }), el("span", { text: "Ignite 2026 Session Notes" })]),
      userBox, newBtn, closeBtn
    ]),
    guideHost, body,
    foot
  ]);

  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submit(); }
  });
  input.addEventListener("input", function () { guideDraft = null; });
  panel.addEventListener("keydown", function (e) { if (e.key === "Escape" && !inline) toggle(false); });

  // ---------- state ----------

  var profile = getJson("sessionStorage", K.profile, null);
  var busy = false;
  var controller = null;

  var S = window.IgniteSiteTools || null;
  var ownKnowledge = null;
  function loadKnowledge() {
    if (S) return S.loadKnowledge();
    if (!ownKnowledge) {
      ownKnowledge = Promise.all([
        fetch(SITE_ROOT + "search/search_index.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
        fetch(SITE_ROOT + "catalog/sessions.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
        fetch(SITE_ROOT + "sessions/notes.json").then(function (r) { return r.ok ? r.json() : {}; }, function () { return {}; })
      ]).then(function (d) { return A.buildKnowledge(d[0], d[1], SITE_ROOT, d[2]); }, function (e) {
        ownKnowledge = null;
        throw new A.ChatError("knowledge", "사이트 노트 데이터를 불러오지 못했습니다 (" + e.message + ").");
      });
    }
    return ownKnowledge;
  }

  function toggle(open, focus, remember) {
    if (inline) return;
    var show = open === undefined ? panel.hidden : open;
    panel.hidden = !show;
    fab.setAttribute("aria-expanded", String(show));
    fab.classList.toggle("icn-chat-fab--open", show);
    if (remember !== false) {
      automaticallyOpened = false;
      if (guidePage) guidePage.autoAttempted = true;
      set("sessionStorage", K.open, show ? "1" : "");
    }
    if (show) {
      loadGuide();
      render();
      if (focus !== false) setTimeout(function () {
        if (hostedAgent) hostedAgent.focus();
        else (token() ? input : body.querySelector("button, a") || closeBtn).focus();
      }, 0);
    }
  }

  function render() {
    closeBtn.hidden = inline;
    if (!configReady) {
      foot.hidden = newBtn.hidden = true;
      body.replaceChildren(el("p", { class: "icn-chat__status", text: "노트 Agent를 불러오는 중…" }));
      return;
    }
    if (hostedAgent) {
      foot.hidden = guideHost.hidden = true;
      newBtn.hidden = false;
      panel.classList.remove("icn-chat--empty");
      userBox.textContent = "GenUI";
      hostedAgent.mount();
      return;
    }
    var t = token();
    foot.hidden = !t;
    newBtn.hidden = !t;
    closeBtn.hidden = inline;
    // A running turn owns the message list; moving the panel must not redraw it.
    if (busy) return;
    userBox.textContent = "";
    panel.classList.toggle("icn-chat--empty", !t || !history.length);
    if (!t) return renderSetup();
    if (!profile) return freshToken().then(function (x) { connect(x, false); }, function (e) { forget(); renderSetup(e.message); });
    userBox.appendChild(el("img", { src: profile.avatar, alt: "", width: "20", height: "20" }));
    userBox.appendChild(el("span", { text: profile.login }));
    renderModels();
    renderHistory();
  }

  function renderModels() {
    var saved = get("localStorage", K.model);
    var ids = profile.models.map(function (m) { return m.id; });
    var pick = ids.indexOf(saved) >= 0 ? saved : (ids.filter(function (id) { return /haiku|flash/i.test(id); })[0] || (ids.indexOf("gpt-4o") >= 0 ? "gpt-4o" : ids[0]));
    modelSel.textContent = "";
    profile.models.forEach(function (m) { modelSel.appendChild(el("option", { value: m.id, text: m.name })); });
    modelSel.value = pick;
  }

  var login = null; // AbortController of a running device-flow login

  function setupBox(children) {
    body.textContent = "";
    panel.classList.add("icn-chat--empty");
    if (inline) body.appendChild(el("h2", { class: "icn-chat__hello", text: "Ignite 2026 노트에 무엇이든 물어보세요" }));
    body.appendChild(el("div", { class: "icn-chat__setup" }, children));
  }

  function renderSetup(error) {
    if (login) { login.abort(); login = null; }
    setupBox([
      el("p", { text: "이 사이트에 정리된 노트·카탈로그만 근거로 답하는 Agent 입니다. 모델은 여러분의 GitHub Copilot 을 씁니다." }),
      homeMount ? el("p", { text: "GitHub Copilot과 함께 Ignite 2026의 주요 발표를 더 깊이 살펴보세요!" }) : null,
      el("button", { class: "icn-chat__send icn-chat__login", type: "button", onclick: function () { startLogin(); } }, [el("span", { text: "GitHub 로 로그인" })]),
      el("p", { class: "icn-chat__error", role: "alert", text: error || "" }),
      el("p", { class: "icn-chat__fine", text: "VS Code 처럼 GitHub 에서 코드를 입력해 승인합니다. 토큰을 복사·붙여 넣을 필요가 없고, 로그인은 이 탭을 닫으면 사라집니다. 대화마다 본인 Copilot premium requests 가 차감됩니다." })
    ]);
  }

  function startLogin() {
    login = new AbortController();
    var signal = login.signal;
    setupBox([el("p", { class: "icn-chat__status", text: "GitHub 로그인 코드를 받는 중…" })]);
    var relayUrl = "";
    relay().then(function (r) { relayUrl = r; return A.startDeviceLogin(fetch.bind(window), r); }).then(function (d) {
      var copied = el("span", { class: "icn-chat__fine", text: "" });
      function copy() {
        if (navigator.clipboard) navigator.clipboard.writeText(d.userCode).then(function () { copied.textContent = " 복사됨"; }, function () {});
      }
      var open = el("a", { class: "icn-chat__send icn-chat__login", href: d.uri, target: "_blank", rel: "noopener", text: "GitHub 에서 승인하기 ↗", onclick: copy });
      setupBox([
        el("p", { text: "아래 코드를 GitHub 에 입력하고 승인해 주세요." }),
        el("div", { class: "icn-chat__code" }, [
          el("code", { text: d.userCode }),
          el("button", { type: "button", class: "icn-chat__link", text: "복사", onclick: copy }), copied
        ]),
        open,
        el("p", { class: "icn-chat__status icn-chat__waiting", text: "승인을 기다리는 중…" }),
        el("button", { type: "button", class: "icn-chat__link", text: "취소", onclick: function () { renderSetup(); } })
      ]);
      return A.pollDeviceLogin(fetch.bind(window), d, { relay: relayUrl, signal: signal });
    }).then(function (a) {
      login = null;
      saveAuth(a);
      connect(a.access, true);
    }).catch(function (e) {
      if (e && e.name === "AbortError") return;
      login = null;
      renderSetup((e && e.message) || String(e));
    });
  }

  function connect(t, fresh) {
    body.textContent = "";
    body.appendChild(el("p", { class: "icn-chat__status", text: "GitHub 계정을 확인하는 중…" }));
    Promise.all([A.getUser(fetch.bind(window), t), A.listModels(fetch.bind(window), t)]).then(function (r) {
      if (!r[1].length) throw new A.ChatError("forbidden", "이 계정에서 쓸 수 있는 Copilot 채팅 모델이 없습니다.");
      profile = { login: r[0].login, avatar: r[0].avatar, models: r[1] };
      set("sessionStorage", K.profile, JSON.stringify(profile));
      render();
      input.focus();
    }).catch(function (e) {
      var msg = (e && e.message) || String(e);
      if (!fresh && e && e.kind !== "auth" && e.kind !== "forbidden") {
        // Existing sign-in, transient failure: keep it and offer a retry.
        body.textContent = "";
        body.appendChild(el("p", { class: "icn-chat__error", role: "alert", text: msg }));
        body.appendChild(el("button", { class: "icn-chat__send", type: "button", text: "다시 시도", onclick: function () { connect(t, false); } }));
        return;
      }
      forget();
      profile = null;
      render();
      renderSetup(msg);
    });
  }

  // Bumped by 새 대화 / 연결 해제 so a turn that is still cancelling can't write into the new history.
  var turnId = 0;

  function disconnect() {
    turnId++;
    stop();
    forget();
    profile = null;
    renderHistory();
    render();
  }

  function resetChat() {
    turnId++;
    stop();
    history = [];
    clearFollowups();
    saveHistory();
    renderHistory();
    input.focus();
  }

  // ---------- conversation (CopilotKit-style generative UI) ----------
  // An assistant turn is an ordered list of parts: text, tool cards (tool rendering),
  // components (components as tools) and choices (human-in-the-loop). Parts are stored so
  // the turn can be redrawn after navigating to another page.

  function isExternal(url) { return String(url).indexOf(SITE_ROOT) !== 0; }

  function linkEl(href, text) {
    var a = el("a", { href: href, text: text });
    if (isExternal(href)) { a.target = "_blank"; a.rel = "noopener"; }
    return a;
  }

  var TOOL_LABEL = {
    search_notes: function (a) { return "🔎 노트 검색 · " + (a.query || ""); },
    get_note: function (a) { return "📄 노트 읽기 · " + (a.path || ""); },
    search_catalog: function (a) { return "🗂️ 카탈로그 검색 · " + [a.query, a.type, a.topic, a.has_note ? "노트 있음" : ""].filter(Boolean).join(" · "); },
    get_session: function (a) { return "🎫 세션 정보 · " + (a.code || ""); },
    get_current_page: function () { return "👀 현재 페이지 읽기"; },
    get_site_overview: function () { return "🗺️ 사이트 개요"; },
    open_page: function (a) { return "🧭 페이지 열기 · " + (a.path || "") + (a.anchor ? "#" + a.anchor : ""); },
    highlight_section: function (a) { return "🖍️ 섹션 강조 · " + (a.anchor || ""); },
    filter_catalog: function (a) { return "🗂️ 카탈로그 필터 · " + ["text", "type", "topic", "level", "progress", "media"].map(function (k) { return a[k]; }).filter(Boolean).join(" · "); }
  };

  function toolSummary(name, r) {
    if (!r || r.error) return { status: (r && r.error) || "결과 없음", links: [] };
    if (name === "search_notes") {
      return { status: "섹션 " + r.results.length + "건", links: r.results.slice(0, 5).map(function (x) { return { text: x.note + " › " + x.section, url: x.url }; }) };
    }
    if (name === "get_note") return { status: r.title, links: [{ text: r.title, url: r.url }] };
    if (name === "search_catalog") {
      return {
        status: "세션 " + r.results.length + "건" + (r.total > r.results.length ? " / 전체 " + r.total : ""),
        links: r.results.slice(0, 5).map(function (s) { return { text: s.code + " · " + s.title, url: s.note_url || s.session_page }; })
      };
    }
    if (name === "get_session") return { status: r.code + " · " + r.title, links: [{ text: r.note_url ? "노트 보기" : "세션 페이지", url: r.note_url || r.session_page }] };
    if (r.navigating) return { status: "답을 마친 뒤 이동", links: [{ text: decodeURI(r.navigating.replace(SITE_ROOT, "/")), url: r.navigating }] };
    if (name === "get_site_overview") return { status: "노트 " + (r.notes || []).length + "건 · 세션 " + ((r.catalog || {}).sessions || 0).toLocaleString() + "개", links: (r.notes || []).slice(0, 5).map(function (n) { return { text: n.title, url: n.url }; }) };
    if (name === "filter_catalog" && !r.navigating) return { status: "필터 적용 · " + (r.summary || "").split("·")[0].trim(), links: [] };
    if (r.opened) return { status: "열림 · " + String(r.title || "").split(" - ")[0], links: [{ text: decodeURI(r.opened.replace(SITE_ROOT, "/")), url: r.opened }] };
    if (name === "get_current_page") return { status: r.title + (r.selected_text ? " · 선택한 텍스트 포함" : ""), links: [] };
    if (r.highlighted) return { status: "강조: " + r.heading, links: [] };
    if (r.already_here) return { status: "이미 이 페이지입니다", links: [] };
    return { status: "완료", links: [] };
  }

  // Tool rendering: one compact, expandable card per data tool call.
  function toolCard(p) {
    var label = (TOOL_LABEL[p.name] || function () { return p.name; })(p.args || {});
    var links = p.done ? p.summary.links : [];
    var card = el("details", { class: "icn-tool" + (p.done ? "" : " icn-tool--running") + (links.length ? "" : " icn-tool--flat") }, [
      el("summary", {}, [el("span", { class: "icn-tool__label", text: label }), el("span", { class: "icn-tool__status", text: p.done ? p.summary.status : "실행 중…" })])
    ]);
    if (links.length) card.appendChild(el("ul", {}, links.map(function (l) { return el("li", {}, [linkEl(l.url, l.text)]); })));
    return card;
  }

  // Components as tools: cards filled from the catalog, not from model text.
  function sessionCards(d) {
    var wrap = el("div", { class: "icn-gen" });
    if (d.title) wrap.appendChild(el("p", { class: "icn-gen__title", text: d.title }));
    wrap.appendChild(el("div", { class: "icn-cards" }, d.items.map(function (s) {
      return el("article", { class: "icn-card" + (s.note_url ? " icn-card--note" : "") }, [
        el("div", { class: "icn-card__meta" }, [el("code", { text: s.code }), el("span", { text: s.type || "" }), s.duration_min ? el("span", { text: s.duration_min + "분" }) : null]),
        el("strong", { class: "icn-card__title", text: s.title }),
        s.speakers.length ? el("span", { class: "icn-card__sub", text: s.speakers.join(", ") }) : null,
        s.topics.length ? el("span", { class: "icn-card__sub", text: s.topics.slice(0, 3).join(" · ") }) : null,
        el("div", { class: "icn-card__links" }, [
          s.note_url ? linkEl(s.note_url, "📝 노트 보기") : el("span", { class: "icn-card__nonote", text: "노트 없음" }),
          linkEl(s.session_page, "세션 페이지 ↗"),
          s.video ? linkEl(s.video, "▶ 영상 ↗") : null
        ])
      ]);
    })));
    if (d.missing.length) wrap.appendChild(el("p", { class: "icn-chat__fine", text: "카탈로그에 없는 코드: " + d.missing.join(", ") }));
    return wrap;
  }

  function sourceCards(d) {
    var wrap = el("div", { class: "icn-gen" }, [el("p", { class: "icn-gen__title", text: "📚 근거 노트" })]);
    if (!d.items.length) { wrap.appendChild(el("p", { class: "icn-chat__fine", text: "표시할 노트 섹션을 찾지 못했습니다." })); return wrap; }
    wrap.appendChild(el("div", { class: "icn-sources" }, d.items.map(function (s, i) {
      return el("a", { class: "icn-source", href: s.url }, [
        el("span", { class: "icn-source__n", text: String(i + 1) }),
        el("span", { class: "icn-source__body" }, [el("strong", { text: s.section || s.note }), el("span", { text: s.section ? s.note : s.excerpt })])
      ]);
    })));
    return wrap;
  }

  // Human-in-the-loop: buttons resolve the pending tool call with the user's pick.
  function choiceCard(p, onPick) {
    var row = el("div", { class: "icn-chat__chips" });
    p.args.options.forEach(function (o) {
      var b = el("button", { type: "button", class: "icn-chat__chip" + (p.chosen === o ? " icn-chat__chip--chosen" : ""), text: o });
      if (!onPick) b.disabled = true;
      else b.addEventListener("click", function () {
        [].forEach.call(row.children, function (x) { x.disabled = true; });
        b.classList.add("icn-chat__chip--chosen");
        onPick(o);
      });
      row.appendChild(b);
    });
    return el("div", { class: "icn-gen icn-gen--choice" }, [el("p", { class: "icn-gen__title", text: "🙋 " + p.args.question }), row]);
  }

  function renderPart(p, onPick) {
    if (p.t === "text") {
      var m = el("div", { class: "icn-chat__msg icn-chat__msg--assistant" });
      m.innerHTML = A.renderMarkdown(p.v, SITE_ROOT);
      return m;
    }
    if (p.kind === "tool" || p.kind === "page") return toolCard(p);
    if (p.kind === "interactive") return choiceCard(p, onPick);
    if (!p.done) return el("div", { class: "icn-gen icn-gen--loading", text: "화면을 준비하는 중…" });
    return p.name === "show_sessions" ? sessionCards(p.data) : sourceCards(p.data);
  }

  function Turn(saved) {
    var root = el("div", { class: "icn-chat__turn" });
    var pending = el("div", { class: "icn-chat__pending", text: "답변을 준비하는 중…" });
    var parts = saved || [];
    var nodes = [];
    body.appendChild(root);
    function draw(i, onPick) {
      var node = renderPart(parts[i], onPick);
      if (nodes[i]) root.replaceChild(node, nodes[i]);
      else root.appendChild(node);
      nodes[i] = node;
      if (pending.parentNode) root.appendChild(pending);
    }
    function find(id) { for (var i = 0; i < parts.length; i++) if (parts[i].id === id) return i; return -1; }
    parts.forEach(function (_, i) { draw(i); });
    return {
      parts: parts,
      wait: function (on) { if (on) root.appendChild(pending); else if (pending.parentNode) root.removeChild(pending); },
      text: function (d) {
        var last = parts[parts.length - 1];
        if (!last || last.t !== "text") { parts.push({ t: "text", v: "" }); last = parts[parts.length - 1]; }
        last.v += d;
        var i = parts.length - 1;
        if (nodes[i]) nodes[i].innerHTML = A.renderMarkdown(last.v, SITE_ROOT);
        else draw(i);
      },
      start: function (ev) { parts.push({ t: "ui", id: ev.id, name: ev.name, args: ev.args, kind: ev.kind, done: false }); draw(parts.length - 1); },
      end: function (ev) {
        var i = find(ev.id);
        var p = parts[i];
        p.done = true;
        if (p.kind === "tool" || p.kind === "page") p.summary = toolSummary(ev.name, ev.result);
        else if (p.kind === "render") p.data = ev.result;
        else p.chosen = ev.result && ev.result.chosen;
        draw(i);
      },
      ask: function (ev, resolve) { draw(find(ev.id), function (o) { resolve({ chosen: o }); }); },
      followups: function (card) { root.appendChild(card); },
      settle: function () {
        parts.forEach(function (p, i) {
          if (p.t !== "ui" || p.done) return;
          p.done = true;
          p.summary = { status: "중지됨", links: [] };
          p.data = { title: "", items: [], missing: [] };
          draw(i);
        });
      },
      navigate: function (url) {
        var cancelled = false;
        var label = decodeURI(url.replace(SITE_ROOT, "/"));
        var cancel = el("button", { type: "button", class: "icn-chat__link", text: "취소" });
        var card = el("div", { class: "icn-nav" }, [el("span", { text: "🧭 " }), linkEl(url, label), el("span", { text: " 로 이동합니다…" }), cancel]);
        cancel.addEventListener("click", function () { cancelled = true; card.lastChild.remove(); card.appendChild(el("span", { class: "icn-chat__fine", text: " · 취소됨" })); });
        root.appendChild(card);
        setTimeout(function () {
          if (cancelled) return;
          set("sessionStorage", K.open, "1");
          if (S) S.navigateNow(url); else location.href = url;
        }, 1600);
      },
      note: function (cls, msg) { root.appendChild(el(cls === "error" ? "div" : "p", { class: cls === "error" ? "icn-chat__msg icn-chat__msg--error" : "icn-chat__fine", text: msg })); }
    };
  }

  function renderWelcome() {
    if (welcome === "declined") {
      body.appendChild(el("p", { class: "icn-chat__status", text: "궁금한 점이 있으면 언제든 물어봐 주세요!" }));
      return;
    }
    body.appendChild(el("div", { class: "icn-gen icn-gen--choice" }, [
      el("p", { class: "icn-gen__title", text: "안녕하세요! caldova-kr에 오신 것을 환영해요. Microsoft Ignite 2026의 주요 발표와 세션을 함께 살펴볼 수 있어요. 오프닝 키노트부터 볼까요?" }),
      el("div", { class: "icn-chat__chips" }, [
        el("a", { class: "icn-chat__chip", href: KEYNOTE_URL.href, text: "예, 키노트 보기", onclick: function () {
          finishWelcome("done");
          automaticallyOpened = false;
          set("sessionStorage", K.open, "1");
        } }),
        el("button", { class: "icn-chat__chip", type: "button", text: "아니요, 괜찮아요", onclick: function () {
          finishWelcome("declined");
          renderHistory();
          input.focus();
        } })
      ])
    ]));
  }

  function pageArticle() { return document.querySelector("article.md-content__inner"); }

  function isCurrentGuidePage(page) {
    var identity = G && G.pageIdentity(SITE_ROOT, location.href);
    return !!(page && page === guidePage && identity && identity.path === page.identity.path && page.article === pageArticle());
  }

  function captureGuidePage() {
    var identity = G && G.pageIdentity(SITE_ROOT, location.href);
    var article = identity && pageArticle();
    if (!article) { guidePage = null; return; }
    if (guidePage && isCurrentGuidePage(guidePage)) return;
    var previous = guidePage && guidePage.identity.path === identity.path ? guidePage : null;
    guidePage = { identity: identity, article: article, headingNodes: new Map(), guide: null, request: null };
    Array.prototype.forEach.call(article.querySelectorAll("h2[id], h3[id], h4[id], h5[id], h6[id]"), function (node) {
      guidePage.headingNodes.set(node.id, node);
    });
    if (previous) {
      guidePage.topic = previous.topic;
      guidePage.target = guidePage.headingNodes.has(previous.target) ? previous.target : "";
      guidePage.autoAttempted = previous.autoAttempted;
    }
  }

  function resolveGuide(k, page) {
    return G.build(k, page.identity, Array.from(page.headingNodes.values()).filter(function (node) {
      return page.article.contains(node);
    }).map(function (node) {
      return { id: node.id, level: Number(node.tagName.slice(1)) };
    }));
  }

  function loadGuide() {
    if (hostedAgent) return;
    var page = guidePage;
    if (!page || page.request) return;
    page.request = loadKnowledge().then(function (k) {
      if (!isCurrentGuidePage(page)) return;
      page.guide = resolveGuide(k, page);
      renderGuide();
      if (page.guide && !page.autoAttempted && panel.hidden && G.autoOpen(page.identity) && token()) {
        page.autoAttempted = true;
        automaticallyOpened = true;
        toggle(true, false, false);
      }
    }, function () { page.request = null; });
  }

  function draftGuideQuestion(page, question, status, anchor, topic) {
    if (busy || !isCurrentGuidePage(page)) return;
    if (input.value && input.value !== question && (!guideDraft || input.value !== guideDraft.text)) {
      status.textContent = "작성 중인 질문을 먼저 보내거나 지워 주세요.";
      input.focus({ preventScroll: true });
      return;
    }
    input.value = question;
    guideDraft = { page: page, text: question, anchor: anchor, topic: topic };
    status.textContent = token() ? "" : "로그인하면 이 질문을 보낼 수 있어요.";
    if (token() && profile) input.focus({ preventScroll: true });
  }

  function renderGuide() {
    if (hostedAgent) return;
    var page = guidePage;
    var guide = page && page.guide;
    guideHost.textContent = "";
    guideHost.hidden = !guide;
    var examples = body.querySelector(".icn-chat__examples");
    if (examples) examples.hidden = !!guide;
    if (!guide) return;
    guideHost.dataset.note = page.identity.code;
    var row = el("div", { class: "icn-chat__chips" });
    var starter = el("div", { class: "icn-chat-guide__starter" });
    var topicStatus = el("p", { class: "icn-chat__fine", role: "status" });

    function select(topic, target) {
      page.topic = topic.id;
      page.target = target || "";
      Array.prototype.forEach.call(row.children, function (button) {
        button.setAttribute("aria-pressed", String(button.dataset.topic === topic.id));
      });
      starter.textContent = "";
      starter.appendChild(el("details", { class: "icn-chat__fine" }, [
        el("summary", { text: topic.items.length > 1 ? "발표·사례별로 보기" : "본문에서 보기" }),
        el("div", { class: "icn-chat__chips" }, topic.items.map(function (id) {
          var item = guide.candidates.find(function (c) { return c.id === id; });
          return el("button", { type: "button", class: "icn-chat__chip", "aria-pressed": String(id === target), text: item.label,
            onclick: function () { select(topic, id); moveTo(id); }
          });
        }))
      ]));
      starter.querySelector("details").open = !!target;
      var c = guide.candidates.find(function (item) { return item.id === target; });
      if (!c) return;
      var status = el("p", { class: "icn-chat__fine", role: "status" });
      starter.appendChild(el("p", { class: "icn-chat__fine", text: c.summary }));
      var related = c.next && c.next.length ? G.available(guide, [], c.id).slice(0, 1) : [];
      starter.appendChild(el("div", { class: "icn-chat__chips" }, [c].concat(related).map(function (item) {
        return el("button", { type: "button", class: "icn-chat__chip", text: item.question,
          onclick: function () { draftGuideQuestion(page, item.question, status, item.id); }
        });
      })));
      starter.appendChild(status);
    }

    function moveTo(target) {
      if (!isCurrentGuidePage(page) || !page.headingNodes.has(target)) return;
      location.hash = encodeURIComponent(target);
    }

    guide.topics.forEach(function (topic) {
      row.appendChild(el("button", {
        type: "button", class: "icn-chat__chip", "aria-pressed": "false", "data-topic": topic.id, text: topic.label,
        onclick: function () {
          select(topic, "");
          draftGuideQuestion(page, topic.question, topicStatus,
            topic.items.length === 1 ? topic.items[0] : "", topic.items.length > 1 ? topic.id : "");
        }
      }));
    });
    if (guide.intro) guideHost.appendChild(el("p", { class: "icn-chat__fine", text: guide.intro }));
    guideHost.appendChild(el("p", { class: "icn-gen__title", text: guide.title }));
    guideHost.appendChild(row);
    guideHost.appendChild(topicStatus);
    guideHost.appendChild(starter);
    var topic = guide.topics.find(function (item) { return item.id === page.topic; });
    if (topic) select(topic, page.target);
  }

  function clearFollowups() {
    currentSuggestions = null;
    var card = body.querySelector(".icn-chat-followups");
    if (card) card.remove();
  }

  function showFollowups(turn, record) {
    var state = currentSuggestions;
    if (!state || record !== state.record || !isCurrentGuidePage(state.page)) return;
    var status = el("p", { class: "icn-chat__fine", role: "status" });
    var chips = state.ids.filter(function (id) {
      return state.page.article.contains(state.page.headingNodes.get(id));
    }).map(function (id) {
      var c = state.guide.candidates.find(function (item) { return item.id === id; });
      return el("button", { class: "icn-chat__chip", type: "button", "data-candidate": id, text: c.question,
        onclick: function () { draftGuideQuestion(state.page, c.question, status, c.id); } });
    });
    if (!chips.length) return;
    turn.followups(el("div", { class: "icn-gen icn-chat-followups", role: "group", "aria-label": "이어서 물어보기" }, [
      el("p", { class: "icn-gen__title", text: "이어서 물어보기" }),
      el("div", { class: "icn-chat__chips" }, chips), status
    ]));
  }

  function renderHistory() {
    body.textContent = "";
    panel.classList.toggle("icn-chat--empty", !history.length);
    if (!history.length) {
      if (homeMount && token() && profile && welcome !== "done") {
        renderWelcome();
        return;
      }
      var heading = inline ? el("h2", { class: "icn-chat__hello", text: "Ignite 2026 노트에 무엇이든 물어보세요" }) : null;
      var note = inline ? "이 사이트에 정리된 노트·카탈로그만 근거로 답합니다." : "예를 들어 이렇게 물어보세요.";
      var examples = el("div", { class: "icn-chat__examples" }, [
        heading, el("p", { class: "icn-chat__status", text: note }),
        el("div", { class: "icn-chat__chips" }, suggestions().map(function (s) {
          return el("button", { type: "button", class: "icn-chat__chip", text: s, onclick: function () { input.value = s; submit(); } });
        }))
      ]);
      examples.hidden = !!(guidePage && guidePage.guide);
      body.appendChild(examples);
      return;
    }
    history.forEach(function (m) {
      if (m.role === "user") body.appendChild(el("div", { class: "icn-chat__msg icn-chat__msg--user", text: m.content }));
      else showFollowups(Turn(m.parts || [{ t: "text", v: m.content }]), m);
    });
    scroll();
  }

  function scroll() { body.scrollTop = body.scrollHeight; }

  function setBusy(on) {
    busy = on;
    sendBtn.textContent = on ? "중지" : "보내기";
    input.disabled = on;
    modelSel.disabled = on;
  }

  function stop() { if (controller) controller.abort(); }

  function recentHistory() {
    var h = history.slice(-HISTORY_LIMIT).map(function (m) { return { role: m.role, content: m.content }; });
    while (h.length && h[0].role !== "user") h.shift();
    return h;
  }

  function textOf(parts) {
    return parts.filter(function (p) { return p.t === "text"; }).map(function (p) { return p.v; }).join("\n\n");
  }

  // What the cards showed, so a follow-up ("the first one?") still has it. Only the model sees this;
  // the screen redraws from parts.
  function contextOf(parts) {
    return parts.filter(function (p) { return p.t === "ui" && p.data && p.data.items && p.data.items.length; }).map(function (p) {
      if (p.name === "show_sessions") return "[화면에 보여 준 세션: " + p.data.items.map(function (i) { return i.code + " " + i.title; }).join(" · ") + "]";
      if (p.name === "show_sources") return "[출처: " + p.data.items.map(function (i) { return i.note + (i.section ? " › " + i.section : "") + " " + i.url; }).join(" · ") + "]";
      return "";
    }).filter(Boolean).join("\n");
  }

  function memoryOf(text, parts) {
    return [text, contextOf(parts)].filter(Boolean).join("\n\n");
  }

  function submit() {
    var text = input.value.trim();
    var t = token();
    if (!text || busy || !t || !profile) return;
    if (homeMount && welcome !== "done") finishWelcome("done");
    clearFollowups();
    if (!history.length) body.textContent = "";
    panel.classList.remove("icn-chat--empty");
    var page = isCurrentGuidePage(guidePage) ? guidePage : null;
    var draft = guideDraft && guideDraft.page === page && guideDraft.text === text ? guideDraft : null;
    var anchor = draft && draft.anchor;
    input.value = "";
    guideDraft = null;
    var target = anchor || (page && page.target);
    var turnPage = { title: document.title, url: location.href.split("#")[0] };
    history.push({ role: "user", content: text, guidePath: page && page.identity.path });
    saveHistory();
    body.appendChild(el("div", { class: "icn-chat__msg icn-chat__msg--user", text: text }));
    var turn = Turn([]);
    var pendingNav = null;
    var id = ++turnId;
    function current() { return id === turnId; }
    turn.wait(true);
    controller = new AbortController();
    var signal = controller.signal;
    var turnGuide = null;
    setBusy(true);
    scroll();
    Promise.all([loadKnowledge(), freshToken()]).then(function (ready) {
      if (signal.aborted) throw new DOMException("중지됨", "AbortError");
      var k = ready[0];
      turnGuide = page && resolveGuide(k, page);
      return A.runAgent({
        fetchImpl: fetch.bind(window), token: ready[1], model: modelSel.value, knowledge: k,
        history: recentHistory(), signal: signal, page: turnPage,
        guide: turnGuide ? {
          guide: turnGuide, target: target, anchor: anchor,
          topic: draft && turnGuide.topics.find(function (topic) { return topic.id === draft.topic; }),
          questions: history.filter(function (m) {
            return m.role === "user" && m.guidePath === turnGuide.path;
          }).map(function (m) { return { text: m.content }; })
        } : null,
        onText: function (d) { turn.text(d); scroll(); },
        onToolStart: function (ev) { turn.start(ev); scroll(); },
        onToolEnd: function (ev) { turn.end(ev); scroll(); },
        extraTools: S ? S.forChat(function (url) { pendingNav = url; }) : null,
        onInteract: function (ev) {
          return new Promise(function (resolve, reject) {
            var stopped = function () { reject(new DOMException("중지됨", "AbortError")); };
            if (ev.signal && ev.signal.aborted) return stopped();
            if (ev.signal) ev.signal.addEventListener("abort", stopped, { once: true });
            turn.ask(ev, resolve);
            scroll();
          });
        }
      });
    }).then(function (r) {
      if (!current()) return;
      if (signal.aborted) throw new DOMException("중지됨", "AbortError");
      if (!turn.parts.length) turn.text("(빈 응답)");
      var record = { role: "assistant", content: memoryOf(r.text || textOf(turn.parts) || "(빈 응답)", turn.parts), parts: turn.parts };
      history.push(record);
      if (!pendingNav && isCurrentGuidePage(page) && r.followups && r.followups.length) {
        currentSuggestions = { page: page, record: record, guide: turnGuide, ids: r.followups };
        showFollowups(turn, record);
      }
      if (pendingNav) { saveHistory(); turn.navigate(pendingNav); }
    }).catch(function (e) {
      turn.settle();
      if (!current()) return;
      if (e && e.name === "AbortError") {
        if (turn.parts.length) history.push({ role: "assistant", content: memoryOf((textOf(turn.parts) || "(응답 없음)") + "\n\n(중지됨)", turn.parts), parts: turn.parts });
        else history.pop();
        turn.note("fine", "중지했습니다.");
        return;
      }
      history.pop();
      turn.note("error", (e && e.message) || String(e));
      if (e && e.kind === "auth") { forget(); profile = null; setTimeout(render, 2500); }
    }).then(function () {
      turn.wait(false);
      if (current()) saveHistory();
      controller = null;
      setBusy(false);
      // 연결 해제 during a turn: render() skipped the login screen while busy.
      if (!current() && !token()) { render(); return; }
      scroll();
      if (!panel.hidden) input.focus();
    });
  }

  // ---------- home page: landing (floating panel) or ChatGPT-style chat view ----------

  // The notes landing starts with the floating chat closed; the inline view is opt-in.
  var HOME_MODE = "icn-home-view";
  del("localStorage", HOME_MODE);
  var modeButtons = {};

  function applyHomeMode(mode, stage, byUser) {
    inline = mode === "chat";
    automaticallyOpened = false;
    set("sessionStorage", HOME_MODE, mode);
    document.body.classList.toggle("icn-home--chat", inline);
    panel.classList.toggle("icn-chat--inline", inline);
    Object.keys(modeButtons).forEach(function (m) { modeButtons[m].setAttribute("aria-pressed", String(m === mode)); });
    if (inline) {
      stage.appendChild(panel);
      panel.hidden = false;
      panel.setAttribute("role", "region");
      fab.hidden = true;
    } else {
      document.body.appendChild(panel);
      panel.setAttribute("role", "dialog");
      fab.hidden = false;
      // Switching views by hand starts with the floating panel closed.
      if (byUser) set("sessionStorage", K.open, "");
      var open = get("sessionStorage", K.open);
      panel.hidden = !open;
      fab.setAttribute("aria-expanded", String(!panel.hidden));
      fab.classList.toggle("icn-chat-fab--open", !panel.hidden);
    }
    render();
    // site.js re-arms its scroll reveal, so the landing blocks fade up again when they come back.
    document.dispatchEvent(new CustomEvent("icn:homeview"));
  }

  function mountHome() {
    var stage = el("div", { class: "icn-home-stage" });
    var sw = el("div", { class: "icn-home-switch", role: "group", "aria-label": "메인 화면 보기 방식" }, [
      ["landing", "📰 소개 화면"], ["chat", "💬 대화 화면"]
    ].map(function (o) {
      return (modeButtons[o[0]] = el("button", { type: "button", "aria-pressed": "false", text: o[1], onclick: function () {
        var go = function () {
          // The transition runs this a frame later; the page may have been swapped out by then.
          if (!stage.isConnected) return;
          applyHomeMode(o[0], stage, true);
          if (o[0] === "chat" && hostedAgent) hostedAgent.focus();
          else if (o[0] === "chat" && token()) input.focus();
        };
        // Cross-fade the two views where the browser can; otherwise switch at once.
        var animated = inline !== (o[0] === "chat") && document.startViewTransition &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (animated) document.startViewTransition(go); else go();
      } }));
    }));
    homeMount.appendChild(sw);
    homeMount.appendChild(stage);
    var asked = new URLSearchParams(location.search).get("view");
    var mode = asked === "chat" || asked === "landing" ? asked : (get("sessionStorage", HOME_MODE) || "landing");
    applyHomeMode(mode, stage);
  }

  // Instant navigation swaps the page content but keeps <body>, so the panel (and a running
  // agent turn) survives. Re-place it whenever a new page arrives.
  function onPage() {
    var wasHome = !!homeMount;
    var oldGuidePage = guidePage;
    homeMount = document.getElementById("icn-chat-home");
    captureGuidePage();
    var samePath = oldGuidePage && guidePage && oldGuidePage.identity.path === guidePage.identity.path;
    if (guideDraft && guideDraft.page !== guidePage) {
      if (samePath && guideDraft.page === oldGuidePage && (!guideDraft.anchor || guidePage.headingNodes.has(guideDraft.anchor))) {
        guideDraft.page = guidePage;
      } else {
        if (input.value === guideDraft.text) input.value = "";
        guideDraft = null;
      }
    }
    if (oldGuidePage !== guidePage || (wasHome && !homeMount)) {
      clearFollowups();
      renderGuide();
      if (automaticallyOpened && !samePath) {
        automaticallyOpened = false;
        toggle(false, false, false);
      }
    }
    if (homeMount) {
      if (!homeMount.firstChild) mountHome();
      return;
    }
    document.body.classList.remove("icn-home--chat");
    if (inline || !panel.parentNode || panel.parentNode !== document.body) {
      var wasInline = inline;
      inline = false;
      panel.classList.remove("icn-chat--inline");
      panel.setAttribute("role", "dialog");
      document.body.appendChild(panel);
      fab.hidden = false;
      if (wasInline) { panel.hidden = true; toggle(true, !(G && G.autoOpen(guidePage && guidePage.identity))); }
      else render();
    } else if (wasHome && !history.length && token() && profile && !panel.hidden) {
      render();
    }
    if (!panel.hidden || (token() && G && G.autoOpen(guidePage && guidePage.identity))) loadGuide();
  }

  // Other scripts hand over a question (site.js: a note's Related sessions). It is only filled in:
  // sending it is the reader's call, since the answer spends their Copilot requests.
  window.IgniteChat = { ask: function (text) {
    toggle(true);
    agentConfig().then(function () {
      if (hostedAgent) { hostedAgent.ask(text); return; }
      guideDraft = null;
      input.value = text;
      if (token()) input.focus();
    });
  } };
  document.dispatchEvent(new CustomEvent("icn:chatready"));   // site.js may have rendered before this script ran

  agentConfig().then(function (config) {
    if (window.IgniteGenui && Array.isArray(config.genui && config.genui.models) && config.genui.models.length) {
      hostedAgent = window.IgniteGenui.create(config.genui, body, SITE_ROOT, SITE_ROOT);
    } else if (window.IgniteGenui && config.hosted) {
      try {
        var apiRoot = new URL(config.hosted);
        if (apiRoot.protocol !== "https:" || apiRoot.username || apiRoot.password ||
            apiRoot.pathname !== "/" || apiRoot.search || apiRoot.hash) throw new Error("Invalid hosted Agent address");
        fetch(new URL("agent.json", apiRoot), { credentials: "omit" }).then(function (response) {
          if (!response.ok) throw new Error("Hosted Agent settings could not be loaded");
          return response.json();
        }).then(function (data) {
          if (!Array.isArray(data.genui?.models) || !data.genui.models.length || data.genui.sample) {
            throw new Error("Hosted Agent is not available");
          }
          hostedAgent = window.IgniteGenui.create(data.genui, body, SITE_ROOT, apiRoot);
        }).catch(function (error) {
          console.error(error.message);
          hostedAgent = {
            mount: function () { body.replaceChildren(el("p", { class: "icn-chat__error", role: "alert", text: "Azure 노트 Agent에 연결하지 못했습니다. 새로고침해 다시 시도해 주세요." })); },
            focus: function () {}, ask: function () {}, reset: function () {}
          };
        }).finally(function () { configReady = true; if (!panel.hidden) render(); });
        return;
      } catch (error) {
        console.error(error.message);
      }
    }
    configReady = true;
    if (!panel.hidden) render();
  });
  document.body.appendChild(fab);
  document.body.appendChild(panel);
  captureGuidePage();
  if (homeMount) mountHome();
  else if (get("sessionStorage", K.open)) toggle(true);
  else if (token() && G && G.autoOpen(guidePage && guidePage.identity)) loadGuide();
  if (window.document$ && typeof window.document$.subscribe === "function") window.document$.subscribe(onPage);
})();
