import { EventType } from "@ag-ui/core";
import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import { EventEncoder } from "@ag-ui/encoder";

const catalogId = "https://daeungo1.github.io/microsoft-ignite-2026/a2ui/ignite-notes.json";

export function readRun(body) {
  const parsed = RunAgentInputSchema.safeParse(body);
  if (!parsed.success) return null;
  const { threadId, runId, messages, forwardedProps } = parsed.data;
  const question = messages.findLast((message) => message.role === "user")?.content;
  if (!threadId || !runId || threadId.length > 128 || runId.length > 128 || typeof question !== "string") return null;
  return { threadId, runId, question, mode: forwardedProps?.mode, model: forwardedProps?.model,
    context: forwardedProps?.context };
}

export function a2uiSurface(result, surfaceId) {
  if (result.mode !== "declarative" || !result.view?.blocks.length) return [];
  const children = result.view.blocks.map((_, index) => `block-${index}`);
  const components = [{ id: "root", component: "Column", children }];
  result.view.blocks.forEach((block, index) => {
    components.push({ id: children[index], component: "NoteBlock", kind: block.kind, refs: block.refs });
  });
  return [
    { version: "v0.9", createSurface: { surfaceId, catalogId } },
    { version: "v0.9", updateComponents: { surfaceId, components } },
  ];
}

export function streamRun(res, { threadId, runId }) {
  const encoder = new EventEncoder();
  res.set({ "Content-Type": encoder.getContentType(), "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const emit = (type, fields) => res.write(encoder.encode({ type, ...fields }));
  emit(EventType.RUN_STARTED, { threadId, runId });
  return {
    step(name, work) {
      emit(EventType.STEP_STARTED, { stepName: name });
      return Promise.resolve().then(work).then((value) => {
        if (!res.destroyed) emit(EventType.STEP_FINISHED, { stepName: name });
        return value;
      });
    },
    finish(result) {
      const operations = a2uiSurface(result, runId);
      if (operations.length) emit(EventType.ACTIVITY_SNAPSHOT, {
        messageId: `${runId}-a2ui`, activityType: "ignite.a2ui", content: { operations },
      });
      emit(EventType.RUN_FINISHED, { threadId, runId, result });
      res.end();
    },
    fail(code, message) {
      emit(EventType.RUN_ERROR, { message, code });
      res.end();
    },
  };
}
