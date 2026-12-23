// tests/context/compactor-focus.test.ts
// Regression tests verifying focus/anchor preservation across repeated /compact and rolling chat_summary merges

import assert from 'assert';
import test from 'node:test';

process.env.NODE_ENV = 'test';

const { default: budgetManager } = await import('../../src/core/context/budget.js');

test('double compactSessionAsync preserves focus-matching anchor turns without mid-line drift', async () => {
  const session: any = {
    sessionId: 'test-compactor-focus',
    context: { layer: {} },
    history: [],
  };

  for (let i = 1; i <= 12; i++) {
    session.history.push({
      turn: i,
      input:
        i === 1
          ? '결정사항: 내부 API 서비스 포트 번호는 API_PORT=4919 로 고정하자.'
          : i === 2
            ? '결정사항: 결제 트랜잭션 롤백 타임아웃은 300초로 합의했어.'
            : `Step ${i}: 일반 리팩토링 작업 및 로그 점검 #${i} 상세 내역 반복 확인 중입니다.`.repeat(2),
      output:
        i === 1
          ? '확인했습니다. API_PORT=4919 로 고정합니다.'
          : i === 2
            ? '확인했습니다. 결제 롤백 타임아웃 300초 정책을 유지합니다.'
            : `Step ${i} 처리 완료: 특이사항 없이 통과했습니다 #${i}.`.repeat(2),
    });
  }

  const focus = '반드시 API_PORT=4919 와 결제 롤백 300초 유지';
  const r1 = await budgetManager.compactSessionAsync(session, { keepTurns: 3, focusInstruction: focus });
  assert.ok(r1.savedTokens > 0, 'First compact should save tokens');
  assert.strictEqual(session.history.length, 3);
  assert.ok(r1.summary.includes('4919'), `First summary missing 4919:\n${r1.summary}`);
  assert.ok(r1.summary.includes('300'), `First summary missing 300:\n${r1.summary}`);

  // Add 5 more filler turns and compact a second time
  for (let k = 13; k <= 17; k++) {
    session.history.push({
      turn: k,
      input: `후속 UI 점검 작업 #${k}: 버튼 여백과 색상 대비를 확인했습니다.`.repeat(2),
      output: `후속 UI 점검 작업 #${k} 완료: 이상 없습니다.`.repeat(2),
    });
  }

  const r2 = await budgetManager.compactSessionAsync(session, { keepTurns: 2, focusInstruction: focus });
  assert.strictEqual(session.history.length, 2);
  assert.ok(r2.summary.includes('4919'), `Second summary missing 4919:\n${r2.summary}`);
  assert.ok(r2.summary.includes('300'), `Second summary missing 300:\n${r2.summary}`);
  assert.strictEqual(session.history.filter((h: any) => h.turn === 'summary-past').length, 0);
});

test('mergeIntoChatSummary retains [Pinned Focus] across 18 rolling merges within cap', () => {
  const session: any = {
    context: {
      layer: {
        chat_summary: '[Pinned Focus] Keep API_PORT=4919 and rollback=300s',
      },
    },
  };

  for (let i = 1; i <= 18; i++) {
    (budgetManager as any).compactor.mergeIntoChatSummary(
      session,
      `[Turn ${i}] Q: Routine check item number ${i} -> A: All checks green for batch ${i}`,
      600
    );
  }

  const summary = String(session.context.layer.chat_summary || '');
  assert.ok(summary.includes('[Pinned Focus] Keep API_PORT=4919'), `Pinned focus lost:\n${summary}`);
  assert.ok(summary.length <= 600, `Expected length <= 600, got ${summary.length}`);
});
