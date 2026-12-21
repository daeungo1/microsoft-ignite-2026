import express from "express";
import { ManagedIdentityCredential } from "@azure/identity";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { demoQuestions, eligibleNotes, findNotes, noEvidence, requestForModel, resultFor, sampleDraft, validContext, validMode } from "./spectrum.mjs";

const scope = "https://cognitiveservices.azure.com/.default";
const site = fileURLToPath(new URL("../_site/", import.meta.url));

export function createApp({ notes, models, infer, sample = false, sitePath = site, limit = 120, now = Date.now, pagesOrigin = "" }) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });

  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
  const genui = { sample, models, ...demoQuestions(notes) };
  function allowPages(req, res, next) {
    const origin = req.get("origin");
    res.vary("Origin");
    if (pagesOrigin && origin === pagesOrigin) {
      res.set("Access-Control-Allow-Origin", pagesOrigin);
    } else if (req.method === "OPTIONS" || req.get("sec-fetch-site") === "cross-site") {
      return res.status(403).json({ error: "이 사이트에서는 노트 Agent API를 사용할 수 없습니다." });
    }
    next();
  }
  app.get("/agent.json", allowPages, (_req, res) => res.set("Cache-Control", "no-store").json({ genui }));
  app.options("/api/genui", allowPages, (_req, res) => res.set({
    "Access-Control-Allow-Methods": "POST",
    "Access-Control-Allow-Headers": "Content-Type",
  }).status(204).end());

  let calls = [];
  let active = 0;
  app.post("/api/genui", allowPages, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!req.is("application/json")) {
      return res.status(415).json({ error: "이 사이트에서 JSON 요청을 보내 주세요." });
    }
    next();
  }, express.json({ limit: "4kb", inflate: false }), async (req, res) => {
    const { mode, model, question, context } = req.body ?? {};
    if (!validMode(mode) || !models.includes(model) || typeof question !== "string" ||
        !question.trim() || question.length > 500) {
      return res.status(400).json({ error: "모드와 모델을 선택하고 질문을 500자 이내로 입력해 주세요." });
    }
    if (context !== undefined && !validContext(context)) {
      return res.status(400).json({ error: "이전 노트 맥락이 올바르지 않습니다. 새 대화에서 다시 시도해 주세요." });
    }
    const reply = (result) => res.json({ mode, model, sample, ...result });
    const candidates = findNotes(notes, question, context);
    if (!candidates.length) return reply(noEvidence());
    const time = now();
    calls = calls.filter((t) => t > time - 86_400_000);
    if (active >= 2 || calls.length >= limit || calls.filter((t) => t > time - 3_600_000).length >= 30) {
      return res.status(429).json({ error: "공개 데모 호출 한도에 도달했습니다. 나중에 다시 시도해 주세요." });
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]);
    res.once("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      active++;
      calls.push(time);
      const draft = sample ? sampleDraft(mode, question, candidates)
        : await infer(requestForModel(mode, model, question, candidates, context), signal);
      if (!signal.aborted) return reply(resultFor(mode, draft, candidates, question));
      signal.throwIfAborted();
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("GenUI response failed:", error.name, error.status ?? "");
      if (!res.headersSent) res.status(signal.aborted ? 504 : 502).json({
        error: signal.aborted ? "모델 응답 시간이 초과되었습니다." : "모델 응답을 검증하지 못했습니다. 다시 시도해 주세요.",
      });
    } finally {
      active--;
    }
  });
  app.use(express.static(sitePath, { redirect: true }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).json({ error: "요청이 너무 큽니다." });
    if ([400, 415].includes(error.status)) return res.status(error.status).json({ error: "JSON 요청 형식이 올바르지 않습니다." });
    console.error("GenUI request failed:", error.name);
    res.status(500).json({ error: "요청을 처리하지 못했습니다." });
  });
  return app;
}

export function foundryInference(endpoint, token, fetchImpl = fetch) {
  const url = new URL("/openai/v1/responses", endpoint);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".openai.azure.com")) {
    throw new Error("FOUNDRY_ENDPOINT must be an Azure OpenAI HTTPS endpoint");
  }
  return async (body, signal) => {
    const access = await token(signal);
    const response = await fetchImpl(url, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${access}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Object.assign(new Error("Foundry request failed"), { status: response.status });
    const data = await response.json();
    const result = data.status === "completed" && data.output?.find((item) => item.type === "message")
      ?.content?.find((part) => part.type === "output_text")?.text;
    if (typeof result !== "string") throw new Error("Foundry did not return completed structured output");
    return JSON.parse(result);
  };
}

async function main() {
  const sample = process.argv.includes("--sample");
  const sitePath = resolve(process.env.SITE_DIR || site);
  const [index, search] = await Promise.all(["sessions/notes.json", "search/search_index.json"]
    .map(async (path) => JSON.parse(await readFile(resolve(sitePath, path), "utf8"))));
  const notes = eligibleNotes(index, search.docs);
  if (!notes.length) throw new Error("No eligible published session notes; build MkDocs first.");
  const models = sample ? ["sample"] : [...new Set((process.env.FOUNDRY_MODELS || "").split(",").map((name) => name.trim()).filter(Boolean))];
  if (!models.length) throw new Error("Set FOUNDRY_MODELS to provisioned deployment names.");
  let infer;
  if (!sample) {
    if (!process.env.FOUNDRY_ENDPOINT || !process.env.AZURE_CLIENT_ID) throw new Error("Foundry endpoint and managed identity client ID are required.");
    const credential = new ManagedIdentityCredential({ clientId: process.env.AZURE_CLIENT_ID });
    infer = foundryInference(process.env.FOUNDRY_ENDPOINT, async (signal) => {
      const access = await credential.getToken(scope, { abortSignal: signal });
      if (!access?.token) throw new Error("Managed identity did not return a token");
      return access.token;
    });
  }
  const port = Number(process.env.PORT ?? 8080);
  const pagesOrigin = process.env.PAGES_ORIGIN || "";
  if (pagesOrigin && (new URL(pagesOrigin).origin !== pagesOrigin || !pagesOrigin.startsWith("https://"))) {
    throw new Error("PAGES_ORIGIN must be an HTTPS origin without a trailing slash");
  }
  createApp({ notes, models, infer, sample, sitePath, pagesOrigin }).listen(port, sample ? "127.0.0.1" : "0.0.0.0",
    () => console.log(`Ignite notes GenUI listening on ${port} (${sample ? "sample" : "Foundry"})`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
