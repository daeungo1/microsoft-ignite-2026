import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp, foundryInference } from "./server.mjs";
import { demoQuestions, eligibleNotes, findNotes, resultFor, sampleDraft } from "./spectrum.mjs";

const notes = eligibleNotes({
  BRK243: { t: "Agent architecture", n: "BRK243-agent-architecture", ds: "Foundry agent options", pr: "done", sb: ["video"] },
  BRK249: { t: "Agent traces", n: "BRK249-agent-traces", ds: "Foundry evaluation", pr: "review", sb: ["slides"] },
  BRK250: { t: "Agent draft", n: "BRK250-agent-draft", ds: "Unpublished", pr: "draft", sb: ["video"] },
  BRK251: { t: "Catalog only", n: "BRK251-catalog-only", ds: "Not verified", pr: "review", sb: ["catalog"] },
});
const question = "BRK243과 BRK249 노트의 초점을 비교해 줘";

async function serve(t, options) {
  const server = createApp({ notes, models: ["sample"], sample: true, ...options }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((done) => server.close(done)));
  return `http://127.0.0.1:${server.address().port}`;
}

function ask(url, mode, settings = {}) {
  return fetch(`${url}/api/genui`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, model: "sample", mode, ...settings }),
  });
}

test("the same question produces a selection, a composition, and sandbox-ready custom markup", async (t) => {
  const url = await serve(t);
  const config = await (await fetch(`${url}/agent.json`)).json();
  assert.equal(config.genui.sample, true);
  assert.deepEqual(config.genui.models, ["sample"]);
  const [controlled, declarative, open] = await Promise.all(["controlled", "declarative", "open"].map(async (mode) => {
    const response = await ask(url, mode);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.sample, true);
    assert.deepEqual(result.sources.map((note) => note.code), ["BRK243", "BRK249"]);
    assert.ok(result.sources.every((note) => note.url.startsWith(`/sessions/${note.code}-`)));
    return result.view;
  }));
  assert.equal(controlled.component, "comparison");
  assert.deepEqual(declarative.blocks.map((block) => block.kind), ["heading", "highlight", "comparison"]);
  assert.match(open.html, /<details><summary>Agent traces<\/summary>/);
});

test("requests without matching notes or with unregistered input do not spend a model call", async (t) => {
  let spent = 0;
  const url = await serve(t, { sample: false, infer: async () => { spent++; } });
  assert.equal((await ask(url, "open", { model: "other" })).status, 400);
  assert.equal((await ask(url, "declarative", { question: "x".repeat(501) })).status, 400);
  const noEvidence = await (await ask(url, "controlled", { question: "달 표면의 온도" })).json();
  assert.deepEqual(noEvidence.sources, []);
  assert.equal(noEvidence.view, null);
  assert.equal(spent, 0);
});

