/* Hosted Notes Agent: three renderers sharing one grounded answer contract. */
(function () {
  "use strict";
  var MODES = {
    controlled: ["Controlled", "개발자가 화면을 만들고 모델이 노트 카드 또는 비교 표를 고릅니다."],
    declarative: ["Declarative", "개발자가 블록을 등록하고 모델이 어떤 블록을 어떤 순서로 배치할지 정합니다."],
    open: ["Open-ended", "모델이 HTML 구조를 직접 작성합니다. 접이식 상세가 보이면 펼쳐 보세요."]
  };
  var SESSION_KEY = "icn-genui-session:v1";
  var SESSION_LIMIT = 8;

  function loadSession(config) {
    try {
      var saved = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      if (saved && saved.sample === config.sample && Array.isArray(saved.turns)) {
        return {
          turns: saved.turns.filter(function (turn) {
            return turn && typeof turn.question === "string" && Array.isArray(turn.results) && turn.results.length &&
              turn.results.every(function (result) {
                return result && MODES[result.mode] && Array.isArray(result.sources) &&
                  Array.isArray(result.followups) && result.sample === config.sample && typeof result.model === "string";
              });
          }).slice(-SESSION_LIMIT),
          mode: MODES[saved.mode] ? saved.mode : "controlled",
          model: config.models.includes(saved.model) ? saved.model : config.models[0]
        };
      }
    } catch (error) {
      console.warn("GenUI tab session could not be restored:", error.name);
    }
    return { turns: [], mode: "controlled", model: config.models[0] };
  }

  function node(tag, text, cls) {
    var el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function select(label, options) {
    var el = node("select", "", "icn-chat__model");
    el.setAttribute("aria-label", label);
    options.forEach(function (item) { el.add(new Option(item[1], item[0])); });
    return el;
  }

  function table(items) {
    var el = node("table", "", "icn-spectrum__table");
    var head = el.createTHead().insertRow();
    ["세션", "노트 요약"].forEach(function (label) {
      var th = node("th", label);
      th.scope = "col";
      head.appendChild(th);
    });
    var body = el.createTBody();
    items.forEach(function (item) {
      var row = body.insertRow();
      row.insertCell().textContent = item.code;
      row.insertCell().textContent = item.summary;
    });
    return el;
  }

  function list(items, kind) {
    var el = node("ul", "", "icn-spectrum__list");
    items.forEach(function (item) {
      var li = node("li", "", kind === "cards" ? "icn-spectrum__card" : "");
      li.append(node("strong", item.title), node("p", item.summary));
      el.appendChild(li);
    });
    return el;
  }

  function architectureCard(view) {
    var panel = node("section", "", "icn-spectrum__decision");
    panel.appendChild(node("h4", "Foundry 에이전트 선택"));
    var options = node("ul", "", "icn-spectrum__options");
    view.options.forEach(function (item) {
      var selected = item.id === view.choice;
      var card = node("li", "", "icn-spectrum__option");
      if (selected) {
        card.dataset.recommended = "true";
        card.appendChild(node("span", "추천 선택", "icn-spectrum__badge"));
      }
      card.append(node("strong", item.title), node("p", item.criterion), node("small", item.owner));
      options.appendChild(card);
    });
    panel.appendChild(options);
    return panel;
  }

  function frame(markup) {
    var el = node("iframe", "", "icn-spectrum__frame");
    el.title = "Open-ended GenUI · 모델이 생성한 레이아웃";
    el.setAttribute("sandbox", "");
    el.referrerPolicy = "no-referrer";
    // The server allowlists fragment elements; the iframe separately has no origin, scripts or network.
    el.srcdoc = '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
      "<style>html{color-scheme:light dark}body{font:15px/1.5 system-ui;margin:0;padding:14px;overflow-wrap:anywhere}" +
      "h2,h3{font-size:1em}details,blockquote{margin:8px 0;padding:8px;border:1px solid GrayText;border-radius:8px}" +
      "summary{cursor:pointer}td,th{padding:5px;border:1px solid GrayText}table{border-collapse:collapse}" +
      "ol{list-style:none;padding:0;counter-reset:stage}ol li{counter-increment:stage;position:relative;padding:8px 8px 8px 40px;margin-bottom:16px;border:1px solid GrayText;border-radius:8px;background:color-mix(in srgb,Highlight 9%,Canvas)}" +
      "ol li::before{content:counter(stage);position:absolute;top:8px;left:8px;width:22px;text-align:center;border-radius:50%;background:Highlight;color:HighlightText}" +
      "ol li:not(:last-child)::after{content:'↓';position:absolute;top:100%;left:13px;font-size:12px;line-height:16px}" +
      "dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:8px;margin:12px 0}" +
      "dt,dd{margin:0;padding:7px 9px;border:1px solid GrayText;background:color-mix(in srgb,Highlight 9%,Canvas)}" +
      "dt{grid-row:1;font-weight:bold;border-radius:8px 8px 0 0}dd{grid-row:2;border-top:0;border-radius:0 0 8px 8px}" +
      "dt:first-of-type,dd:first-of-type{grid-column:1}dt:nth-of-type(2),dd:nth-of-type(2){grid-column:2}" +
      "blockquote{border-inline-start:4px solid Highlight}</style>" +
      "</head><body>" + markup + "</body></html>";
    return el;
  }

  function noteLink(note, label, siteRoot, anchor) {
    var link = node("a", label);
    link.href = new URL(note.url.slice(1) + (/^[a-z0-9_-]+$/.test(anchor || "") ? "#" + anchor : ""), siteRoot);
    return link;
  }

  function evidenceFor(note, siteRoot) {
    var li = node("li");
    var passages = (note.passages || []).slice();
    if (note.overview && !passages.some(function (item) { return item.anchor === note.overview.anchor; })) {
      passages.unshift(note.overview);
    }
    li.appendChild(noteLink(note, note.code + " · " + note.title, siteRoot, passages.length === 1 ? passages[0].anchor : ""));
    if (!passages.length) return li;
    var more = node("details", "", "icn-spectrum__evidence");
    more.appendChild(node("summary", "근거 발췌 확인"));
    passages.forEach(function (passage) {
      var section = node("div", "", "icn-spectrum__evidence-section");
      section.append(noteLink(note, passage.title, siteRoot, passage.anchor), node("p", passage.text));
      more.appendChild(section);
    });
    li.appendChild(more);
    return li;
  }

  function render(result, root, siteRoot) {
    var mode = MODES[result.mode];
    var article = node("article", "", "icn-spectrum__result icn-gen");
    article.dataset.genuiMode = result.mode;
    var title = node("h3");
    title.append(node("span", mode[0], "icn-spectrum__mode"),
      node("span", result.sample ? "샘플 (모델 미호출)" : result.model, "icn-spectrum__model"));
    article.append(title, node("p", result.answer, "icn-spectrum__answer"));
    var view = result.view;
    if (view) {
      function items(refs) {
        return refs.map(function (id) { return result.sources.find(function (item) { return item.id === id; }); });
      }
      var structure;
      if (result.mode === "controlled") {
        article.dataset.component = view.component;
        structure = { component: view.component, notes: items(view.refs).map(function (item) { return item.code; }) };
        if (view.component === "decision") {
          structure.choice = view.choice;
          article.appendChild(architectureCard(view));
        } else {
          article.appendChild(view.component === "comparison" ? table(items(view.refs)) : list(items(view.refs), "cards"));
        }
      } else if (result.mode === "declarative") {
        structure = view.blocks.map(function (block) {
          return { block: block.kind, notes: items(block.refs).map(function (item) { return item.code; }) };
        });
        view.blocks.forEach(function (block) {
          var section = node("section", "", "icn-spectrum__block");
          section.dataset.block = block.kind;
          if (block.kind === "heading") section.appendChild(node("h3", "노트 읽기 가이드"));
          else if (block.kind === "comparison") section.appendChild(table(items(block.refs)));
          else if (block.kind === "steps") {
            var steps = node("ol", "", "icn-spectrum__steps");
            items(block.refs)[0].passages.forEach(function (passage) {
              var step = node("li");
              step.append(node("strong", passage.title), node("p", passage.text));
              steps.appendChild(step);
            });
            section.appendChild(steps);
          }
          else if (block.kind === "highlight") {
            var note = items(block.refs)[0];
            section.append(node("strong", "핵심 포인트"), node("p", note.highlight || note.summary));
          } else section.appendChild(list(items(block.refs), ""));
          article.appendChild(section);
        });
      } else {
        structure = view.html;
        article.appendChild(frame(view.html));
      }
      var inspect = node("details", "", "icn-spectrum__inspect");
      var pre = node("pre");
      pre.appendChild(node("code", typeof structure === "string" ? structure : JSON.stringify(structure, null, 2)));
      inspect.append(node("summary", result.mode === "open" ? "렌더링된 HTML 보기" : "모델이 선택한 구조 보기"), pre);
      article.appendChild(inspect);
      var links = node("ul", "", "icn-spectrum__sources");
      result.sources.forEach(function (item) {
        if (!/^\/sessions\/[A-Z]+\d+[A-Z0-9]*-[a-z0-9-]+\/$/i.test(item.url)) return;
        links.appendChild(evidenceFor(item, siteRoot));
      });
      article.append(node("h3", "근거 노트"), links);
    }
    root.appendChild(article);
  }

  window.IgniteGenui = {
    create: function (config, body, siteRoot, apiRoot) {
      var session = loadSession(config);
      var host = node("div", "", "icn-spectrum");
      var log = node("div", "", "icn-spectrum__log");
      var status = node("p", "", "icn-chat__status");
      status.setAttribute("role", "status");
      var form = node("form", "", "icn-spectrum__form");
      var controls = node("div", "", "icn-spectrum__controls");
      var mode = select("Generative UI 모드", Object.keys(MODES).map(function (id) { return [id, MODES[id][0]]; }));
      var model = select("Foundry 모델", config.models.map(function (id) { return [id, config.sample ? "샘플" : id]; }));
      mode.value = session.mode;
      model.value = session.model;
      var guide = node("p", MODES[mode.value][1], "icn-chat__fine");
      mode.onchange = function () { guide.textContent = MODES[mode.value][1]; saveSession(); };
      model.onchange = saveSession;
      controls.append(mode, model);
      var question = node("textarea", "", "icn-chat__input");
      question.setAttribute("aria-label", "GenUI 질문");
      question.placeholder = "공개 세션 노트에 대해 물어보세요";
      question.rows = 2;
      question.required = true;
      question.maxLength = 500;
      var send = node("button", "보내기", "icn-chat__send");
      send.type = "submit";
      var example = node("button", "같은 질문으로 비교", "icn-chat__chip");
      example.type = "button";
      example.hidden = !config.comparisonQuestion;
      example.onclick = function () { question.value = config.comparisonQuestion; question.focus(); };
      var compare = node("button", "세 모드 한 번에 실행", "icn-chat__send");
      compare.type = "submit";
      controls.appendChild(compare);
      var starter = node("section", "", "icn-spectrum__starters");
      starter.setAttribute("aria-label", "예제 질문");
      starter.append(node("h3", "Ignite 2026에서 무엇이 궁금하세요?"));
      var starterChips = node("div", "", "icn-chat__chips");
      (config.starters || []).forEach(function (item) {
        starterChips.appendChild(action({ label: item.question, question: item.question, mode: item.mode }, null, MODES[item.mode][0] + " · "));
      });
      starter.hidden = !starterChips.childElementCount;
      starter.appendChild(starterChips);
      var row = node("div", "", "icn-chat__row");
      row.append(question, send);
      form.append(controls, guide, example, row);
      host.append(node("h2", "Generative UI 노트 Agent"),
        node("p", config.sample ? "로컬 샘플 · 실제 모델을 호출하지 않습니다." : "daeungo1 GenUI · Azure AI · 로그인 없이 시작"),
        starter, log, status, form);
      var pending = null;

      function saveSession() {
        try {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify({
            sample: config.sample, mode: mode.value, model: model.value, turns: session.turns
          }));
        } catch (error) {
          console.warn("GenUI tab session could not be saved:", error.name);
        }
      }

      function evidence(turn) {
        return turn && turn.results.find(function (result) { return result.sources.length; });
      }

      function contextFor(turn) {
        var source = evidence(turn);
        return source ? { question: turn.question, codes: source.sources.map(function (note) { return note.code; }) } : undefined;
      }

      function action(item, turn, prefix) {
        var button = node("button", (prefix || "") + item.label, "icn-chat__chip");
        button.type = "button";
        button.title = item.question;
        button.onclick = function () {
          if (pending) return;
          mode.value = item.mode;
          guide.textContent = MODES[item.mode][1];
          question.value = item.question;
          run(item.question, [item.mode], contextFor(turn));
        };
        return button;
      }

      function drawTurn(turn) {
        var entry = node("section", "", "icn-spectrum__entry");
        entry.setAttribute("aria-label", turn.question);
        var questionBlock = node("header", "", "icn-spectrum__question");
        questionBlock.append(node("span", "질문", "icn-spectrum__label"), node("p", turn.question));
        var results = node("div", "", turn.compare ? "icn-spectrum__grid" : "");
        entry.append(questionBlock, results);
        turn.results.forEach(function (result) { render(result, results, siteRoot); });
        log.appendChild(entry);
        return { entry: entry, results: results };
      }

      function drawFollowups(turn, entry) {
        var source = evidence(turn);
        if (!source || !source.followups.length) return;
        var follow = node("section", "", "icn-spectrum__followups");
        follow.setAttribute("aria-label", "이어서 물어보기");
        var chips = node("div", "", "icn-chat__chips");
        source.followups.forEach(function (item) { chips.appendChild(action(item, turn)); });
        follow.append(node("h3", "이어서 물어보기"), chips);
        entry.appendChild(follow);
      }

      function scroll() { body.scrollTop = body.scrollHeight; }

      session.turns.forEach(function (turn) { drawFollowups(turn, drawTurn(turn).entry); });

      function lockControls(locked) {
        compare.disabled = example.disabled = mode.disabled = model.disabled = question.disabled = locked;
        host.querySelectorAll(".icn-spectrum__starters button, .icn-spectrum__followups button").forEach(function (button) {
          button.disabled = locked;
        });
      }

      async function run(text, modes, context) {
        if (!text || pending) return;
        var selected = model.value;
        var controller = pending = new AbortController();
        send.textContent = "중지";
        lockControls(true);
        while (log.childElementCount >= SESSION_LIMIT) log.firstElementChild.remove();
        var turn = { question: text, compare: modes.length > 1, results: [] };
        var view = drawTurn(turn);
        scroll();
        try {
          for (var id of modes) {
            status.textContent = MODES[id][0] + " 화면을 준비하는 중…";
            try {
              var response = await fetch(new URL("api/genui", apiRoot), {
                method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mode: id, model: selected, question: text, context: context }), signal: controller.signal
              });
              var result = await response.json();
              if (!response.ok) throw new Error(result.error || "데모 요청이 실패했습니다.");
              if (result.mode !== id || result.model !== selected || result.sample !== config.sample) {
                throw new Error("모델 또는 UI 모드가 바뀌었습니다. 페이지를 새로고침해 주세요.");
              }
              controller.signal.throwIfAborted();
              render(result, view.results, siteRoot);
              turn.results.push(result);
              scroll();
            } catch (error) {
              controller.signal.throwIfAborted();
              view.results.appendChild(node("p", MODES[id][0] + ": " + error.message, "icn-chat__error"));
            }
          }
          status.textContent = modes.length + "개 중 " + turn.results.length + "개 응답을 표시했습니다.";
        } catch (error) {
          if (pending === controller) status.textContent = controller.signal.aborted ? "중지했습니다." : error.message;
        } finally {
          if (pending === controller) {
            if (turn.results.length) {
              session.turns = session.turns.concat(turn).slice(-SESSION_LIMIT);
              saveSession();
              drawFollowups(turn, view.entry);
              if (!turn.compare && question.value === text) question.value = "";
            }
            idle();
            scroll();
          }
        }
      }

      function idle() {
        pending = null;
        send.textContent = "보내기";
        lockControls(false);
      }

      form.onsubmit = function (event) {
        event.preventDefault();
        if (pending) { pending.abort(); return; }
        var text = question.value.trim();
        if (!text) { status.textContent = "질문을 입력해 주세요."; return; }
        var modes = event.submitter === compare ? Object.keys(MODES) : [mode.value];
        run(text, modes, contextFor(session.turns.findLast(evidence)));
      };
      question.onkeydown = function (event) {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          form.requestSubmit(send);
        }
      };
      return {
        mount: function () { if (!body.contains(host)) { body.replaceChildren(host); scroll(); } },
        focus: function () { question.focus(); },
        ask: function (text) { question.value = text.slice(0, 500); question.focus(); },
        reset: function () {
          if (pending) pending.abort();
          idle();
          session.turns = [];
          saveSession();
          log.replaceChildren();
          status.textContent = "새 대화를 시작했습니다.";
          question.value = "";
          question.focus();
        }
      };
    }
  };
})();
