---
title: 사이트 Agent 구조
description: GitHub Pages용 Copilot 노트 Agent와 Azure Foundry 기반 Generative UI 데모 구성.
---

# 사이트 Agent 구조

이 포크의 GitHub Pages는 **Azure의 노트 Agent API**를 호출합니다. 로그인 없이 Azure의 Foundry 모델을 사용합니다.
홈에서 **💬 대화 화면** 으로 전환하거나, 어느 페이지에서든 오른쪽 아래 버튼으로 엽니다.

## Azure Generative UI 데모

개인 포크의 Azure 빌드는 같은 노트 Agent 패널에서 Foundry 모델을 호출합니다.
방문자는 GitHub 로그인 없이 질문할 수 있습니다. 모델은 `review`/`done` 상태이고
영상·트랜스크립트·슬라이드 근거가 있는 노트의 제목, 요약, 첫 TL;DR 문단과 지정된 본문 구간을 사용합니다.
물어본 내용이 그 근거에 없으면 근거 부족으로 표시합니다.
라이브 Agent는 `gpt-6.3-astra`를 사용합니다. 앱의 시간당·일일 횟수 제한은 없으며,
동시 실행 보호, 응답 시간 제한, Foundry 배포 쿼터는 유지합니다.

### 결과 탭과 브라우저 도구

- **답변**은 카드·비교·도식을 표시합니다. **근거**는 원문 노트 링크를, **실행 기록**은 AG-UI 단계와 Declarative의 A2UI 메시지를 보여 줍니다. 탭을 바꿔도 모델을 다시 호출하지 않습니다.
- `@copilotkit/core`가 Azure의 AG-UI SSE 런타임에 연결합니다. `@ag-ui/core`와 `@ag-ui/encoder`로 입력과 이벤트를 처리합니다.
  Declarative는 A2UI v0.9 `createSurface`·`updateComponents`와 이 사이트의 `Column`·`NoteBlock` 카탈로그로 렌더링합니다.
  Open-ended는 기존 격리 HTML 렌더러를 사용하며 MCP Apps 프로토콜 구현은 아닙니다.
