# Voice stabilization checkpoint (2027-01-01)

This checkpoint covers speech output across Gateway, Yongyeon, Web Cockpit and API. Live Control remains a standalone prototype.

## Verified in this checkpoint: Yongyeon

- `lipsync-engine.js`: long text is queued in bounded chunks; one playback owner and stale callback fencing; browser speech selection requires a local service. Web and mobile use the shared playback path.
- `live-voice.js`: abort HTTP synthesis on disconnected/aborted requests, suppress late output, report explicit local-browser or silent fallback instead of suggesting external fallback.
- `tts-engine.js`: honor configured Gemini model and voice; find audio inline data, include resolved settings in the cache identity, avoid custom backend caching, propagate cancellation to custom URL and Gemini HTTP calls.
- Independent local check: `node --test --test-concurrency=1 apps/yongyeon/tests/voice-playback.test.mjs apps/yongyeon/tests/avatars-voice-live.test.mjs` passed **18/18**. These use synthetic browser/HTTP/provider fixtures. The normal Yongyeon test script now includes the playback suite.
- No production provider call, real microphone, real speaker/device, OS process interruption, or installed Gateway was exercised.

## 2027-01-01 후속 검증

테스트 등록과 체크포인트 정리는 `366fdf5`에 보존했다. 기본 TTS 설정과 발화 권한은 별개다. 모델 카탈로그나 API 키의 존재만으로 발화 또는 원격 전송을 활성화하지 않는다. STT와 Doll/Bot 구조는 이번 변경에서 유지했다.

### 실제 호출 경로와 동작

| 경계 | 동작과 진입점 | 중단 및 실패 처리 |
| --- | --- | --- |
| 용연 `622cef7` | 신사·Live·모바일이 `lipsync-engine.js`를 사용한다. 브라우저 음성은 로컬만 선택한다. 로컬 320자, 서버 420자 이내로 문장 또는 단어 경계에서 나누고 앞선 재생이 끝난 뒤 다음 발화를 시작한다. 서버 합성은 `POST /api/voice/tts`가 담당한다. | 교체·정지 후 이전 콜백과 늦은 디코딩을 폐기한다. 연결이 끊기면 Gemini·사용자 지정 HTTP 요청에 취소 신호를 보낸다. 외부 서비스로 자동 전환하지 않는다. |
| Gateway `75b10ca` | `daemon.ts` → `session-queue.ts` → `replyWithVoiceIfEnabled` → `synthesizeAudioFileAsync` → `sendVoiceToPlatform` 순서로 처리한다. 기존 정책을 유지한다. mirror-voice는 음성 입력, on-request는 음성 입력 또는 명시적 음성 답장 요청에 적용한다. 오디오 전송 수단이 없는 채널은 합성 전에 건너뛴다. | 승인 대기·실패·취소·한도·루프 중지·안전 거절에는 합성하지 않는다. 허가된 중단은 해당 세션의 대기열과 실행 중 합성·전송에 전달한다. 전송 직전 취소 여부와 제공자 인스턴스를 다시 확인한다. Telegram 토픽을 보존한다. 수락 여부가 불명확하면 재전송하지 않는다. |
| API·Cockpit `8c2931e` | `/v1/sessions/:id/chat`, `/chat/stream`의 done 및 `/approve`에서 `speechEligible`을 제공한다. 정상 완료된 비어 있지 않은 답변이 대상이다. 명령, 거절, 중단 및 실패는 제외한다. `app.js`가 전송 시점에 받은 턴을 `companion-ui.js`가 한 번만 소비한다. | 사용자 켜기, 현재 채팅·세션, 화면 표시, 로컬 언어 음성이 모두 필요하다. 새로운 입력·세션 변경·뷰 이탈·숨김·끄기는 이전 발화를 무효화한다. 대기 중인 이전 세션 입력은 새 세션으로 전송하지 않는다. 진행 이벤트, 이력 복원, 최종 이벤트가 없는 스트림은 발화하지 않는다. 이전 API에 이 필드가 없으면 자동 발화하지 않으므로 API와 Cockpit을 함께 갱신한다. |
| Live Control `a2e0d1d` | `apps/live-control`의 독립 서버와 웹 UI에서 POST로 생성하고 같은 세션의 SSE connected/ready를 확인한다. 그 뒤에만 사용자가 마이크·카메라·화면을 각각 켤 수 있다. PCM은 MIME의 rate를 따르며 기본값은 24 kHz다. | 텍스트 입력·interrupted는 예약된 오디오를 즉시 비운다. 같은 중단 프레임의 도구와 음성은 무시한다. 마지막 SSE 응답 종료, 제공자 오류 및 킬스위치는 서버 연결을 정리한다. 생성부터 준비까지 20초 초과, 업로드 오류, SSE 단절 시 브라우저도 장치와 재생을 정리한다. 재연결은 사용자가 새 세션으로 시작하며 이전 장치·턴을 자동 복원하지 않는다. |

