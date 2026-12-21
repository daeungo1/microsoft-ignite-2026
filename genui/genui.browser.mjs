import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createApp } from "./server.mjs";
import { demoQuestions, eligibleNotes } from "./spectrum.mjs";

const index = JSON.parse(await readFile(new URL("../_site/sessions/notes.json", import.meta.url), "utf8"));
const search = JSON.parse(await readFile(new URL("../_site/search/search_index.json", import.meta.url), "utf8"));
const notes = eligibleNotes(index, search.docs);
const { comparisonQuestion, starters } = demoQuestions(notes);
const server = createApp({ notes, models: ["sample"], sample: true }).listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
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
    assert.equal(await result.getByRole("link").count(), 2);
    assert.match(new URL(await result.getByRole("link").first().getAttribute("href")).pathname, /^\/sessions\/BRK243-/);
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
      assert.match(await result.getByRole("link").getAttribute("href"), /\/BRK243-/);
      await result.locator(".icn-spectrum__card").waitFor();
    } else if (mode === "declarative") {
      const steps = result.locator("[data-block=steps] li");
      assert.equal(await steps.count(), 4);
      assert.match(await steps.nth(1).innerText(), /Insights/);
      assert.match(await steps.nth(2).innerText(), /Agent Optimizer/);
    } else {
      const detail = result.locator("iframe").contentFrame();
      await detail.locator("summary").click();
      const { code, expected } = question.startsWith("Landis")
        ? { code: "BRK244", expected: /Teams Phone Extensibility.*Azure Communication Services/s }
        : { code: "BRK300", expected: /쿼리 분해.*재검색.*Foundry IQ Auto/s };
      assert.match(await detail.locator("details[open] p").innerText(), expected);
      assert.ok((await result.getByRole("link").getAttribute("href")).includes(code));
      if (code === "BRK244") assert.equal(await detail.locator("ol > li").count(), 3);
    }
    await agent.getByRole("region", { name: question, exact: true }).getByRole("region", { name: "이어서 물어보기" }).waitFor();
  }
  assert.equal(starters.length, 4);
  console.log("Verified four Ignite-specific starters across the three UI modes, rendered evidence, comparison, follow-up, and tab session.");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
