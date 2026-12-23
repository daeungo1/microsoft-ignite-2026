export const openQuestion = "어떤 Foundry 에이전트부터 쓰면 좋나요?";
export const controlQuestion = "실행 순서를 고정하려면 어떤 에이전트가 맞나요?";

export const architectureChoices = [
  { id: "prompt", title: "Prompt agent", criterion: "지침·도구로 충분할 때", team: "지침·도구 정의", platform: "실행 루프 관리" },
  { id: "harness", title: "Copilot harness", criterion: "스킬·에이전트 파일이 필요할 때", team: "스킬·에이전트 파일 관리", platform: "하네스 관리" },
  { id: "hosted", title: "Hosted agent", criterion: "실행 순서나 프레임워크를 코드로 제어할 때", team: "코드·실행 루프 관리", platform: "실행 인프라 관리" },
];

export const architectureBlocks = ["architect-recommendation", "architect-comparison", "architect-ownership", "architect-constraint"];

const labels = {
  prompt: ["Prompt agent"],
  harness: ["Copilot harness"],
  hosted: ["Hosted agent"],
  team: ["우리 팀", "코드·실행 루프"],
  platform: ["Foundry", "실행 인프라"],
};

export const diagramLabels = Object.keys(labels);

export function architectureIntent(question) {
  const normalize = (value) => value?.trim().replace(/[.!?。！？]+$/, "");
  const actual = normalize(question);
  if ([openQuestion, "우리 팀에 맞는 Foundry 에이전트를 골라줘."].some((item) => actual === normalize(item))) return "explore";
  if ([controlQuestion, "실행 순서를 코드로 고정해야 한다면 Foundry에서 어떤 에이전트를 선택하나요?"]
    .some((item) => actual === normalize(item))) return "ownership";
  return null;
}

export function validateDiagram(draft, intent) {
  const { nodes, edges } = draft;
  const required = intent === "ownership" ? ["hosted", "team", "platform"] : ["prompt", "harness", "hosted"];
  if (!Array.isArray(nodes) || !Array.isArray(edges) || nodes.length !== required.length ||
      edges.length !== 2 || !nodes.every((node) =>
        required.includes(node.label) && ["box", "dot"].includes(node.shape) &&
        Number.isInteger(node.column) && node.column >= 0 && node.column <= 2 &&
        Number.isInteger(node.row) && node.row >= 0 && node.row <= 2) ||
      new Set(nodes.map((node) => node.label)).size !== required.length ||
      new Set(nodes.map((node) => `${node.column}:${node.row}`)).size !== nodes.length ||
      !edges.every(({ from, to }) => from !== to && required.includes(from) && required.includes(to))) return null;

  const links = edges.map(({ from, to }) => [from, to].sort().join(":"));
  const expected = intent === "ownership" ? ["hosted:platform", "hosted:team"] : ["harness:prompt", "harness:hosted"];
  if (!expected.every((link) => links.includes(link))) return null;

  return {
    caption: intent === "ownership" ? "Hosted agent의 관리 책임" : "실행 루프를 맡기는 범위에서 직접 제어하는 범위까지",
    nodes: nodes.map(({ label, column, row, shape }) => ({
      id: label, column, row, shape, lines: labels[label], emphasized: label === draft.choice,
    })),
    edges: edges.map(({ from, to }) => ({ from, to })),
  };
}

export function sampleDiagram(intent) {
  const ownership = intent === "ownership";
  const keys = ownership ? ["hosted", "team", "platform"] : ["prompt", "harness", "hosted"];
  return {
    nodes: keys.map((label, index) => ({
      label, column: ownership ? [1, 0, 2][index] : index, row: ownership ? [0, 2, 2][index] : 1,
      shape: ownership ? "box" : "dot",
    })),
    edges: [{ from: keys[0], to: keys[1] }, { from: ownership ? keys[0] : keys[1], to: keys[2] }],
  };
}