- [WebMCP 지원 브라우저](https://developer.chrome.com/docs/modern-web-guidance/guides/webmcp/webmcp)에서는 결과가 나온 뒤
  `get_ignite_result_evidence`로 근거 노트 링크를 읽고, `show_ignite_result_tab`에 `{"tab":"evidence"}`를 전달해 화면을 바꿀 수 있습니다.
  브라우저 도구가 없는 환경에서도 탭은 직접 선택할 수 있습니다. 이 두 도구는 모델 호출이나 질문 기록을 보내지 않습니다.

### 같은 질문의 세 가지 도식

**세 모드 도식 비교**에서 **조건 없이 추천** 또는 **실행 순서 제어**를 누릅니다.
세 모드 모두 `BRK243`의 같은 근거로 답하되, 모델이 결정할 수 있는 범위가 다릅니다.

| 모드 | 미리 준비한 것 | 화면에서 확인할 것 |
|---|---|---|
| Controlled | 등록된 결정 카드 | 카드 배치는 고정되고, 조건에 따라 강조되는 선택이 달라집니다. |
| Declarative | 비교·추천·관리 범위·조건 A2UI 부품 | 조건이 없으면 선택 기준 비교, 실행 순서가 필수면 추천과 관리 범위를 조합합니다. |
| Open-ended | 노드·연결선과 근거 라벨의 안전 규칙 | 모델이 노드를 배치한 SVG 지도를 생성합니다. 실행 순서 조건에서는 팀과 Foundry의 책임 분기가 나타납니다. |

도식이 답변 탭의 앞에 표시되며, 설명은 아래에 있습니다. **실행 기록**에서 모델이 선택한 구조를 확인할 수 있습니다.

**설계·검색·운영 한눈에**를 누르면 “에이전트는 어떻게 설계하고, 검색하고, 개선하나요?”라는 질문 하나로
아키텍처 선택(`BRK243`), 지식 검색(`BRK300`), 운영·평가(`BRK249`)를 세 모드에서 비교합니다.
서로 다른 Ignite 세션을 이어 읽는 지도이며, 반드시 따라야 하는 제품 파이프라인을 뜻하지 않습니다.
개별 예제는 에이전트 선택, 운영 개선, Teams 상담원 연결(`BRK244`), Foundry IQ Auto 검색으로 바로 시작할 수 있습니다.
같은 질문과 모델로 생성한 세 답변을 한 묶음에서 비교할 수 있습니다. 넓은 화면에서는 나란히 표시합니다.
각 결과의 **모델이 선택한 구조 보기** 또는 **렌더링된 HTML 보기**를 열면, 모델이 화면의 어느 부분을 정했는지 확인할 수 있습니다.

답변 아래 **이어서 물어보기**는 근거 노트의 코드로 다음 질문을 구성합니다. 직접 입력할 때도
«첫 번째 노트»나 «이 두 노트»처럼 앞선 결과를 가리킬 수 있습니다.
«그럼 누가 관리하나요?»도 이전 노트를 우선 참고하지만, 새 주제나 세션 코드가 명확하면 그쪽을 우선합니다.
최근 답변 8개와 모델·모드 선택은 같은 탭의 `sessionStorage`에 남습니다. 새로고침해도 이어지며,
**새 대화**로 답변 기록을 지울 수 있습니다. 서버는 이력을 저장하지 않고, 참조가 필요한 요청에 한해
참조한 답변의 질문 한 개와 노트 코드만 맥락으로 사용합니다.

| 모드 | CopilotKit 데모에서 가져온 패턴 | 노트 Agent에서 확인할 것 |
|---|---|---|
| Controlled | 날씨·주식 카드처럼 개발자가 완성한 컴포넌트 | 노트 카드 또는 비교 표 중 하나를 모델이 고릅니다. 펼쳐 보면 컴포넌트 이름과 노트 코드가 나옵니다. |
| Declarative | A2UI 레스토랑 찾기 화면처럼 정해진 블록의 조합 | 제목·강조·목록·비교 블록의 종류와 순서를 모델이 정합니다. 펼쳐 보면 블록 목록이 나옵니다. |
| Open-ended | 맞춤 HTML 시각화처럼 모델이 화면 구조를 작성 | 모델이 작성한 레이아웃을 격리된 iframe에 표시합니다. 상세 영역이 있으면 펼칠 수 있고, 렌더링된 HTML도 확인할 수 있습니다. |

실행 순서를 제어할 때는 추천 선택과 두 대안을 결정 카드로 보여 줍니다.
반복 실패 개선은 네 단계 흐름으로, Landis 사례는 Teams 통화 → AI 응대 → 같은 통화로 상담원 연결을 도식으로 보여 줍니다.
Foundry IQ 질문에서는 직접 구현과 Auto의 역할을 두 갈래로 나누고, 팀에 남는 책임을 따로 표시합니다.
**근거 발췌 확인**을 펼치면 답변에 제공된 노트 발췌와 해당 절 링크를 볼 수 있습니다.
예를 들어 “Azure Monitor에서는 에이전트가 느릴 때 어떤 지표와 트레이스를 봐야 하나요?”에 대해
도구 호출 트레이스, Application Insights 의존성 맵, AKS의 Redis CPU 신호를 연결한 Ignite 데모를 확인할 수 있습니다.

[Generative UI Spectrum](https://www.copilotkit.ai/generative-ui-spectrum),
[CopilotKit Playground](https://github.com/CopilotKit/generative-ui-playground),
[CopilotKit 구현 예시](https://github.com/CopilotKit/generative-ui)를 참고했습니다.
기존 MkDocs 패널에서 A2UI의 제한된 카탈로그를 사용합니다.
공개 데모의 HTML에는 스크립트·외부 네트워크·모델이 만든 링크를 허용하지 않습니다.

### 로컬 샘플

```powershell
npm ci --prefix genui
npm run build:browser --prefix genui
mkdocs build --strict
node --test "genui/*.test.mjs"
node genui/server.mjs --sample
```

`http://127.0.0.1:8080/?view=chat`에서 열 수 있습니다. 샘플은 실제 공개 노트를 사용하지만
모델을 호출하지 않으며, Azure 배포에서는 자동으로 샘플로 전환하지 않습니다.

### Azure 환경 배포

운영자는 먼저 Azure 구독·리전·리소스 정책과 Foundry 직접 배포 가능한 모델, 버전,
SKU, 용량을 확인합니다. 운영자에게 리소스 생성, 레지스트리 빌드, 역할 할당 권한이 필요합니다.

다음 예에서 `$group`, `$region`, `$foundryRegion`, `$registry`, `$app`, `$imageTag`는
선택한 리소스와 Git 커밋 기반 이미지 태그로 설정합니다. `$modelsJson`은 실제로 확인한
`name`, `version`, `sku`, `capacity` 객체를 담은 JSON 배열 문자열입니다.
라이브 환경과 동일하게 구성하려면 `gpt-6.3-astra`의 실제 카탈로그 버전과 SKU를 입력합니다.

```powershell
az group create -n $group -l $region
az deployment group validate -g $group -f infra/registry.bicep -p "registryName=$registry"
az deployment group create -g $group -f infra/registry.bicep -p "registryName=$registry"
az acr build --registry $registry --image $imageTag --file Dockerfile .
$params = @("appName=$app", "registryName=$registry", "imageTag=$imageTag",
  "foundryLocation=$foundryRegion", "modelDeployments=$modelsJson")
az deployment group validate -g $group -f infra/main.bicep -p @params
az deployment group what-if -g $group -f infra/main.bicep -p @params
az deployment group create -g $group -f infra/main.bicep -p @params --query properties.outputs.appUrl.value -o tsv
```

출력 URL의 `/healthz`, `/agent.json`, `/?view=chat`을 확인합니다. 브라우저에는 Azure
자격 증명이 전달되지 않으며, Container Apps의 관리 ID가 Foundry를 호출합니다.
공개 데모는 콜드 스타트를 줄이기 위해 복제본의 최소·최대값을 1개로 설정합니다.
요청이 없어도 [Consumption 요금](https://learn.microsoft.com/azure/container-apps/billing)이 발생할 수 있습니다.
동시 추론 상한은 2개이며, 시간당·일일 앱 제한은 두지 않습니다.

## GitHub Copilot 기반 정적 사이트 구성

다음은 Azure GenUI 주소 없이 방문자의 GitHub Copilot을 사용하도록 구성할 때의 흐름입니다.

### 한눈에

<figure class="ar-figure" markdown="0">
--8<-- "docs/agent/architecture.svg"
<figcaption>구성도</figcaption>
</figure>

### 왜 이 구조인가

- **서버를 두지 않습니다.** 모델 호출과 도구 실행은 모두 탭 안에서 일어나고, 사이트는 GitHub Pages 정적 파일 그대로입니다.
- **Copilot API 는 브라우저에서 바로 부릅니다.** `api.githubcopilot.com` 의 `/models` · `/chat/completions` 가 CORS 를 열어 두었기 때문입니다.
- **로그인만 relay 를 거칩니다.** GitHub 로그인 엔드포인트(`github.com/login/device/code`, `/login/oauth/access_token`)는 CORS 헤더를 주지 않아 브라우저 스크립트가 응답을 읽을 수 없습니다. WebAssembly 도 같은 브라우저 규칙을 따르므로 우회가 되지 않습니다.

### 로그인

<figure class="ar-figure" markdown="0">
--8<-- "docs/agent/device-flow.svg"
<figcaption>GitHub device flow 로그인 순서</figcaption>
</figure>

- **PAT 를 받지 않습니다.** 붙여 넣는 토큰은 범위 · 만료를 사이트가 통제할 수 없고 노출 시 피해가 커서, GitHub App 승인 방식으로 바꿨습니다.
- **비밀 값이 없습니다.** device flow 는 `client_secret` 이 필요 없어, relay 가 가진 설정은 공개 값인 Client ID 와 허용 origin 목록뿐입니다.
- **토큰은 8시간 뒤 만료됩니다.** 만료 5분 전에 refresh token 으로 갱신하고, 승인 회수는 GitHub **Settings → Applications** 에서 합니다.

### 답하는 방식

<figure class="ar-figure" markdown="0">
--8<-- "docs/agent/agent-loop.svg"
<figcaption>에이전트 루프</figcaption>
</figure>

- **먼저 찾아보고 답합니다.** 시스템 프롬프트는 7줄로 짧게 두고, 무엇을 아는지는 도구(`get_site_overview` 등)로 확인하게 했습니다. 노트가 늘어도 프롬프트는 그대로입니다.
- **사이트에 없는 내용은 답하지 않습니다.** 지식은 빌드 산출물뿐이고, 노트의 상태 · 수치 · 날짜는 노트에 적힌 그대로 답합니다.
- **페이지를 옮겨도 대화가 이어집니다.** Material 의 instant loading 으로 대화 패널과 진행 중인 답변이 유지됩니다.

### 데이터 위치

<figure class="ar-figure" markdown="0">
--8<-- "docs/agent/data.svg"
<figcaption>데이터가 머무는 곳</figcaption>
</figure>

### 사용 기술

| 기술 | 무엇인가 | 이 사이트에서 |
|---|---|---|
| [GitHub Copilot](https://docs.github.com/en/copilot) | GitHub 의 AI 도우미 | 방문자 본인 Copilot 으로 답변 생성 |
| [GitHub App · device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) | 코드 입력으로 사용자 토큰을 받는 로그인 방식 | PAT · `client_secret` 없는 로그인 |
| [Azure Functions Flex Consumption](https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan) | 요청이 있을 때만 실행되는 서버리스 요금제 | 로그인 두 요청만 넘기는 relay |
| [Material 내비게이션](https://squidfunk.github.io/mkdocs-material/setup/setting-up-navigation/) | instant loading(새로 고침 없는 페이지 이동) | 이동 중에도 대화 유지 |
| [Material 검색](https://squidfunk.github.io/mkdocs-material/setup/setting-up-site-search/) | 빌드 때 만드는 검색 인덱스 | Agent 의 노트 지식 (`search_index.json`) |
| [WebMCP](https://github.com/webmachinelearning/webmcp) | 웹 페이지가 브라우저 AI 에이전트에 도구를 내주는 제안 표준 | 페이지 도구를 브라우저 에이전트에도 등록 |
| [llms.txt](https://llmstxt.org/) | AI 도구가 사이트를 읽기 쉽게 요약을 두는 제안 형식 | 같은 지식을 외부 AI 에 제공: [`llms.txt`](llms.txt) · [`llms-full.txt`](llms-full.txt) |

### 제약

- **쓸 수 있는 모델이 제한됩니다.** 제3자 앱(OAuth App · GitHub App)이 받은 사용자 토큰에는 Copilot 기본 모델(gpt-4o 계열 등)만 열리고, 다른 모델은 `model_not_supported` 로 거절됩니다. GitHub 쪽 정책이라 사이트에서 바꿀 수 없습니다.
- **`/responses` 와 GitHub Models(`models.github.ai`)는 쓸 수 없습니다.** 둘 다 CORS 를 열지 않아, 쓰려면 모델 호출 전체를 중계하는 서버가 필요합니다.
- **Copilot 이 없는 계정**은 로그인은 되지만 답변을 받을 수 없습니다.

### 운영

- relay 는 [`relay/deploy.sh`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/relay/deploy.sh) 로 배포합니다. 리소스 이름 · 리전은 실행할 때 넘기고 저장소에는 두지 않습니다.
- relay 주소는 저장소 변수 `AGENT_RELAY_URL` 에 두고, 배포 때 `agent.json` 으로 사이트에 넣습니다. 값이 없으면 Agent 가 "로그인이 아직 설정되지 않았다" 고 안내합니다.
- 설정 순서는 [`relay/README.md`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/relay/README.md) 에 있습니다.

### 소스

| 구성 요소 | 파일 |
|---|---|
| 에이전트 · 도구 · 로그인 (DOM 없음) | [`docs/javascripts/chat-agent.js`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/docs/javascripts/chat-agent.js) |
| 대화 화면 · 홈 전환 | [`docs/javascripts/chat.js`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/docs/javascripts/chat.js) |
| 페이지 도구 · WebMCP | [`docs/javascripts/site-tools.js`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/docs/javascripts/site-tools.js) |
| 로그인 relay (Azure Functions) | [`relay/`](https://github.com/caldova-kr/microsoft-ignite-2026/tree/main/relay) |
| 지식 · `llms.txt` 생성 | [`tools/build_pages.py`](https://github.com/caldova-kr/microsoft-ignite-2026/blob/main/tools/build_pages.py) |
