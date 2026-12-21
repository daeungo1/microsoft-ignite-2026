import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp, foundryInference } from "./server.mjs";
import { eligibleNotes, findNotes, resultFor } from "./spectrum.mjs";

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
  assert.deepEqual(config.genui, { sample: true, models: ["sample"] });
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

test("live route uses a bounded request and rejects an unknown evidence id without a sample fallback", async (t) => {
  const url = await serve(t, {
    models: ["gpt-6.1-terra"], sample: false, limit: 1,
    infer: async (request, signal) => {
      assert.equal(request.model, "gpt-6.1-terra");
      assert.equal(request.store, false);
      assert.equal(request.text.format.strict, true);
      assert.equal(signal.aborted, false);
      return { answer: "근거", blocks: [{ kind: "highlight", refs: [9] }] };
    },
  });
  assert.equal((await ask(url, "declarative", { model: "gpt-6.1-terra" })).status, 502);
  assert.equal((await ask(url, "declarative", { model: "gpt-6.1-terra" })).status, 429);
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
