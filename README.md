---
description: daeungo1의 Microsoft Ignite 2026 노트 Agent와 Generative UI 데모.
---

# Microsoft Ignite 2026 — GenUI Notes Agent

**daeungo1의 Generative UI 적용 버전**입니다. Ignite 2026 세션 노트를 질문에 따라
비교 표, 읽기 가이드, 펼쳐 보는 화면으로 보여 줍니다. 관심 있는 결과에서 후속 질문으로 탐색을 이어갈 수 있습니다.

📖 **라이브 데모**: [Azure 노트 Agent 열기](https://ignite-notes-genui.bluegrass-71f67654.eastus2.azurecontainerapps.io/?view=chat)

🌐 **GitHub Pages**: [Ignite 세션 노트와 GenUI](https://daeungo1.github.io/microsoft-ignite-2026/)

🗂️ **전체 세션 목록**: [`catalog/SESSIONS.md`](catalog/SESSIONS.md)

## 독립 사이트 설정

- **GitHub Pages**: 이 포크의 **Settings → Pages → Build and deployment**에서 **GitHub Actions**를 선택하고,
  **Settings → Secrets and variables → Actions → Variables**에서 `PAGES_PUBLISH`를 `true`로 설정합니다.
  **Deploy site** 워크플로를 실행하면 Pages 설정에 게시 주소가 표시됩니다.
- **Pages의 노트 Agent**: Actions 변수 `GENUI_BACKEND_URL`에 Azure 앱의 HTTPS 주소를 설정하고,
  Azure 앱의 `PAGES_ORIGIN`에는 Pages origin을 설정합니다. 그러면 Pages에서도 로그인 없이 Azure 모델을 호출합니다.
- **다른 주소**: 도메인이나 호스트를 정한 뒤 [`mkdocs.yml`](mkdocs.yml)의 `site_url`을 바꾸고
  `python tools/build_pages.py`를 실행하면 검색·AI용 사이트 링크도 함께 갱신됩니다.
- **Azure + Foundry**: GitHub Pages와 독립적으로 사이트와 API를 한 주소에서 호스팅합니다.
  세 가지 Generative UI 모드 실행과 배포 방법은 [노트 Agent 안내](docs/agent.md#azure-generative-ui-데모)를 참고합니다.

## 무엇이 들어 있나

| 위치 | 내용 |
|---|---|
| [`catalog/`](catalog/) | 공식 세션 카탈로그 스냅샷 — 1,366개 세션(온라인으로 볼 수 있는 873개가 정리 대상)의 타입·토픽·태그·레벨·발표자·세션 페이지·영상/슬라이드/트랜스크립트 링크 |
| [`docs/sessions/`](docs/sessions/) | 세션 노트 (세션 1개 = 파일 1개) |
| [`docs/themes/`](docs/themes/) | 여러 노트를 묶는 주제 페이지 |
| [`tools/`](tools/) | 카탈로그 수집 · 원문 자료 수집 · 노트 스캐폴드 · 페이지 생성 · 검증 |
| [`.github/copilot-instructions.md`](.github/copilot-instructions.md) | 작성 규약 (근거 등급 · 금지 출처 · 구조) — 사람과 에이전트 공통 기준 |
| [`design/`](design/) | 데이터 소스·디자인 조사와 설계 결정 |

## 기여 — 이슈로 제안, assignee 로 점유

1. **공유할 만한 세션 → [이슈 등록](https://github.com/caldova-kr/microsoft-ignite-2026/issues/new?template=session.yml)** (`[CODE] 제목`, 한 세션 = 한 이슈)
2. **내가 정리할 세션 → assignee 를 나로** (UI · `gh issue edit N --add-assignee @me` · 댓글 `/claim`)
3. **PR `Closes #N`** → 머지되면 사이트에 게시

진행은 [프로젝트 보드](https://github.com/orgs/caldova-kr/projects/1)에서 자동으로 추적됩니다 — assignee 지정 → In Progress, PR 리뷰 요청 → In Review, 머지 → Done. 릴리스 범위는 Milestone([`1.0`](https://github.com/caldova-kr/microsoft-ignite-2026/milestone/1)).

자세한 규칙: [CONTRIBUTING.md](CONTRIBUTING.md)

## 원칙

1. **세션에서 나온 내용만.** 본문 주장은 그 세션의 영상·트랜스크립트·슬라이드로 추적 가능해야 합니다.
2. **메타데이터는 카탈로그가 정답.** 제목·타입·토픽·태그·발표자는 `catalog/sessions.json` 값과 일치해야 하며 CI가 검사합니다.
3. **세션 밖 정보는 분리.** Book of News·Learn 문서는 `세션 외 보충` 블록 안에서 출처와 함께만.
4. **다른 이벤트와 섞지 않기.** [Build 2026 노트](https://github.com/caldova-kr/microsoft-build-2026)와 구조는 같지만 내용은 독립적입니다.

## Quick start

`python` 이 없는 환경(macOS 등)에서는 아래 명령의 `python` 을 모두 `python3` 로 바꿔 씁니다(`python3 -m pip install …`). 영상 캡처에는 ffmpeg, 슬라이드 내보내기에는 PowerPoint(Windows) 또는 LibreOffice + poppler(`pdftoppm`)가 필요합니다.

```bash
pip install -r requirements.txt
python tools/fetch_catalog.py            # 카탈로그 재수집 (선택 — 매일 자동 갱신됨)
python tools/fetch_sources.py KEY01      # 원문 자료 → .cache/sources/KEY01/
gh issue edit <N> --add-assignee @me     # 이슈 점유 후에만 작성
python tools/new_session.py KEY01        # docs/sessions/KEY01-<slug>.md 생성
python tools/build_pages.py              # 생성물 갱신
python tools/validate.py && mkdocs serve # 검증 후 미리보기 http://127.0.0.1:8000
```

`main`에 푸시하면 [Deploy site](.github/workflows/deploy-site.yml)가 검증합니다. GitHub Pages 게시는 `PAGES_PUBLISH=true`일 때만 실행됩니다.

## 사이트 Agent

모든 페이지 우하단 **💬 노트에 물어보기**로 Agent를 엽니다. 홈에서는 **💬 대화 화면**으로 바꿀 수 있습니다(`?view=chat`).
GitHub Pages와 Azure 데모 모두 로그인 없이 Foundry GenUI를 사용할 수 있습니다.
구성도와 두 실행 방식은 [Agent 구조](docs/agent.md)를 참고합니다.

- **실행 순서를 코드로 고정해야 한다면 Foundry에서 어떤 에이전트를 선택하나요?** Controlled 카드에서 Hosted agent 추천과 Prompt agent·Copilot harness의 대안 기준을 확인합니다.
- **Foundry의 운영 트레이스에서 반복 실패를 찾으면 다음 버전까지 어떻게 개선하나요?** Declarative 화면에서 개선 단계를 순서대로 읽습니다.
- **Landis는 Teams 통화를 끊지 않고 어떻게 AI에서 상담원으로 연결했나요?** Open-ended 화면을 펼쳐 실제 연결 방식을 확인합니다.
- **검색을 직접 구현할 때와 Foundry IQ Auto를 쓸 때, 재검색은 누가 관리하나요?** Open-ended 도식에서 앱과 Auto의 관리 범위를 나란히 봅니다.

답변 아래 **이어서 물어보기**에서 다음 질문을 실행할 수 있습니다. 최근 응답 8개는 같은 탭에만 남으며, **새 대화**로 지웁니다.

- 로그인: **GitHub 로 로그인** → VS Code 처럼 GitHub 에서 코드를 입력해 승인합니다(device flow). GitHub 엔드포인트에 CORS 가 없어서 그 두 호출만 비밀값·저장 없는 Azure Functions 중계([`relay/`](relay/README.md))를 거칩니다. 토큰은 탭 안(`sessionStorage`)에만 있고, 모델 호출은 브라우저에서 `api.githubcopilot.com` 으로 바로 가며 본인 premium requests 에서 차감됩니다.
- 지식: MkDocs 가 만드는 `search/search_index.json` 과 `catalog/sessions.json` 만 도구(`get_site_overview` · `search_notes` · `get_note` · `search_catalog` · `get_session`)로 읽습니다. 항상 사이트를 먼저 탐색해 답하고, 노트를 쓰면 다음 배포부터 자동 반영됩니다.
- GEO: 빌드가 [`llms.txt`](docs/llms.txt)(사이트 지도 + 노트 TL;DR)와 [`llms-full.txt`](docs/llms-full.txt)(노트 전문)를 만들어 외부 AI 엔진·에이전트도 같은 근거로 사이트를 읽게 합니다. 노트 frontmatter 의 한 문장 `description` 이 검색 결과 요약(`<meta name="description">`)·`llms.txt`·Agent 개요에 쓰이고, 없으면 `## TL;DR` 인용문을 씁니다.
- 화면: CopilotKit 의 생성형 UI 개념을 따라 도구 실행은 카드로, 세션 추천은 세션 카드(`show_sessions`), 근거는 출처 카드(`show_sources`), 모호한 질문은 선택 버튼(`ask_user_choice`)으로 보여 줍니다. 카드 내용은 모델 텍스트가 아니라 사이트 데이터로 채웁니다.
- 탐색: Agent 가 지금 페이지(선택한 텍스트 포함)를 읽고, 노트 섹션으로 이동·강조하고, 카탈로그 필터를 직접 적용합니다. Material `navigation.instant` 로 레이아웃이 유지되어 **이동해도 대화와 진행 중인 답변이 끊기지 않고**, 한 번의 질문으로 여러 페이지를 넘나들 수 있습니다. 같은 도구를 WebMCP(`document.modelContext`)로도 등록해 브라우저 자체 에이전트가 이 사이트를 쓸 수 있습니다 ([`site-tools.js`](docs/javascripts/site-tools.js)). 로컬에서 이 동작을 볼 때는 `mkdocs serve` 를 씁니다.
- 코드: [`docs/javascripts/chat-agent.js`](docs/javascripts/chat-agent.js)(로직) · [`chat.js`](docs/javascripts/chat.js)(패널) · 테스트 `node --test "tests/*.test.mjs"` · 설계 [`design/2026-11-25-site-chat-agent-design.md`](design/2026-11-25-site-chat-agent-design.md)

## 사이트 완성 로드맵

| 단계 | 목표 | 완료 기준 |
|---|---|---|
| 0. 초안 | 카탈로그 스냅샷 · 탐색기 · 규약 · 검증 · 배포 | ✅ 이 커밋 |
| 1. 세션 제안 | 공유할 세션을 이슈로 등록하고 담당자 점유 | 토픽마다 이슈 확보, 자료 없는 세션은 `triage.yml` `hold` |
| 2. 키노트 | `KEY01`, `KEY02` 노트 | 트랜스크립트 근거로 `done` |
| 3. 토픽별 노트 | Agent Platform · Cloud & AI · Security · Data · Copilot · Microsoft IQ 등 | 토픽마다 대표 세션 노트 `done` |
| 4. 테마 · 리캡 | 노트를 가로지르는 `docs/themes/` 페이지 | 작성된 노트만 근거로 테마 페이지 `done` |
| 5. 빌드 도구 이전 | Material for MkDocs EOL(2027-05-05) 전 Zensical 검토 | hooks·서드파티 플러그인 미사용 상태 유지 → `mkdocs.yml` 그대로 빌드 확인 |

## License

- 세션 노트·분석·표·다이어그램: [CC BY 4.0](LICENSE)
- 세션 카탈로그 및 노트 출처: [caldova-kr/microsoft-ignite-2026](https://github.com/caldova-kr/microsoft-ignite-2026)
- Microsoft 콘텐츠 인용 범위·상표: [NOTICE.md](NOTICE.md)
