/* Hosted Notes Agent: three renderers sharing one grounded answer contract. */
(function () {
  "use strict";
  var MODES = {
    controlled: ["Controlled", "개발자가 화면을 만들고 모델이 노트 카드 또는 비교 표를 고릅니다."],
    declarative: ["Declarative", "개발자가 블록을 등록하고 모델이 어떤 블록을 어떤 순서로 배치할지 정합니다."],
    open: ["Open-ended", "모델이 HTML 구조를 직접 작성합니다. 접이식 상세가 보이면 펼쳐 보세요."]
  };
  var EXAMPLE = "BRK243과 BRK249 노트의 초점을 비교해 줘";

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
      "summary{cursor:pointer}td,th{padding:5px;border:1px solid GrayText}table{border-collapse:collapse}</style>" +
      "</head><body>" + markup + "</body></html>";
    return el;
  }

  function render(result, root) {
    var mode = MODES[result.mode];
    var article = node("article", "", "icn-spectrum__result icn-gen");
    article.dataset.genuiMode = result.mode;
    article.append(node("h3", mode[0] + " · " + (result.sample ? "샘플 (모델 미호출)" : result.model)),
      node("p", mode[1], "icn-chat__fine"), node("p", result.answer));
    var view = result.view;
    if (view) {
      function items(refs) {
        return refs.map(function (id) { return result.sources.find(function (item) { return item.id === id; }); });
      }
      var decision;
      if (result.mode === "controlled") {
        article.dataset.component = view.component;
        decision = { component: view.component, notes: items(view.refs).map(function (item) { return item.code; }) };
        article.appendChild(view.component === "comparison" ? table(items(view.refs)) : list(items(view.refs), "cards"));
      } else if (result.mode === "declarative") {
        decision = view.blocks.map(function (block) {
          return { block: block.kind, notes: items(block.refs).map(function (item) { return item.code; }) };
        });
        view.blocks.forEach(function (block) {
          var section = node("section", "", "icn-spectrum__block");
          section.dataset.block = block.kind;
          if (block.kind === "heading") section.appendChild(node("h3", "공개 노트 비교"));
          else if (block.kind === "comparison") section.appendChild(table(items(block.refs)));
          else section.appendChild(list(items(block.refs), block.kind === "highlight" ? "cards" : ""));
          article.appendChild(section);
        });
      } else {
        decision = view.html;
        article.appendChild(frame(view.html));
      }
      var inspect = node("details", "", "icn-spectrum__inspect");
      var pre = node("pre");
      pre.appendChild(node("code", typeof decision === "string" ? decision : JSON.stringify(decision, null, 2)));
      inspect.append(node("summary", result.mode === "open" ? "렌더링된 HTML 보기" : "모델이 선택한 구조 보기"), pre);
      article.appendChild(inspect);
      var links = node("ul", "", "icn-spectrum__sources");
      result.sources.forEach(function (item) {
        if (!/^\/sessions\/[A-Z]+\d+[A-Z0-9]*-[a-z0-9-]+\/$/i.test(item.url)) return;
        var link = node("a", item.code + " · " + item.title);
        link.href = item.url;
        var li = node("li");
        li.appendChild(link);
        links.appendChild(li);
      });
      article.append(node("h3", "근거 노트"), links);
    }
    root.appendChild(article);
  }

  window.IgniteGenui = {
    create: function (config, body, siteRoot) {
      var host = node("div", "", "icn-spectrum");
      var log = node("div", "", "icn-spectrum__log");
      var status = node("p", "", "icn-chat__status");
      status.setAttribute("role", "status");
      var form = node("form", "", "icn-spectrum__form");
      var controls = node("div", "", "icn-spectrum__controls");
      var mode = select("Generative UI 모드", Object.keys(MODES).map(function (id) { return [id, MODES[id][0]]; }));
      var model = select("Foundry 모델", config.models.map(function (id) { return [id, config.sample ? "샘플" : id]; }));
      var guide = node("p", MODES.controlled[1], "icn-chat__fine");
      mode.onchange = function () { guide.textContent = MODES[mode.value][1]; };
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
      example.onclick = function () { question.value = EXAMPLE; question.focus(); };
      var compare = node("button", "세 모드 한 번에 실행", "icn-chat__send");
      compare.type = "submit";
      controls.appendChild(compare);
      var row = node("div", "", "icn-chat__row");
      row.append(question, send);
      form.append(controls, guide, example, row);
      host.append(node("h2", "Generative UI 데모"),
        node("p", config.sample ? "로컬 샘플 · 실제 모델을 호출하지 않습니다." : "Azure AI · GitHub 로그인 없이 사용할 수 있습니다."),
        form, status, log);
      var pending = null;
      form.onsubmit = async function (event) {
        event.preventDefault();
        if (pending) { pending.abort(); return; }
        var text = question.value.trim();
        if (!text) { status.textContent = "질문을 입력해 주세요."; return; }
        var modes = event.submitter === compare ? Object.keys(MODES) : [mode.value];
        var selected = model.value;
        var controller = pending = new AbortController();
        send.textContent = "중지";
        compare.disabled = true;
        while (log.childElementCount >= 12) log.lastElementChild.remove();
        var entry = node("section", "", "icn-spectrum__entry");
        entry.setAttribute("aria-label", text);
        var results = node("div", "", modes.length > 1 ? "icn-spectrum__grid" : "");
        entry.append(node("p", text, "icn-chat__msg icn-chat__msg--user"), results);
        log.prepend(entry);
        var completed = 0;
        try {
          for (var id of modes) {
            status.textContent = MODES[id][0] + " 화면을 준비하는 중…";
            try {
              var response = await fetch(new URL("api/genui", siteRoot), {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mode: id, model: selected, question: text }), signal: controller.signal
              });
              var result = await response.json();
              if (!response.ok) throw new Error(result.error || "데모 요청이 실패했습니다.");
              if (result.mode !== id || result.model !== selected || result.sample !== config.sample) {
                throw new Error("모델 또는 UI 모드가 바뀌었습니다. 페이지를 새로고침해 주세요.");
              }
              controller.signal.throwIfAborted();
              render(result, results);
              completed++;
            } catch (error) {
              controller.signal.throwIfAborted();
              results.appendChild(node("p", MODES[id][0] + ": " + error.message, "icn-chat__error"));
            }
          }
          status.textContent = modes.length + "개 중 " + completed + "개 응답을 표시했습니다.";
        } catch (error) {
          status.textContent = controller.signal.aborted ? "중지했습니다." : error.message;
        } finally {
          pending = null;
          send.textContent = "보내기";
          compare.disabled = false;
        }
      };
      return {
        mount: function () { if (!body.contains(host)) body.replaceChildren(host); },
        focus: function () { question.focus(); },
        ask: function (text) { question.value = text.slice(0, 500); question.focus(); },
        reset: function () { if (pending) pending.abort(); log.replaceChildren(); status.textContent = ""; question.value = ""; }
      };
    }
  };
})();
