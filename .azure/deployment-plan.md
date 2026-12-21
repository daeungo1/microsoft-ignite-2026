---
title: Ignite 2026 노트 Agent Azure 배포 계획
description: 개인 포크의 노트 Agent에 세 가지 Generative UI 모드를 구성하고 공개 데모로 운영하는 계획입니다.
---

> **Status:** Validated

## 목표 및 범위

[개인 포크](https://github.com/daeungo1/microsoft-ignite-2026)의 MkDocs 사이트와 한국어 노트 Agent를 유지합니다. Azure 빌드에서는 같은 노트 Agent 패널이 운영자 Foundry 배포를 사용합니다. 기존 GitHub Pages에서는 방문자 GitHub 로그인 흐름이 그대로 동작합니다. 기존 Agent는 임시 VM이 아니라 브라우저에서 방문자의 Copilot API를 직접 호출합니다.

## 데모 계약

같은 질문을 세 모드에 보내 한 묶음에서 비교합니다. CopilotKit의 [Generative UI Spectrum](https://www.copilotkit.ai/generative-ui-spectrum)과 [Playground](https://github.com/CopilotKit/generative-ui-playground)를 설계 기준으로 삼되, MkDocs의 기존 DOM과 작은 JSON 계약을 사용합니다. CopilotKit/AG-UI/A2UI 패키지 호환 구현은 아닙니다.

| 모드 | 모델이 결정하는 것 | 런타임의 책임 |
|---|---|---|
| Controlled | 등록된 노트 카드 또는 비교 표 선택 | 미리 만든 전체 컴포넌트에 근거 항목 연결 |
| Declarative | 제목, 목록, 강조, 비교 행을 조합하고 순서 결정 | 제한된 카탈로그와 참조 범위를 검증하고 DOM 구성 |
| Open-ended | HTML 레이아웃과 접을 수 있는 상세 화면을 직접 작성 | 제한된 HTML 검증, 네트워크·스크립트가 없는 별도 sandbox iframe, 외부에 근거 링크 |

서버는 `review`/`done`이며 영상·트랜스크립트·슬라이드 근거가 있는 생성 노트 인덱스만 사용합니다. 모델에는 노트 소개와 제목만 전달하며 방문자가 보내는 출처 URL과 모델이 만든 URL은 사용하지 않습니다. 사실이 확인되지 않으면 UI 대신 근거 부족으로 표시합니다. 결정 과정은 각 답변에서 선택 모드, 모델 또는 샘플, 근거 링크로 확인합니다.

## Azure 구성 및 배포 조건

작은 공개 POC로 시작합니다. 앱과 이미지 레지스트리는 East US 2, 모델은 두 후보가 직접 배포 가능한 East US를 사용합니다. Bicep으로 전용 리소스 그룹과 레지스트리를 먼저 만들고, 이미지 빌드 후 애플리케이션을 배포합니다. 한 컨테이너가 MkDocs와 API를 같은 HTTPS origin으로 제공합니다. App Service 고정 플랜 대신 Azure Container Apps Consumption을 사용해 데모가 유휴 상태일 때 0개로 축소합니다. 상위 저장소 Pages는 변경하지 않습니다.

| 리소스 | 수량 | 비용 및 사용량 조건 | 사전 확인 |
|---|---:|---|---|
| `Microsoft.ContainerRegistry/registries` | 1 | Basic, 관리자 계정 비활성 | 정책/이름 |
| `Microsoft.ManagedIdentity/userAssignedIdentities` | 1 | 레지스트리 pull 및 Foundry 추론 | 역할 할당 권한 |
| `Microsoft.App/managedEnvironments` | 1 | Consumption 워크로드 | East US 2 환경 1/50개 사용, 배포 후 2/50 |
| `Microsoft.App/containerApps` | 1 | 0–1 replica, 0.5 vCPU / 1 GiB | 플랫폼 정책과 HTTPS ingress |
| `Microsoft.CognitiveServices/accounts` | 1 | Microsoft Foundry Azure OpenAI, 로컬 인증 비활성 | 리소스 및 데이터 거주 정책 |
| `Microsoft.CognitiveServices/accounts/deployments` | 2 | Global Standard, 모델별 용량 10 | Terra `2026-10-26` 100/1,000 사용, Luna `2026-09-22` 240/1,000 사용 |

디바이스 코드 로그인 후 ARM 읽기와 쿼터 조회를 확인했습니다. East US에서 직접 배포 가능한 이름은 `gpt-6.1-terra` 및 `gpt-6-luna`입니다. `gpt-6.1-luna`는 확인한 리전 카탈로그에 없어, 데모에는 실제 이름 `gpt-6-luna`를 표시합니다.

익명 요청에는 본문·토큰·시간·동시성·인스턴스별 호출량 한도를 적용합니다. 인스턴스 재시작 시 앱 한도는 초기화되므로 실제 공개 행사 전에는 Azure 예산 알림, 관리형 쿼터 및 필요시 영속적인 게이트웨이 한도를 적용합니다. 사용자의 질문과 모델 응답은 앱 로그에 남기지 않습니다. 예산 알림은 지출을 강제로 중단하지 않습니다.

## 검증 순서

1. MkDocs 검증, 기존 Node/Python 테스트, 세 모드 API 계약과 브라우저 렌더링을 확인합니다.
2. Bicep을 컴파일한 뒤 인증이 복구되면 용량 점검, 리소스 그룹 검증·what-if를 실행합니다.
3. 실제 배포 후 방문자 로그아웃 상태에서 세 모드, 출처 링크, 모델 이름, 요청 한도를 확인합니다.

## 7. Validation Proof

2026-12-21: `az deployment sub validate` 및 `az deployment sub what-if`로
`infra/bootstrap.bicep`를 검증했습니다. 미리보기는 전용 리소스 그룹·레지스트리 생성 2건뿐입니다.
`az deployment group validate` 및 `az deployment group what-if`로 `infra/main.bicep`도 검증했습니다.
미리보기는 생성 8건이며 기존 레지스트리는 변경하지 않습니다.

- [ ] All validation checks pass
  - [x] 런타임: 애플리케이션 엔진과 Linux 컨테이너 런타임 모두 Node.js 24.
  - [x] 빌드된 노트 인덱스의 `BRK243`·`BRK249`로 Controlled 비교 표, Declarative 블록 조합, Open-ended 접이식 HTML의 샘플 계약을 검증.
  - [x] Open-ended HTML 정제·출처 검증 및 Foundry Responses 어댑터 테스트 통과. 어댑터는 모의 Foundry 응답으로 검증.
  - [x] [포크 CI](https://github.com/daeungo1/microsoft-ignite-2026/actions/runs/50809442511)에서 HTTP 계약, Chromium 세 모드 비교, Docker 이미지 빌드, Bicep 컴파일 통과.
  - [x] `az bicep build --file infra/registry.bicep --stdout` 및 `az bicep build --file infra/main.bicep --stdout` 통과.
  - [x] ARM 인증, 배포 권한 조회, 모델 SKU·버전·쿼터 및 지역 환경 수 확인.
  - [x] 대상 리소스 그룹에 `validate`/`what-if` 적용.
  - [ ] 실제 Azure URL과 Foundry 추론 확인.
