import type { DocPage } from './docs';

export const RSI_SECURITY_DOC_PAGE: DocPage = {
  slug: 'rsi-security',
  group: 'ecosystem',
  eyebrow: { ko: '확장 · 자가 개선 & 보안 진단', en: 'Ecosystem · RSI & Security' },
  title: { ko: 'RSI 콘솔, 보안 경계 & /doctor 진단', en: 'RSI Console, Security Guards & /doctor' },
  lead: {
    ko: '자가 개선(RSI)을 격리된 워크트리와 롤백 가드 안에 두고, /doctor 진단과 다층 보안 경계로 로컬 환경을 점검합니다.',
    en: 'Keep self-improvement (RSI) inside isolated worktrees with rollback guards, paired with /doctor checks and layered local security boundaries.',
  },
  sections: [
    {
      heading: { ko: '1. RSI 안전 계층 (Tier 0–3)', en: '1. RSI safety tiers (Tier 0–3)' },
      bullets: {
        ko: [
          '반복 실패 클러스터를 진단해 패치 후보를 만들고, 격리된 Git worktree에서 테스트를 통과한 경우에만 검토 대상으로 올립니다.',
          '위험한 변경은 자동 적용하지 않고 웹 콕핏 RSI 콘솔이나 CLI 승인 절차를 거칩니다.',
          '적용 후 이상 징후가 감지되면 Watchdog가 이전 상태로 되돌립니다.',
        ],
        en: [
          'Diagnoses recurring failure clusters into patch proposals tested inside isolated Git worktrees before review.',
          'Risky modifications never auto-apply; they wait for explicit approval in the Web Cockpit RSI Console or CLI.',
          'Watchdog rolls changes back automatically if post-apply checks degrade.',
        ],
      },
    },
    {
      heading: { ko: '2. /doctor 진단 & 용연 패스포트 키 격리', en: '2. /doctor checks & Yongyeon passport key isolation' },
      code: {
        label: 'Diagnostics & integrity commands',
        content: `/doctor                     # Runtime, SQLite WAL, provider keys, Gateway stamp, passport.key
/doctor --fix               # Clean stale PIDs/scratch and migrate legacy passport_privkey_pem
/doctor --lock-integrity    # Record SHA-256 baseline for configs, skills, and local plugins
/doctor --verify-integrity  # Compare current files against locked SHA-256 digests`,
      },
      bullets: {
        ko: [
          '용연 Ed25519 방문객 패스포트 개인키는 SQLite 평문 컬럼(world_meta.passport_privkey_pem)이 아니라 mode-0600 사이드카 passport.key에 저장합니다.',
          '구버전 평문 키가 남아 있으면 /doctor가 경고하고, /doctor --fix 또는 용연 재시작 시 자동으로 사이드카로 옮긴 뒤 DB 행을 삭제합니다.',
          '실행 영수증(/receipt), 스코프 제한 Agent Identity(/identity), PathGuard, Egress Guard, Hardline 셸 차단 목록이 함께 작동합니다.',
        ],
        en: [
          'Yongyeon Ed25519 visitor passport private keys live in a mode-0600 passport.key sidecar rather than plaintext SQLite world_meta.passport_privkey_pem.',
          'If a legacy plaintext key is detected, /doctor warns and /doctor --fix (or restarting Yongyeon) migrates it to passport.key and deletes the DB row.',
          'Execution receipts (/receipt), scoped Agent Identities (/identity), PathGuard, Egress Guard, and the hardline shell blocklist run together.',
        ],
      },
    },
  ],
};
