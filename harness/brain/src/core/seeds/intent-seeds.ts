// src/core/seeds/intent-seeds.ts
// Baseline semantic dictionary seeds for intent matching and dynamic skill routing

export const INITIAL_SKILL_SEEDS: Record<string, string[]> = {
  file: [
    '파일', '디렉터리', '폴더', '경로', '워크스페이스', '작업공간', '파일읽기', '파일쓰기', '파일목록',
    'file', 'dir', 'directory', 'folder', 'workspace', 'read', 'write', 'create', 'delete', 'list', 'path',
  ],
  editor: [
    '수정', '편집', '패치', '코드', '교체', '함수', '클래스', '라인', '버그',
    'edit', 'patch', 'replace', 'snippet', 'code', 'refactor', 'fix', 'bug', 'grep', 'search',
  ],
  shell: [
    '실행', '명령', '터미널', '쉘', '스크립트', '테스트', 'npm', 'node', 'python', 'git', '설치',
    'exec', 'run', 'shell', 'bash', 'cmd', 'command', 'terminal', 'test', 'install',
  ],
  git: [
    '커밋', '브랜치', '깃', '로그', '디프', '체크아웃', '머지', '풀', '푸시', '상태',
    'git', 'commit', 'branch', 'log', 'diff', 'status', 'checkout', 'merge', 'stash',
  ],
  system: [
    '시스템', '포트', '메모리', 'cpu', 'gpu', 'ram', '자원', '리소스', '디스크', '프로세스', '의존성', '진단', 'os', '환경', '프로그램',
    '컴퓨터 유즈', '컴퓨터', '화면', '스크린', '스크린샷', '캡처', '클릭', '마우스', '드래그', '스크롤', '타이핑', '단축키', '윈도우', '포커스', '데스크톱', '원격', '포토샵', '크롬', '브라우저', '안티그래비티', '열어', '띄워',
    'system', 'port', 'process', 'dependency', 'diagnostic', 'diagnostics', 'env', 'disk', 'telemetry', 'resources',
    'desktop', 'screen', 'screenshot', 'capture', 'click', 'mouse', 'drag', 'scroll', 'hotkey', 'window', 'focus', 'gui', 'photoshop', 'chrome', 'browser', 'vscode', 'computer use', 'launch',
  ],
  web: [
    '검색', '웹', '조회', 'url', 'http', 'https', 'api', '문서', '다운로드', '페이지',
    '사이트', '홈페이지', '웹사이트', '인터넷', '리서치', '블로그',
    'search', 'web', 'fetch', 'url', 'download', 'scrape', 'browse', 'site', 'website',
  ],
  memory: [
    '기억', '기억해', '기록해', '선호', '규칙', '원칙', '잊어', '삭제해줘', '지난번', '예전에', '히스토리',
    '아톰', '약속', '일정', '스냅샷', '정책', '인박스', '흡수',
    'remember', 'recall', 'forget', 'memory', 'preference', 'history', 'chronicle', 'atom', 'commitment', 'snapshot', 'policy', 'ingest', 'inbox',
  ],
  task: [
    '태스크', '비서', '업무', '백그라운드', '큐', '대기열', '작업등록', '브리핑', '알림',
    '워크트리', '격리',
    'task', 'tasks', 'queue', 'enqueue', 'assistant', 'secretary', 'briefing', 'background', 'worktree',
  ],
  cron: [
    '크론', '크론잡', '스케줄', '예약', '정기', '마다', '매일', '매주', '매시간', '타이머', '수동실행', '재실행',
    'cron', 'cronjob', 'schedule', 'recurring', 'daily', 'weekly', 'hourly', 'remind', 'reminder', 'timer', 'trigger', 'reschedule',
  ],
  skill: [
    '스킬', '워크플로우', '절차', '스킬생성', '스킬저장', '스킬설치', '학습', '가이드',
    'skill', 'skills', 'workflow', 'skill.md', 'install-skill', 'create-skill',
  ],
  clarify: [
    '되물어', '선택해', '질문해', '골라', '명확히', '모호',
    'clarify', 'question', 'confirm', 'choice', 'choose',
  ],
  voice: [
    '음성', '목소리', '음성답장', '음성메시지', '음성설정', '오디오', '비디오', '전사', '발화', '말해', '읽어줘', '듣기', '마이크', '보이스', '킬스위치', '비상정지', '스카이다이브',
    'voice', 'speak', 'tts', 'stt', 'audio', 'video', 'transcribe', 'listen', 'microphone', 'killswitch', 'barge-in', 'hands-free', 'outboundVoiceReply', 'inboundStt',
  ],
  self: [
    '자기', '자신', '자기인식', '설정', '환경설정', '하네스', '역량', '가능여부', '진단', '버전', '문서', '방법론', '상태확인',
    'self', 'self-awareness', 'config', 'settings', 'capabilities', 'harness', 'version', 'diagnostics', 'boundary', 'rsi', 'changelog',
  ],
  deck: [
    '액션덱', '덱', '단축버튼', '원클릭', '타일', '핸들러', '실행기록', '액션초안',
    'deck', 'action-deck', 'action deck', 'tiles', 'handlers', 'invocations', 'assist draft',
  ],
};