test("the public Pages site can read settings and call the live API without a relay", async (t) => {
  const origin = "https://daeungo1.github.io";
  const url = await serve(t, { pagesOrigin: origin });
  const headers = { Origin: origin, "Sec-Fetch-Site": "cross-site" };
  const config = await fetch(`${url}/agent.json`, { headers });
  assert.equal(config.headers.get("access-control-allow-origin"), origin);
  assert.ok(config.headers.get("vary").includes("Origin"));
  const options = await fetch(`${url}/api/genui`, { method: "OPTIONS", headers: {
    ...headers, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type",
  } });
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-headers"), "Content-Type");
  const body = JSON.stringify({ question, model: "sample", mode: "controlled" });
  const allowed = await fetch(`${url}/api/genui`, { method: "POST", body, headers: { ...headers, "Content-Type": "application/json" } });
  assert.equal(allowed.headers.get("access-control-allow-origin"), origin);
  assert.equal((await allowed.json()).view.component, "comparison");
  const denied = await fetch(`${url}/api/genui`, { method: "POST", body, headers: {
    ...headers, Origin: "https://other.invalid", "Content-Type": "application/json",
  } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("follow-up chips use grounded notes and previous questions resolve only in a continuation", async (t) => {
  const url = await serve(t);
  const first = await (await ask(url, "controlled")).json();
  const followup = first.followups.find((item) => item.mode === "declarative");
  assert.ok(followup);
  const context = { question, codes: first.sources.map((note) => note.code) };
  const next = await (await ask(url, followup.mode, { question: followup.question, context })).json();
  assert.deepEqual(next.sources.map((note) => note.code), context.codes);
  assert.ok(next.followups.every((item) => item.question !== followup.question));

  const ordinal = await (await ask(url, "controlled", { question: "두 번째 노트의 초점은?", context })).json();
  assert.deepEqual(ordinal.sources.map((note) => note.code), ["BRK249"]);
  const fresh = await (await ask(url, "controlled", { question: "달 표면의 온도", context })).json();
  assert.equal(fresh.view, null);
  assert.equal((await ask(url, "controlled", { context: { ...context, codes: ["not-a-code"] } })).status, 400);
});

test("a continuation sends only the bounded prior question and explicit note codes take priority", async (t) => {
  const seen = [];
  const url = await serve(t, {
    sample: false,
    infer: async (request) => {
      seen.push(JSON.parse(request.input));
      return { answer: "근거", component: "cards", refs: [1] };
    },
  });
  const context = { question, codes: ["BRK249", "BRK243"] };
  assert.equal((await ask(url, "controlled", { question: "첫 번째 노트를 보여 줘", context })).status, 200);
  assert.deepEqual(seen[0].notes.map((note) => note.code), ["BRK249"]);
  assert.equal(seen[0].previousQuestion, question);
  assert.equal((await ask(url, "controlled", { question: "BRK243을 보여 줘", context })).status, 200);
  assert.deepEqual(seen[1].notes.map((note) => note.code), ["BRK243"]);
  assert.equal(Object.hasOwn(seen[1], "previousQuestion"), false);
});

test("rank diagnostic queries by distinctive vocabulary and retain a natural continuation without locking unrelated topics", () => {
  const index = {
    BRK243: { t: "Foundry agent architecture", n: "BRK243-agent-architecture", ds: "Foundry 제공 옵션", pr: "done", sb: ["video"] },
    BRK416: { t: "Drive modern operations with Azure Monitor", n: "BRK416-monitor", ds: "Azure Monitor로 에이전트의 도구 호출 지연을 진단", pr: "done", sb: ["slides"] },
    BRK999: { t: "Azure agent platform", n: "BRK999-other", ds: "Azure 에이전트와 운영", pr: "done", sb: ["slides"] },
  };
  const selected = eligibleNotes(index, [
    { location: "sessions/BRK416-monitor/#tldr", title: "TL;DR", text: "<p>Use Application Insights and the dependency map.</p><p>Unrelated external reference.</p>" },
    { location: "sessions/BRK416-monitor/#_2", title: "진단 데모", text: "<p>첫 진단</p><p>두 번째 진단</p><li>Redis CPU 스로틀링은 원인 후보입니다.</li>" },
  ]);
  const sources = findNotes(selected, "Azure Monitor에서는 에이전트가 느릴 때 어떤 지표와 트레이스를 봐야 하나요?");
  assert.equal(sources[0].code, "BRK416");
  assert.match(sources[0].passages[0].text, /Redis CPU 스로틀링/);
  assert.equal(sources[0].overview.text, "Use Application Insights and the dependency map.");
  assert.equal(findNotes(selected, "그럼 누가 관리하나요?", { question, codes: ["BRK243"] })[0].continued, true);
  assert.equal(findNotes(selected, "그럼 Azure Monitor에서는?", { question, codes: ["BRK243"] })[0].code, "BRK416");
  assert.deepEqual(findNotes(selected, "달 표면의 온도", { question, codes: ["BRK243"] }), []);
});

test("the public architecture starter retrieves its indexed TL;DR without a session code in the question", async (t) => {
  const ground = eligibleNotes({
    BRK243: { t: "Agent architecture", n: "BRK243-agent-architecture", ds: "Foundry agent options", pr: "done", sb: ["video"] },
  }, [
    { location: "sessions/BRK243-agent-architecture/#tldr", title: "TL;DR", text: "<p>Use a Hosted agent when you control the execution loop.</p><p>Watch the recording or open the slides.</p>" },
    { location: "sessions/BRK243-agent-architecture/#resources", title: "Resources", text: "<p>Unrelated resources are not evidence.</p>" },
  ]);
  const url = await serve(t, {
    notes: ground, sample: false,
    infer: async (request) => {
      const { notes } = JSON.parse(request.input);
      assert.deepEqual(notes[0].passages, [{ title: "TL;DR", text: "Use a Hosted agent when you control the execution loop." }]);
      assert.deepEqual(request.text.format.schema.properties.component.enum, ["decision"]);
      return { answer: "Hosted agent를 선택합니다.", component: "decision", choice: "hosted", refs: [1] };
    },
  });
  const config = await (await fetch(`${url}/agent.json`)).json();
  assert.equal(config.genui.starters.length, 1);
  const { mode, question } = config.genui.starters[0];
  assert.doesNotMatch(question, /BRK243/);
  const response = await ask(url, mode, { question });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.answer, /Hosted agent/);
  assert.deepEqual(result.sources.map((note) => note.code), ["BRK243"]);
  assert.equal(result.view.options.find((item) => item.id === result.view.choice).title, "Hosted agent");
  assert.equal(result.view.options.length, 3);
});

test("live route rejects unknown evidence without treating an earlier request as a quota limit", async (t) => {
  const url = await serve(t, {
    models: ["gpt-6.1-terra"], sample: false,
    infer: async (request, signal) => {
      assert.equal(request.model, "gpt-6.1-terra");
      assert.equal(request.store, false);
      assert.equal(request.text.format.strict, true);
      assert.equal(signal.aborted, false);
      return { answer: "근거", blocks: [{ kind: "highlight", refs: [9] }] };
    },
  });
  assert.equal((await ask(url, "declarative", { model: "gpt-6.1-terra" })).status, 502);
  assert.equal((await ask(url, "declarative", { model: "gpt-6.1-terra" })).status, 502);
});

test("more than thirty sequential requests are allowed and CopilotKit gets an A2UI activity over AG-UI", async (t) => {
  const url = await serve(t);
  for (let i = 0; i < 31; i++) {
    const response = await ask(url, "controlled");
    assert.equal(response.status, 200);
    await response.json();
  }
  const response = await fetch(`${url}/api/copilotkit/agent/notes/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ threadId: "test-thread", runId: "test-run", state: {}, tools: [], context: [],
      messages: [{ id: "question", role: "user", content: question }],
      forwardedProps: { mode: "declarative", model: "sample" } }),
  });
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const events = (await response.text()).split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
  assert.deepEqual(events.map((event) => event.type), [
    "RUN_STARTED", "STEP_STARTED", "STEP_FINISHED", "STEP_STARTED", "STEP_FINISHED", "ACTIVITY_SNAPSHOT", "RUN_FINISHED",
  ]);
  assert.equal(events.at(-1).result.view.blocks[0].kind, "heading");
  const { operations } = events.find((event) => event.activityType === "ignite.a2ui").content;
  assert.equal(operations[0].version, "v0.9");
  assert.equal(operations[1].updateComponents.components[1].component, "NoteBlock");
});

test("the same two architecture questions yield different visuals grounded in the same note", () => {
  const grounds = [{
    ...notes[0], passages: [{ title: "Architecture", text: "Hosted agents let the team control the execution loop.", anchor: "tldr" }],
  }];
  const [unconstrained, requirement] = demoQuestions(grounds).visualExamples.map((item) => item.question);
  function render(mode, question) {
    const candidates = findNotes(grounds, question);
    return resultFor(mode, sampleDraft(mode, question, candidates), candidates, question);
  }
  const first = render("controlled", unconstrained);
  const next = render("controlled", requirement);
  assert.equal(first.view.component, next.view.component);
  assert.equal(first.view.choice, "prompt");
  assert.equal(next.view.choice, "hosted");
  const comparison = render("declarative", unconstrained).view;
  assert.deepEqual(comparison.blocks.map((block) => block.kind), ["architect-comparison", "architect-ownership"]);
  assert.equal(comparison.options.find((item) => item.id === comparison.choice).team, "지침·도구 정의");
  assert.ok(render("declarative", requirement).view.blocks.some((block) => block.kind === "architect-ownership"));
  const open = render("open", requirement);
  assert.deepEqual(open.sources.map((note) => note.code), ["BRK243"]);
  assert.deepEqual(open.view.diagram.edges, [{ from: "hosted", to: "team" }, { from: "hosted", to: "platform" }]);
  const candidates = findNotes(grounds, requirement);
  const draft = sampleDraft("open", requirement, candidates);
  draft.nodes[1].column = 8;
  assert.throws(() => resultFor("open", draft, candidates, requirement));
});

test("the one-click overview is offered only with all three notes and lays out each topic in order", () => {
  const searchNote = eligibleNotes({
    BRK300: { t: "Foundry IQ", n: "BRK300-foundry-iq", ds: "Search grounding", pr: "done", sb: ["video"] },
  })[0];
  assert.equal(demoQuestions(notes).comparisonQuestion, "");
  const catalog = [...notes, searchNote];
  const { comparisonQuestion } = demoQuestions(catalog);
  const candidates = findNotes(catalog, comparisonQuestion);
  const result = resultFor("open", sampleDraft("open", comparisonQuestion, candidates), candidates, comparisonQuestion);
  assert.deepEqual(result.sources.map((note) => note.code), ["BRK243", "BRK300", "BRK249"]);
  assert.match(result.view.html, /<ol>.*<strong>에이전트 설계<\/strong>.*<strong>근거 검색<\/strong>.*<strong>운영·평가<\/strong>.*<\/ol>/);
});
test("open output is sanitized, restricted to known note placeholders, and escaped", () => {
  const sources = findNotes(notes, question);
  sources[0].summary = "A < B & C";
  const result = resultFor("open", {
    answer: "근거",
    markup: '<section style="color:red"><h2>{{1.title}}</h2><p>{{1.summary}}</p><img alt="decorative"></section>',
  }, sources);
  assert.equal(result.view.html, "<section><h2>Agent architecture</h2><p>A &lt; B &amp; C</p></section>");
  assert.throws(() => resultFor("open", { answer: "근거", markup: "<p>{{99.summary}}</p>" }, sources));
  assert.throws(() => resultFor("open", { answer: "근거", markup: "<p>Not a source</p>" }, sources));
  assert.throws(() => resultFor("declarative", { answer: "근거", blocks: [{ kind: "comparison", refs: [1] }] }, sources));
});

test("Foundry adapter sends the configured deployment and reads completed Responses output", async () => {
  const infer = foundryInference("https://example.openai.azure.com", async () => "fake-token", async (url, request) => {
    assert.equal(url.pathname, "/openai/v1/responses");
    assert.equal(request.headers.Authorization, "Bearer fake-token");
    assert.equal(request.redirect, "error");
    assert.equal(JSON.parse(request.body).model, "gpt-6.1-terra");
    return Response.json({ status: "completed", output: [{ type: "reasoning" }, {
      type: "message", content: [{ type: "output_text", text: '{"answer":"ok","refs":[]}' }],
    }] });
  });
  assert.deepEqual(await infer({ model: "gpt-6.1-terra" }, new AbortController().signal), { answer: "ok", refs: [] });
});