### 설정과 장애 재현

- Gateway의 기존 사용자 지정 합성기는 설정에 기록되는 `voice.tts.url`, `cmd`와 다른 이름을 읽었다. 이제 이 두 필드를 우선하고 예전 `customUrl`, `customCmd`를 호환한다. `custom-url`과 `custom-cmd`는 선택한 전송 방식만 사용한다. `custom`은 URL이 있으면 HTTP를 사용하고 실패해도 명령으로 재시도하지 않는다.
- HTTP 사용자 지정 프로토콜은 generic과 openai-compatible(별칭 openai)을 지원한다. 호환 프로토콜에는 명시적 모델이 필요하다. Gateway에서 사용자 지정 키는 `BRAIN_TTS_API_KEY`를 사용한다. 키가 있으면 HTTPS 또는 루프백만 허용하고 리디렉션을 차단한다. Gemini 키는 HTTP 헤더로 전달한다. 오류에 제공자 본문이나 요청 URL을 포함하지 않는다.
- `default`는 기본 음색 선택을 뜻한다. 예컨대 Gateway의 Gemini 기본은 Kore, 용연 기본은 Leda다. 같은 음색이 필요하면 양쪽에서 지원하는 이름을 명시한다. 용연에서는 선택한 백엔드와 설정한 제공자가 일치할 때 해당 모델 설정을 사용한다. 용연 음색 목록과 OS별 실제 설치 음색은 다를 수 있다.
- 테스트는 실제 세션 큐에서 A의 HTTP 합성을 대기시키고 B가 전송을 수락한 직후 응답을 잃게 했다. A 중단 후 A의 전송은 0회, B의 전송은 1회였다. 다른 테스트에서는 실제 Cockpit 전송 함수의 SSE 청크 사이에 세션을 바꾸고 EOF만 있는 응답도 주입했다. Live에서는 16 kHz PCM 두 개를 예약 후 중단하고, 연결 오류 뒤 이전 이벤트를 새 연결에 다시 전달했다. 늦게 허용된 모의 장치는 해제됐다.

### 검증 기록

외부 Node 네트워크 연결을 차단한 별도 작업 복제본에서 임시 홈과 합성 입력을 사용했다. 테스트 병렬도는 1로 제한했다. 변경한 문서 외 26개 파일의 SHA-256을 체크아웃과 대조했다.

| 대상 | 결과 |
| --- | --- |
| 용연 | 패키지에 등록된 전체 136/136 통과. 프로토콜 별칭 추가 후 발화 집중 18/18 재통과 |
| Gateway와 하네스 음성 | Gateway 전체 7/7, 그중 outbound-voice 5/5, 코어 로컬 음성·Live 회귀 4/4 통과 |
| API | 전체 13/13 통과. 첫 실행 12/13에서 시스템 업데이트 dry run이 400을 반환했다. 격리본에 원본의 최근 Git 이력을 로컬로 가져온 뒤 테스트 변경 없이 재실행했다. |
| Cockpit | 자산·프록시 및 Doll/음성 2/2 통과. 전송 함수 테스트 초안에서 SSE 줄바꿈을 이중 이스케이프해 실패했으며 실제 프레임으로 수정 후 재통과했다. |
| Live Control | 브리지·라우트·오케스트레이터 12/12 통과. 실제 브라우저 스크립트를 VM에서 가짜 EventSource, AudioContext 및 장치로 실행했다. |
| 빌드 | 루트 `node harness/brain/scripts/build_workspace.js` 및 `harness/brain/scripts/verify_dist_smoke.js` 통과. 코어·Gateway·API·Live Control 각각 `tsc --noEmit` 통과. 독립 Live Control은 루트 번들에 포함되지 않는다. |

### 남은 작업과 인수 조건