export const INITIAL_DOMAIN_SEEDS: Record<string, string[]> = {
  '3d-graphics': ['3d', 'blender', 'mesh', '게임', 'game', 'graphics', 'three.js', 'survivor', '블렌더'],
  'qa-testing': ['test', 'verify', '검증', '테스트', 'assert', 'spec', 'jest', 'mocha', 'vitest'],
  'devops': ['git', 'docker', 'server', 'daemon', 'deploy', '배포', '서버', '게이트웨이', 'k8s', 'kubernetes', 'ci/cd'],
  'web-scraping': ['crawl', 'scrape', 'html', 'dom', 'selector', '크롤링', '스크래핑', 'puppeteer'],
  'security': ['auth', 'jwt', 'token', 'vulnerability', '취약점', '보안', '인증', '권한', 'crypto'],
  'data-analytics': ['data', 'csv', 'pandas', 'sql', 'query', '분석', '데이터', '통계', 'chart', '비주얼'],
  'software-engineering': [
    'code', 'bug', 'refactor', 'function', 'class', 'js', 'ts', 'python',
    '코드', '버그', '리팩토링', '함수', '클래스', '개발', '로직',
    'software-engineering', 'software', 'engineer', 'engineering',
  ],
  'cron': ['cron', 'schedule', 'recurring', '크론', '스케줄', '예약', '정기', '모닝', '브리핑', 'morning', 'briefing'],
};

export const INITIAL_SPECIALIZED_MODEL_SEEDS: Record<string, string[]> = {
  image: ['이미지', '스크린샷', '화면 캡처', '사진', '그림', 'image', 'screenshot', 'visual', 'vision', 'diagram'],
  blender: ['blender', '3d 에셋', 'mesh', 'obj', 'fbx', '블렌더', '3d 메시', '3d 모델링'],
  reasoning: ['심층 추론', '수학 문제', '알고리즘 증명', 'proof', 'deep reasoning', 'theorem'],
};

export const INITIAL_CONVERSATIONAL_SEEDS: Record<string, string[]> = {
  greeting: ['안녕', '안녕하세요', '반가워', '반가워요', '하이', 'hello', 'hi', 'hey', 'good morning'],
  gratitude: ['고마워', '감사', '감사합니다', '수고했어', 'thanks', 'thank you'],
  identity: ['누구니', '자기소개', '너 뭐야', '너는 누구야', 'who are you', 'what can you do'],
  help: ['도움말', '도와줘', 'help'],
  inquiry: ['설명해줘', '이란 뭐야', '뜻이 뭐야', 'what is', 'explain'],
};

export const INITIAL_CONVERSATIONAL_PATTERNS: RegExp[] = [
  /^(안녕|반가워|하이|hello|hi|hey|good\s*(morning|afternoon|evening))/i,
  /^(고마워|감사|수고|thanks|thank\s*you)/i,
  /^(누구니|자기소개|너\s*뭐야|who\s*are\s*you|what\s*can\s*you\s*do)/i,
  /^(도움말|도와줘|help)$/i,
  /^(설명해줘|이란\s*\?|뜻이\s*뭐야|what\s*is|explain)/i,
];

export const INITIAL_METHODOLOGY_ARCHETYPE_SEEDS: Record<string, string[]> = {
  debug: [
    '에러', '오류', '버그', '실패', '크래시', '안돼', '고쳐', '안됨', '죽음', '예외',
    'error', 'bug', 'fix', 'crash', 'fail', 'failing', 'broken', 'traceback', 'exception', 'stack trace', 'exit code',
  ],
  implement: [
    '구현', '추가', '만들', '생성', '신규', '엔드포인트', '기능 추가', '개발해',
    'implement', 'add feature', 'create', 'build', 'endpoint', 'scaffold',
  ],
  refactor: [
    '리팩토링', '분리', '정리', '다이어트', '추출', '모듈화', '개선', '중복 제거',
    'refactor', 'extract', 'split', 'decompose', 'clean up', 'modularize', 'deduplicate',
  ],
  design: [
    '설계', '아키텍처', '플랜', '방안', '비교', '트레이드오프', '전략', '검토', '기획',
    'design', 'architecture', 'plan', 'trade-off', 'tradeoff', 'rfc', 'proposal', 'strategy',
  ],
  investigate: [
    '조사', '분석', '확인', '찾아', '어디', '점검', '감사', '상태', '파악', '왜',
    'analyze', 'inspect', 'audit', 'check', 'investigate', 'trace', 'diagnose', 'status',
  ],
  direct: [
    '번역', '요약', '다듬어', '맞춤법', '계산',
    'translate', 'summarize', 'proofread', 'rephrase',
  ],
};

export const INITIAL_METHODOLOGY_VERIFICATION_SEEDS: Record<string, string[]> = {
  verify_command: [
    'test', 'vitest', 'jest', 'pytest', 'mocha', 'ava', 'go test', 'cargo test', 'node --test',
    'typecheck', 'tsc', 'build', 'compile', 'lint', 'eslint', 'biome', 'check', 'verify',
    'git diff', 'git status',
  ],
  honest_unverified: [
    '검증하지 못', '미검증', '실행할 수 없', '실행 불가', '직접 실행', '로컬에서 실행',
    'not verified', 'unverified', 'could not run', 'unable to run', 'sandbox restriction', 'run locally',
  ],
};

export const INITIAL_INTENT_SEEDS: Record<string, Record<string, string[]>> = {
  skill: INITIAL_SKILL_SEEDS,
  domain: INITIAL_DOMAIN_SEEDS,
  specialized_model: INITIAL_SPECIALIZED_MODEL_SEEDS,
  conversational: INITIAL_CONVERSATIONAL_SEEDS,
  methodology_archetype: INITIAL_METHODOLOGY_ARCHETYPE_SEEDS,
  methodology_verification: INITIAL_METHODOLOGY_VERIFICATION_SEEDS,
};
