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
    panel.appendChild(node("h4", "등록된 결정 카드"));
    var options = node("ul", "", "icn-spectrum__options");
    view.options.forEach(function (item) {
      var selected = item.id === view.choice;
      var card = node("li", "", "icn-spectrum__option");
      if (selected) {
        card.dataset.recommended = "true";
        card.appendChild(node("span", "추천 선택", "icn-spectrum__badge"));
      }
      card.append(node("strong", item.title), node("p", item.criterion),
        node("small", item.team ? "팀 · " + item.team + " / Foundry · " + item.platform : item.owner));
      options.appendChild(card);
    });
    panel.appendChild(options);
    return panel;
  }

  function architectureBlock(kind, view) {
    var layout = node("div", "", "icn-spectrum__architecture");
    var selected = view.options.find(function (item) { return item.id === view.choice; });
    if (kind === "architect-recommendation") {
      layout.classList.add("icn-spectrum__callout");
      layout.append(node("span", "추천", "icn-spectrum__badge"), node("strong", selected.title));
    } else if (kind === "architect-comparison") {
      layout.appendChild(node("h4", "선택 기준 비교"));
      var criteria = node("div", "", "icn-spectrum__matrix");
      view.options.forEach(function (item) {
        var cell = node("div", "", "icn-spectrum__tile");
        if (item.id === view.choice) cell.dataset.recommended = "true";
        cell.append(node("strong", item.title), node("p", item.criterion));
        criteria.appendChild(cell);
      });
      layout.appendChild(criteria);
    } else if (kind === "architect-ownership") {
      layout.appendChild(node("h4", "관리 범위"));
      var lanes = node("div", "", "icn-spectrum__lanes");
      [["우리 팀", selected.team], ["Foundry", selected.platform]].forEach(function (item) {
        var lane = node("section", "", "icn-spectrum__tile");
        lane.append(node("strong", item[0]), node("p", item[1]));
        lanes.appendChild(lane);
      });
      layout.appendChild(lanes);
    } else {
      layout.classList.add("icn-spectrum__constraint");
      layout.append(node("strong", "충족 조건"), node("span", selected.criterion));
    }
    return layout;
  }

  function generatedDiagram(diagram) {
    var figure = node("figure", "", "icn-spectrum__diagram");
    function svg(tag, attributes) {
      var element = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attributes).forEach(function (pair) { element.setAttribute(pair[0], pair[1]); });
      return element;
    }
    var canvas = svg("svg", { xmlns: "http://www.w3.org/2000/svg", class: "ignite-diagram",
      viewBox: "0 0 360 218", role: "img", "aria-label": diagram.caption });
    var positions = new Map(diagram.nodes.map(function (item) {
      return [item.id, { x: 60 + item.column * 120, y: 44 + item.row * 70, node: item }];
    }));
    var tipId = "arrow-" + crypto.randomUUID();
    var defs = svg("defs", {});
    var tip = svg("marker", { id: tipId, viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "5", markerHeight: "5", orient: "auto" });
    tip.appendChild(svg("path", { d: "M0 0 L10 5 L0 10 Z", class: "icn-diagram__tip" }));
    defs.appendChild(tip);
    canvas.appendChild(defs);
    diagram.edges.forEach(function (edge) {
      var from = positions.get(edge.from);
      var to = positions.get(edge.to);
      var dx = to.x - from.x;
      var dy = to.y - from.y;
      var distance = Math.hypot(dx, dy);
      function inset(point) {
        return point.node.shape === "dot" ? 11 : Math.min(dx ? 54 * distance / Math.abs(dx) : Infinity,
          dy ? 24 * distance / Math.abs(dy) : Infinity);
      }
      var start = inset(from);
      var end = inset(to) + 3;
      canvas.appendChild(svg("line", { x1: from.x + dx / distance * start, y1: from.y + dy / distance * start,
        x2: to.x - dx / distance * end, y2: to.y - dy / distance * end, class: "icn-diagram__edge",
        "marker-end": "url(#" + tipId + ")" }));
    });
    positions.forEach(function (point) {
      var item = point.node;
      var dot = item.shape === "dot";
      var group = svg("g", { class: "icn-diagram__node", "data-node": item.id, "data-emphasized": item.emphasized });
      group.appendChild(dot ? svg("circle", { cx: point.x, cy: point.y, r: "10" })
        : svg("rect", { x: point.x - 54, y: point.y - 24, width: "108", height: "48", rx: "10" }));
      item.lines.forEach(function (line, index) {
        var label = svg("text", { x: point.x, y: point.y + (dot ? -20 : item.lines.length > 1 ? -2 : 4) + index * 15 });
        label.textContent = line;
        group.appendChild(label);
      });
      canvas.appendChild(group);
    });
    var preview = frame(new XMLSerializer().serializeToString(canvas));
    preview.title = diagram.caption;
    preview.classList.add("icn-spectrum__diagram-frame");
    figure.append(preview, node("figcaption", diagram.caption));
    return figure;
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
      "blockquote{border-inline-start:4px solid Highlight}" +
      "body:has(.ignite-diagram){padding:0}.ignite-diagram{--ink:light-dark(#6938a5,#d8b4fe);display:block;width:100%;height:auto}" +
      ".icn-diagram__node :is(rect,circle){stroke:var(--ink);stroke-width:1.5;fill:Canvas}" +
      ".icn-diagram__node[data-emphasized='true'] :is(rect,circle){fill:color-mix(in srgb,var(--ink) 24%,Canvas);stroke-width:2.5}" +
      ".icn-diagram__node text{fill:CanvasText;text-anchor:middle;font-size:13px;font-weight:650}" +
      ".icn-diagram__edge{stroke:var(--ink);stroke-width:2.5}.icn-diagram__tip{fill:var(--ink)}</style>" +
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

  var currentResult = null;
  var webMcpStatus = "브라우저 미지원";
  var tabs = { answer: "답변", evidence: "근거", protocol: "실행 기록" };

  function resultTabs(result, article, panels) {
    var group = node("div", "", "icn-spectrum__tabs");
    group.setAttribute("role", "tablist");
    group.setAttribute("aria-label", "결과 보기");
    var buttons = {};
    var ids = Object.keys(tabs);
    var prefix = "genui-" + crypto.randomUUID();
    function selectTab(id, focus) {
      if (!Object.hasOwn(tabs, id)) return false;
      ids.forEach(function (item) {
        var selected = item === id;
        buttons[item].setAttribute("aria-selected", String(selected));
        buttons[item].tabIndex = selected ? 0 : -1;
        panels[item].hidden = !selected;
      });
      if (focus) buttons[id].focus();
      currentResult = { result: result, tab: id, select: selectTab };
      return true;
    }
    ids.forEach(function (id, index) {
      var button = node("button", tabs[id], "icn-chat__chip");
      button.type = "button";
      button.id = prefix + "-tab-" + id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", prefix + "-panel-" + id);
      button.onclick = function () { selectTab(id); };
      button.onkeydown = function (event) {
        var next = { ArrowRight: (index + 1) % ids.length, ArrowLeft: (index + ids.length - 1) % ids.length,
          Home: 0, End: ids.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        selectTab(ids[next], true);
      };
      buttons[id] = button;
      panels[id].id = prefix + "-panel-" + id;
      panels[id].setAttribute("role", "tabpanel");
      panels[id].setAttribute("aria-labelledby", button.id);
      group.appendChild(button);
    });
    article.append(group, panels.answer, panels.evidence, panels.protocol);
    selectTab("answer");
  }

  function a2uiBlocks(result) {
    if (!result.trace) return result.view.blocks;
    var operations = result.a2ui;
    var create = operations?.[0]?.createSurface;
    var update = operations?.[1]?.updateComponents;
    if (operations?.length !== 2 || operations.some(function (item) { return item.version !== "v0.9"; }) ||
        !create || !update || create.surfaceId !== update.surfaceId || !Array.isArray(update.components)) {
      throw new Error("A2UI 화면 메시지를 받지 못했습니다.");
    }
    var components = new Map(update.components.map(function (item) { return [item.id, item]; }));
    var root = components.get("root");
    if (root?.component !== "Column" || !Array.isArray(root.children)) throw new Error("올바른 A2UI 컬럼이 없습니다.");
    return root.children.map(function (id) {
      var item = components.get(id);
      if (item?.component !== "NoteBlock") throw new Error("지원하지 않는 A2UI 컴포넌트입니다.");
      return item;
    });
  }

  function registerResultTools(status) {
    var context = document.modelContext || navigator.modelContext;
    if (typeof context?.registerTool !== "function") return;
    status.textContent = "WebMCP 등록 중";
    function register(definition) { return Promise.resolve().then(function () { return context.registerTool(definition); }); }
    Promise.all([
      register({
        name: "get_ignite_result_evidence",
        description: "Read the public session note links for the selected Ignite Notes Agent result. Does not submit a question.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: function () {
          return JSON.stringify({ tab: currentResult?.tab, sources: currentResult?.result.sources.map(function (item) {
            return { code: item.code, title: item.title, path: item.url };
          }) || [] });
        }
      }),
      register({
        name: "show_ignite_result_tab",
        description: "Switch the latest Ignite Notes Agent result to the answer, source evidence or execution trace tab. Does not submit a question.",
        inputSchema: { type: "object", properties: { tab: { type: "string", enum: Object.keys(tabs) } },
          required: ["tab"], additionalProperties: false },
        execute: function (args) {
          return JSON.stringify({ changed: currentResult?.select(args?.tab) || false });
        }
      })
    ]).then(function () {
      webMcpStatus = "WebMCP 도구 2개 준비됨";
      status.textContent = webMcpStatus;
    }, function (error) {
      status.textContent = "WebMCP 도구를 등록하지 못했습니다.";
      console.warn("WebMCP result tool registration failed:", error.name);
    });
  }

  function render(result, root, siteRoot) {
    var mode = MODES[result.mode];
    var article = node("article", "", "icn-spectrum__result icn-gen");
    article.dataset.genuiMode = result.mode;
    var title = node("h3");
    title.append(node("span", mode[0], "icn-spectrum__mode"),
      node("span", result.sample ? "샘플 (모델 미호출)" : result.model, "icn-spectrum__model"));
    var panels = { answer: node("div"), evidence: node("div"), protocol: node("div") };
    article.appendChild(title);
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
          panels.answer.appendChild(architectureCard(view));
        } else {
          panels.answer.appendChild(view.component === "comparison" ? table(items(view.refs)) : list(items(view.refs), "cards"));
        }
      } else if (result.mode === "declarative") {
        var blocks = a2uiBlocks(result);
        structure = result.a2ui?.length ? result.a2ui : blocks.map(function (block) {
          return { block: block.kind, notes: items(block.refs).map(function (item) { return item.code; }) };
        });
        blocks.forEach(function (block) {
          var section = node("section", "", "icn-spectrum__block");
          section.dataset.block = block.kind;
          if (block.kind.startsWith("architect-")) section.appendChild(architectureBlock(block.kind, view));
          else if (block.kind === "heading") section.appendChild(node("h3", "노트 읽기 가이드"));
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
          panels.answer.appendChild(section);
        });
      } else {
        structure = view.diagram || view.html;
        panels.answer.appendChild(view.diagram ? generatedDiagram(view.diagram) : frame(view.html));
      }
      var inspect = node("details", "", "icn-spectrum__inspect");
      var pre = node("pre");
      pre.appendChild(node("code", typeof structure === "string" ? structure : JSON.stringify(structure, null, 2)));
      inspect.append(node("summary", view.diagram ? "모델이 배치한 노드·연결선 보기" : result.mode === "open" ? "렌더링된 HTML 보기" :
        result.a2ui?.length ? "A2UI v0.9 메시지 보기" : "모델이 선택한 구조 보기"), pre);
      panels.protocol.appendChild(inspect);
      var links = node("ul", "", "icn-spectrum__sources");
      result.sources.forEach(function (item) {
        if (!/^\/sessions\/[A-Z]+\d+[A-Z0-9]*-[a-z0-9-]+\/$/i.test(item.url)) return;
        links.appendChild(evidenceFor(item, siteRoot));
      });
      panels.evidence.append(node("h4", "근거 노트"), links);
    } else {
      panels.evidence.appendChild(node("p", "연결된 근거가 없습니다."));
    }
    panels.answer.appendChild(node("p", result.answer, "icn-spectrum__answer"));
    if (result.trace) {
      var progress = node("ol", "", "icn-spectrum__trace");
      result.trace.forEach(function (step) {
        progress.appendChild(node("li", step === "retrieve-notes" ? "근거 노트 검색" : "답변과 화면 구성"));
      });
      panels.protocol.prepend(node("h4", "CopilotKit · AG-UI 실행 단계"), progress);
    } else panels.protocol.prepend(node("p", "이전 방식의 응답에는 AG-UI 실행 기록이 없습니다."));
    resultTabs(result, article, panels);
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
      if (config.visualExamples?.length) {
        var visual = node("div", "", "icn-spectrum__visual-examples");
        var visualChips = node("div", "", "icn-chat__chips");
        visual.append(node("h3", "세 모드 도식 비교"),
          node("p", "조건을 고르면 같은 질문으로 카드·A2UI·생성 도식을 비교합니다.", "icn-chat__fine"), visualChips);
        config.visualExamples.forEach(function (item) {
          var button = node("button", item.label, "icn-chat__chip");
          button.type = "button";
          button.title = item.question;
          button.onclick = function () { run(item.question, Object.keys(MODES)); };
          visualChips.appendChild(button);
        });
        starter.appendChild(visual);
      }
      var row = node("div", "", "icn-chat__row");
      row.append(question, send);
      form.append(controls, guide, example, row);
      host.append(node("h2", "Generative UI 노트 Agent"),
        node("p", config.sample ? "로컬 샘플 · 실제 모델을 호출하지 않습니다." : "daeungo1 GenUI · Azure AI · 로그인 없이 시작"),
        starter, log, status, form);
      var webMcp = node("p", "WebMCP · " + webMcpStatus, "icn-chat__fine");
      host.insertBefore(webMcp, starter);
      registerResultTools(webMcp);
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
              var result;
              if (config.transport === "copilotkit-ag-ui") {
                if (!window.IgniteCopilotKit) throw new Error("CopilotKit 모듈을 불러오지 못했습니다.");
                result = await window.IgniteCopilotKit.run(apiRoot, {
                  mode: id, model: selected, question: text, context: context, signal: controller.signal,
                  onProgress: function (step) {
                    status.textContent = MODES[id][0] + (step === "retrieve-notes" ? " · 근거 노트 검색 중…" : " · 답변과 화면 구성 중…");
                  }
                });
              } else {
                var response = await fetch(new URL("api/genui", apiRoot), {
                  method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ mode: id, model: selected, question: text, context: context }), signal: controller.signal
                });
                result = await response.json();
                if (!response.ok) throw new Error(result.error || "데모 요청이 실패했습니다.");
              }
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
          currentResult = null;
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
