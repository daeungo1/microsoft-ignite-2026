import { CopilotKitCore } from "@copilotkit/core";

const runtimes = new Map();

function connect(url) {
  if (!runtimes.has(url)) {
    const core = new CopilotKitCore({ runtimeUrl: url, runtimeTransport: "rest", credentials: "omit" });
    const connection = new Promise((resolve, reject) => {
      let timer;
      const finish = (error, agent) => {
        clearTimeout(timer);
        subscription.unsubscribe();
        if (error) {
          runtimes.delete(url);
          reject(error);
        } else resolve({ core, agent });
      };
      const subscription = core.subscribe({
        onAgentsChanged({ agents }) {
          if (agents.notes) finish(null, agents.notes);
        },
      });
      timer = setTimeout(() => finish(new Error("CopilotKit 연결 시간이 초과되었습니다.")), 15000);
    });
    runtimes.set(url, connection);
  }
  return runtimes.get(url);
}

window.IgniteCopilotKit = {
  async run(apiRoot, { question, mode, model, context, signal, onProgress }) {
    const { core, agent } = await connect(new URL("api/copilotkit", apiRoot).href);
    signal.throwIfAborted();
    const trace = [];
    let operations = [];
    let failure;
    const subscription = agent.subscribe({
      onStepStartedEvent({ event }) {
        trace.push(event.stepName);
        onProgress(event.stepName);
      },
      onActivitySnapshotEvent({ event }) {
        if (event.activityType === "ignite.a2ui") operations = event.content.operations;
      },
      onRunErrorEvent({ event }) { failure = new Error(event.message); },
    });
    const abort = () => agent.abortRun();
    signal.addEventListener("abort", abort, { once: true });
    try {
      agent.setMessages([{ id: crypto.randomUUID(), role: "user", content: question }]);
      const { result } = await core.runAgent({ agent, forwardedProps: { mode, model, context } });
      signal.throwIfAborted();
      if (failure) throw failure;
      if (!result) throw new Error("AG-UI 실행 결과를 받지 못했습니다.");
      return { ...result, trace, a2ui: operations };
    } catch (error) {
      throw failure || error;
    } finally {
      signal.removeEventListener("abort", abort);
      subscription.unsubscribe();
    }
  },
};
