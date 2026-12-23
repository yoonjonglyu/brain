# Hermes Agent Architecture Integration

Brain 하네스에 **Nous Research Hermes Agent (Hermes 2 Pro / Hermes 3)**의 핵심 아키텍처 및 자기 수정(Self-Correction) 메커니즘을 흡수하여 에이전트의 코드 편집 신뢰도와 도구 호출 유연성을 엔터프라이즈 급으로 향상시켰습니다.

---

## 🏛️ 흡수된 4대 핵심 아키텍처

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Hermes Absorption Engine                        │
├────────────────────────────────┬───────────────────────────────────────┤
│ 1. Hybrid Tool Call & Thought  │ 2. Precision & Fuzzy Code Editor      │
│    - XML <tool_call> & JSON    │    - CRLF/LF 자동 정규화               │
│    - Markdown ```json 블록 인식│    - 들여쓰기 공백 퍼지 앵커링        │
│    - <thought> / <scratchpad>  │    - replaceLinesAsync (라인 단위)    │
├────────────────────────────────┼───────────────────────────────────────┤
│ 3. Auto Post-Execution Syntax  │ 4. Rich Error & Self-Correction Loop  │
│    - Node.js: node -c 검증     │    - 실패 시 주변 코드 스니펫 추출    │
│    - Python: py_compile 검증   │    - self_correction_hint 자동 생성   │
│    - 구문 오류 즉시 경고 반환 │    - <instruction> 재시도 가이드 주입 │
└────────────────────────────────┴───────────────────────────────────────┘
```

---

## 1. 하이브리드 도구 호출 및 사고 스트림 정규화 (Hybrid Parser)

### 지원 포맷
1. **Brain 표준 XML 포맷**:
   ```xml
   <tool_call skill="editor" skillName="replaceInFileAsync">
     <args>{"filePath":"a.js","targetContent":"...","replacementContent":"..."}</args>
   </tool_call>
   ```
2. **Hermes / OpenAI 스타일 순수 JSON `<tool_call>`**:
   ```xml
   <tool_call>
   {
     "name": "editor.replaceLinesAsync",
     "arguments": { "filePath": "a.js", "startLine": 1, "endLine": 5, "replacementContent": "..." }
   }
   </tool_call>
   ```
