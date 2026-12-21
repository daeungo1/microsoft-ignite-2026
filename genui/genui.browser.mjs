import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createApp } from "./server.mjs";
import { eligibleNotes } from "./spectrum.mjs";

const notes = eligibleNotes(JSON.parse(await readFile(new URL("../_site/sessions/notes.json", import.meta.url), "utf8")));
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
  const comparison = agent.getByRole("region", { name: /BRK243.*BRK249/ });
  for (const mode of ["controlled", "declarative", "open"]) {
    const result = comparison.locator(`[data-genui-mode=${mode}]`);
    await result.waitFor();
    assert.equal(await result.getByRole("link").count(), 2);
    assert.match(await result.getByRole("link").first().getAttribute("href"), /^\/sessions\/BRK243-/);
  }
  assert.equal(await agent.locator(".icn-spectrum__entry").count(), 1);
  await agent.locator('[data-genui-mode=controlled][data-component=comparison] table').waitFor();
  await agent.locator("[data-genui-mode=declarative] [data-block=highlight]").waitFor();
  const iframe = agent.locator("[data-genui-mode=open] iframe");
  assert.equal(await iframe.getAttribute("sandbox"), "");
  const content = iframe.contentFrame();
  await content.locator("summary").click();
  await content.locator("details[open] p").waitFor();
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
  await agent.getByRole("button", { name: /음성 Agent 노트 펼쳐 보기/ }).click();
  await agent.locator("[data-genui-mode=open] iframe").contentFrame().locator("details").waitFor();
  console.log("Verified three GenUI modes, in-chat follow-up, reload persistence, reset, and starter actions.");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