1. **Live 권한을 실제 배포 전에 검증한다.** 독립 서버는 루프백 기본값과 출처 검사를 사용한다. Origin은 사용자 인증이 아니다. 세션 목록·미디어·종료의 소유자와 전체 킬스위치 권한을 별도 검증하고, SSE의 기존 토큰 쿼리를 짧은 수명의 단일 세션 자격으로 교체한다. 다른 사용자의 조회·중단·전송은 전부 거부되어야 한다. 기본 API의 권한 검사가 독립 서버에 자동 적용되지 않는다.
2. **긴 발화의 지연과 비용을 측정한다.** 현재 용연은 순차 문장 합성으로 긴 답변이 여러 요청과 비용을 만들 수 있다. Gateway와 Cockpit에는 기존 600자 상한이 남아 있다. 첫 음성까지의 시간, 문장 사이 공백, 대기 길이, 취소 이후 발생한 비용을 원문·음성 없이 측정하고 요청 수 상한과 사용자 안내를 정한다. 일반 채팅은 최종 응답부터 재생한다. 토큰 단위 실시간 합성과 다르다.
3. **중단 후 원격 효과를 대조한다.** HTTP 중단은 이미 수락한 제공자의 실행과 청구를 되돌리지 않는다. 재시작과 메시지 재전달까지 중복을 막으려면 원본 메시지 ID, 턴, 대상 토픽과 수락 기록을 영속화하고 불명확한 전송은 자동 재생하지 않는다. 용연의 Edge·SAPI·사용자 명령 프로세스 종료와 실제 오디오 장치의 버퍼 소거는 별도 검사한다.
4. **실제 장치와 브라우저 호환성을 확인한다.** 동의를 받은 장치에서 자동 재생 차단, 음성 목록 지연, 음성 합성 종료 이벤트 누락, 모바일 백그라운드 전환과 실제 립싱크 오차를 확인한다. Live에서는 SSE 최초 연결 전 이탈, 업로드 지연, 긴 세션의 네트워크 단절과 수동 재연결을 검증한다. 네이티브 단축키, HUD와 실시간 데스크톱 제어는 별도 단계다.
5. **정체성과 권한을 분리한다.** [Doll/Bot 로드맵](doll-bot/ROADMAP.md)의 단계에 따라 정체성·허용된 음색 연결은 Doll/Bot에서 관리하고 실행 권한은 각 채널에서 확인한다. PersonaBook은 검토·승인된 캐릭터 자료만 제공한다. 이번 작업은 PersonaBook, STT, 운영 설정이나 승인 정책을 변경하지 않았다.

실제 마이크·스피커, 유료 모델, 외부 메신저 전송, 설치된 Gateway 및 운영 데이터는 검증하지 않았다. 전체 하네스의 비음성 테스트는 이번 범위에서 실행하지 않았다.

The Yongyeon implementation was signed locally in `622cef7`. The follow-up registers its regression suite and preserves this checkpoint. No push, release or operational restart was performed.

## 2027-01-02 STT and multi-channel follow-up

The previous checkpoint deliberately left STT unchanged. The subsequent signed `e1eb4bf` incorporates the Gateway/Cockpit review corrections: per-channel `inboundStt` gating before transcription, abort propagation through attachment downloads and local/cloud STT/video analysis, Slack upload reservation/body/completion cancellation, explicit Discord/Slack outbound audio support, configured voice status/TTS API and Cockpit recognition-generation and disabled/fallback guards. The `/voice` and setup/config registry paths expose those settings. No runtime provider choice is inferred merely from the configured chat model.

The Yongyeon follow-up shares `speech-input.js` across Sanctuary, Broadcast Booth, Live Studio and mobile. One owner per document: new capture cancels the old one, a second microphone tap cancels rather than submitting a late result, and only one current final result is consumed. A capture binds the original recipient, view, composer mode/draft, locale or Live session/reset revision. Navigation, target change, mode/language change, new send, booth exit, Live reset, visibility loss and pagehide invalidate the owner before calling browser abort. Idle Live monologue does not start while its microphone is active. Sanctuary/mobile only fill drafts, while valid opt-in Live/Booth input retains the existing immediate send behavior. No claim is made that browser Web Speech is offline or uses the file-STT provider configured in Brain. It can be implemented by the browser's own recognition service; no paid STT or TTS calls were made for these tests.

**Reproduced before the fix:** mocked callbacks from a prior Sanctuary target replaced the new draft, and hiding the page with two overlapping recognizers stopped neither. **Regression tests:** `apps/yongyeon/tests/speech-input.test.mjs` (3/3) drives one-owner/one-result, interim/late callback, cross-surface takeover, cancel/visibility/pagehide/start error and real Sanctuary/Booth form wiring with mocked browser recognition and a renderer dependency stand-in. It also drives Shell Router invalidation. Live and mobile integration use the same controller; mobile inline module syntax and all changed JS syntax passed. A physical microphone, browser speech backend, headset, actual external voice delivery or real live device were not exercised.

**Verified local source and production bundle:** complete Yongyeon package tests **139/139**, Gateway **7/7** suites, API typecheck, Cockpit Doll/STT/TTS regression, Brain workspace build + production dist smoke (4 bundled apps, 10 official plugins). New bundled speech input module SHA-256 matches source. Gateway operational restart/health is separate from these tests; the user-requested restart is performed after the signed source checkpoint. Remote side effects already accepted before cancellation cannot be recalled. Real-device acceptance remains needed: speak, switch recipient/close booth/reset Live, background and return, rapidly tap mic twice, then speak again; old input must not appear or send and current input must remain usable.