3. **Hermes Markdown 코드 블록 도구 호출**:
   ```markdown
   <scratchpad>수정 계획 수립</scratchpad>
   ```json
   {
     "tool": "editor.grepSearchAsync",
     "parameters": { "query": "BrainRunner" }
   }
   ```
4. **Hermes 사고 태그 자동 정규화**:
   - 모델이 `<thought>` 또는 `<scratchpad>`로 출력하더라도 파서는 이를 표준 `thinking` 필드로 투명하게 변환하여 컨텍스트에 유지합니다.

---

## 2. 정밀 & 퍼지 코드 에디터 (`src/agent-tools/editor/`)

기존 단순 문자열 치환의 취약점(줄바꿈 문자 불일치, 탭/스페이스 들여쓰기 차이로 인한 실패)을 해결했습니다.

- **줄바꿈 자동 정규화**: 대상 파일이 `CRLF(\r\n)`이고 모델 입력이 `LF(\n)`이거나 그 반대인 경우에도 투명하게 일치 감지 및 원본 인코딩 보존.
- **들여쓰기 퍼지 앵커링 (Fuzzy Indent Anchoring)**: 공백 수 차이로 인한 매칭 실패 시 라인별 트림 비교를 통해 고유한 앵커 블록을 안전하게 식별하여 치환 (`matchType: 'fuzzy_indent_anchor'`).
- **고속 라인 치환 (`replaceLinesAsync`)**: `startLine`과 `endLine` 범위를 지정하여 검색 실패 위험 없이 정확한 라인 치환 지원.

---

## 3. 자동 구문 무결성 사후 검증 (Auto Post-Execution Verification)

코드를 수정한 직후 백그라운드에서 구문 무결성을 자동 검사합니다.

- **JavaScript / TypeScript**: `node -c <file>` 구문 검증 수행.
- **Python**: `python -m py_compile <file>` 구문 검증 수행.
- **결과 플래그**:
  - 정상: `syntaxVerified: true`
  - 오류 발견: `syntaxVerified: false`, `syntaxError: "<에러 세부내용>"` 반환.
  - 에이전트는 파일 저장 즉시 문법 결함을 인지하고 다음 턴에서 즉각적인 복구(Self-Repair)를 수행합니다.

---

## 4. 풍부한 진단 오류 및 자가 수정 피드백 루프 (Self-Correction Loop)

치환 실패 시 단순 `false` 반환이 아닌, 에이전트가 즉시 수정할 수 있도록 진단 힌트를 제공합니다.

- **실패 진단 반환**:
  ```json
  {
    "success": false,
    "errorType": "PatchTargetNotFound",
    "error": "The specified targetContent could not be found...",
    "hint": "TARGET_NOT_FOUND: Check line endings or whitespace. Here is a preview around similar lines:\n..."
  }
  ```
- **하네스 피드백 자동 주입**:
  - `buildToolFeedbackXml`에서 실패 결과를 감지하면 자동으로 `<instruction>`에 교정 가이드를 주입:
  ```xml
  <instruction>⚠️ TOOL EXECUTION FAILED: Review the &lt;error&gt; and &lt;self_correction_hint&gt; above. Modify your parameters or approach, and retry with a corrected &lt;tool_call&gt; immediately.</instruction>
  ```

---

## 🧪 검증 테스트 스위트

통합 검증은 `scripts/test_hermes_integration.js`를 통해 100% 자동화되어 있습니다.
```bash
node scripts/test_hermes_integration.js
```
- Test 1: Hermes Hybrid Tool Call & Thought Parsing (`<thought>`, `<scratchpad>`, JSON block)
- Test 2: Indent-Fuzzy & Line-Range Patcher (`replaceInFileAsync`, `replaceLinesAsync`)
- Test 3: Auto Post-Execution Syntax Verification (`syntaxError` 감지)
- Test 4: Rich Error Diagnostics & Self-Correction Instruction Generation

---

## 🚀 실제 런타임 E2E 전체 라이프사이클 검증

실제 파일 생성/수정, 문법 검증, 인메모리 REPL 실행, 24/7 비서 태스크, 그리고 HTTP REST & Web Dashboard까지 포함하는 엔드투엔드 전체 라이프사이클 테스트:
```bash
node scripts/test_hermes_e2e.js
```
- **Phase 1: Hermes Precision & Fuzzy Patching + REPL Execution**
  - 실제 버그 코드 작성 (`calculator.js`, `CRLF`)
  - 들여쓰기 공백 퍼지 앵커링 치환 및 `node -c` 자동 구문 검증
  - `editor.executeSnippetAsync`를 통한 런타임 동작 결과(`sum=10`, `product=21`) 검증
  - 의도적 타겟 불일치 시 `PatchTargetNotFound` 및 자가 수정 피드백 루프 검증
- **Phase 2: 24/7 Autonomous Assistant Task Execution**
  - 비서 태스크 큐 등록 (`enqueueTask`) 및 백그라운드 워커 픽업
  - 단일 턴 자율 실행 및 완료 브리핑 기록, 태스크 삭제 생명주기 검증
- **Phase 3: Multi-channel Web Dashboard & REST Gateway API**
  - REST API 기동 및 `/v1/health`, `/v1/skills` (7대 도구) 카탈로그 검증
  - `/v1/sessions/:id/chat` 슬래시 명령어 가로채기 검증
  - 실제 모델 추론 요청 및 토큰 사용량 트래킹 검증 (4,991 tokens)
  - Web Dashboard SPA (`index.html`) 정적 서빙 검증

