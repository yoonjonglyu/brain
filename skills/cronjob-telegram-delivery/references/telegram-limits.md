# 텔레그램 Bot API 제한 사항 요약

## 메시지 길이 제한
- **최대 4096자** (UTF-16 코드 유닛 기준)
- 마크다운 파싱 시 엔티티 오프셋도 포함되므로 **실제 안전 마진: 4000자** 권장
- 초과 시 `Message is too long` 에러 (HTTP 400)

## 전송 빈도 제한
- **동일 채팅: 초당 1회** (봇당)
- 동일 채팅 연속 전송 시 `Too Many Requests` (HTTP 429) + `retry_after` 초 단위 대기 필요
- 그룹/채널은 더 관대하나 동일 원칙 적용

## 마크다운/HTML 파싱
- `parse_mode: "MarkdownV2"` 또는 `"HTML"` 지정 시 엔티티 검증 엄격
- 깨진 마크다운(닫히지 않은 태그, 잘못된 이스케이프) → 전송 실패
- **권장: `parse_mode` 미지정(일반 텍스트) 또는 검증된 마크다운만 사용**

## 스레드/토픽 (Forum/Supergroup)
- `message_thread_id` 필수로 토픽 지정 전송 가능
- 토픽 삭제/이동 시 `Message thread not found` (HTTP 400)
- **토픽 의존성 없애려면**: `message_thread_id` 미지정 → 일반 채팅 흐름으로 전송
- 또는 `chat_id`만으로 개인 DM 전송 (`origin` 또는 명시적 user_id)

## 인코딩 이슈
- 텔레그램 API는 **UTF-8** 기반
- 윈도우 `cp949` 콘솔에서 봇 프로세스 실행 시 이모지/특수문자 깨짐
- 해결: `PYTHONIOENCODING=utf-8` 환경변수 또는 `no_agent: true`로 stdout 직전달

## 파일/미디어 전송
- `sendDocument`, `sendPhoto` 등 별도 엔드포인트
- 봇 토큰 권한에 따라 파일 크기 제한 다름 (일반 20MB, 프리미엄 2GB)

## 실무 팁
1. **길이 제한**: 전송 전 `len(text) > 4000` 체크 → 자르기 + "파일에서 확인" 안내
2. **재시도 로직**: 429 에러 시 `retry_after` 대기 후 재시도 (최대 3회)
3. **토픽 독립적 전송**: `deliver: "telegram:CHAT_ID"` 사용, `message_thread_id` 생략
4. **로깅**: 전송 성공/실패, 재시도 횟수, 에러 코드 기록
5. **테스트**: 로컬에서 `python script.py` 실행 → stdout 확인 후 크론잡 등록