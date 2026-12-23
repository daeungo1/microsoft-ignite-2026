import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createApp } from "./server.mjs";
import { demoQuestions, eligibleNotes } from "./spectrum.mjs";

const index = JSON.parse(await readFile(new URL("../_site/sessions/notes.json", import.meta.url), "utf8"));
const search = JSON.parse(await readFile(new URL("../_site/search/search_index.json", import.meta.url), "utf8"));
const notes = eligibleNotes(index, search.docs);
const { comparisonQuestion, starters, visualExamples } = demoQuestions(notes);
const server = createApp({ notes, models: ["sample"], sample: true }).listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
  await page.addInitScript(() => {
    window.registeredNoteTools = {};
    Object.defineProperty(document, "modelContext", { value: {
      registerTool(definition) { window.registeredNoteTools[definition.name] = definition; },
    } });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.route("**/*", (request) => new URL(request.request().url()).origin === origin
    ? request.continue() : request.abort());
  await page.goto(`${origin}/?view=chat`);
  const agent = page.getByRole("region", { name: "노트 Agent" });
  await agent.getByRole("heading", { name: "Generative UI 노트 Agent" }).waitFor();
  assert.equal(await agent.getByRole("button", { name: "GitHub 로 로그인" }).count(), 0);
  await agent.getByRole("button", { name: "같은 질문으로 비교" }).click();
  await agent.getByRole("button", { name: "세 모드 한 번에 실행" }).click();
  const comparison = agent.getByRole("region", { name: comparisonQuestion, exact: true });
  for (const mode of ["controlled", "declarative", "open"]) {
    const result = comparison.locator(`[data-genui-mode=${mode}]`);
    await result.waitFor();
    await result.getByRole("tab", { name: "근거", exact: true }).click();
    assert.equal(await result.getByRole("link").count(), 2);
    assert.match(new URL(await result.getByRole("link").first().getAttribute("href")).pathname, /^\/sessions\/BRK243-/);
    await result.getByRole("tab", { name: "답변", exact: true }).click();
  }
  assert.equal(await agent.locator(".icn-spectrum__entry").count(), 1);
  await agent.locator('[data-genui-mode=controlled][data-component=comparison] table').waitFor();
  await agent.locator("[data-genui-mode=declarative] [data-block=highlight]").waitFor();
  const iframe = agent.locator("[data-genui-mode=open] iframe");
  assert.equal(await iframe.getAttribute("sandbox"), "");
  const content = iframe.contentFrame();
  await content.locator("summary").first().click();
  await content.locator("details[open] p").first().waitFor();
  await comparison.getByRole("button", { name: "두 노트의 차이 이어보기" }).click();
  const next = agent.getByRole("region", { name: "이 두 노트의 핵심 차이를 읽기 가이드로 정리해 줘" });
  await next.locator("[data-genui-mode=declarative]").waitFor();
  await next.getByRole("tab", { name: "근거", exact: true }).click();
  assert.equal(await next.getByRole("link").count(), 2);
  await next.getByRole("region", { name: "이어서 물어보기" }).waitFor();
  await page.reload();
  await comparison.locator("[data-genui-mode=open]").waitFor();
  await next.locator("[data-genui-mode=declarative]").waitFor();
  assert.equal(await agent.getByRole("combobox", { name: "Generative UI 모드" }).inputValue(), "declarative");
  await agent.getByRole("button", { name: "새 대화" }).click();
  assert.equal(await agent.locator(".icn-spectrum__entry").count(), 0);
  await page.reload();
  await agent.getByRole("heading", { name: "Generative UI 노트 Agent" }).waitFor();
  assert.equal(await agent.locator(".icn-spectrum__entry").count(), 0);
  for (const { question, mode } of starters) {
    const label = { controlled: "Controlled", declarative: "Declarative", open: "Open-ended" }[mode];
    await agent.getByRole("button", { name: `${label} · ${question}`, exact: true }).click();
    const result = agent.getByRole("region", { name: question, exact: true }).locator(`[data-genui-mode=${mode}]`);
    await result.waitFor();
    if (mode === "controlled") {
      assert.equal(await result.getAttribute("data-component"), "decision");
      const options = result.locator(".icn-spectrum__option");
      assert.equal(await options.count(), 3);
      assert.match(await options.filter({ hasText: "추천 선택" }).innerText(), /Hosted agent.*실행 순서/s);
      await agent.getByText("WebMCP 도구 2개 준비됨", { exact: true }).waitFor();
      const selected = await page.evaluate(async () => JSON.parse(
        await window.registeredNoteTools.show_ignite_result_tab.execute({ tab: "evidence" })
      ));
      assert.equal(selected.changed, true);
      assert.equal(await result.getByRole("tab", { name: "근거" }).getAttribute("aria-selected"), "true");
      assert.match(await result.getByRole("link").getAttribute("href"), /\/BRK243-/);
      const refs = await page.evaluate(async () => JSON.parse(
        await window.registeredNoteTools.get_ignite_result_evidence.execute({})
      ));
      assert.deepEqual(refs.sources.map((note) => note.code), ["BRK243"]);
      await result.locator(".icn-spectrum__evidence summary").click();
      const evidence = result.locator(".icn-spectrum__evidence-section");
      assert.match(await evidence.innerText(), /실행 루프를 직접 제어/);
      assert.equal(new URL(await evidence.getByRole("link").getAttribute("href")).hash, "#tldr");
    } else if (mode === "declarative") {
      const steps = result.locator("[data-block=steps] li");
      assert.equal(await steps.count(), 4);
      assert.match(await steps.nth(1).innerText(), /Insights/);
      assert.match(await steps.nth(2).innerText(), /Agent Optimizer/);
      await result.getByRole("tab", { name: "근거" }).focus();
      await page.keyboard.press("ArrowRight");
      const protocol = result.getByRole("tabpanel", { name: "실행 기록" });
      await protocol.getByRole("heading", { name: /CopilotKit.*AG-UI/ }).waitFor();
      await protocol.getByText("A2UI v0.9 메시지 보기").click();
      assert.match(await protocol.locator("code").innerText(), /updateComponents/);
    } else {
      const detail = result.locator("iframe").contentFrame();
      await detail.locator("summary").click();
      const { code, expected } = question.startsWith("Landis")
        ? { code: "BRK244", expected: /Teams Phone Extensibility.*Azure Communication Services/s }
        : { code: "BRK300", expected: /쿼리 분해.*재검색.*Foundry IQ Auto/s };
      assert.match(await detail.locator("details[open] p").innerText(), expected);
      if (code === "BRK244") assert.equal(await detail.locator("ol > li").count(), 3);
      else {
        assert.deepEqual(await detail.locator("dl dt").allTextContents(), ["직접 구현", "Foundry IQ Auto"]);
        assert.match(await detail.locator("blockquote").innerText(), /지식 소스.*평가/);
      }
      await result.getByRole("tab", { name: "근거" }).click();
      assert.ok((await result.getByRole("link").getAttribute("href")).includes(code));
    }
    await agent.getByRole("region", { name: question, exact: true }).getByRole("region", { name: "이어서 물어보기" }).waitFor();
  }
  assert.equal(starters.length, 4);
  const turns = agent.locator(".icn-spectrum__entry");
  assert.equal(await turns.count(), 4);
  assert.equal(await turns.locator(".icn-spectrum__question").count(), 4);
  const accents = await agent.locator(".icn-spectrum__mode").evaluateAll((labels) => labels.map((label) => getComputedStyle(label).color));
  assert.equal(new Set(accents).size, 3);
  for (const [index, example] of visualExamples.entries()) {
    await agent.getByRole("button", { name: example.label, exact: true }).click();
    const turn = agent.getByRole("region", { name: example.question, exact: true }).last();
    const decision = turn.locator('[data-genui-mode="controlled"] [data-recommended]');
    await decision.waitFor();
    assert.match(await decision.innerText(), index === 0 ? /Prompt agent/ : /Hosted agent/);
    const piece = turn.locator(index === 0 ? "[data-block=architect-comparison]" : "[data-block=architect-ownership]");
    await piece.waitFor();
    assert.equal(await piece.locator(".icn-spectrum__tile").count(), index === 0 ? 3 : 2);
    const owners = turn.locator("[data-block=architect-ownership] .icn-spectrum__tile").first();
    assert.match(await owners.innerText(), index === 0 ? /지침·도구 정의/ : /코드·실행 루프 관리/);
    const frame = turn.locator(".icn-spectrum__diagram-frame");
    await frame.waitFor();
    assert.equal(await frame.getAttribute("sandbox"), "");
    const graph = frame.contentFrame().locator("svg[role=img]");
    await graph.waitFor();
    assert.equal(await graph.locator(".icn-diagram__node").count(), 3);
    assert.equal(await graph.locator(".icn-diagram__edge").count(), 2);
    assert.equal(await graph.locator(index === 0 ? "circle" : "rect").count(), 3);
    await turn.getByRole("region", { name: "이어서 물어보기" }).waitFor();
  }
  console.log("Verified real SVG geometry, two distinct A2UI layouts, and the same Controlled template with different choices.");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
