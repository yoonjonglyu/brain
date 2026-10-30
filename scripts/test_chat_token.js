// scripts/test_chat_token.js
'use strict';
const BrainServer = require('../src/server/server');
const http = require('http');

async function testChatTokens() {
  const testPort = 3198;
  const server = new BrainServer(testPort);
  await server.start();

  try {
    const payload = JSON.stringify({ message: '안녕! 한 줄로 인사해줘' });
    const res = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/sessions/test-token-session/chat',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      }, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      req.write(payload);
      req.end();
    });

    console.log('\n--- Server Response ---');
    console.log('Status:', res.statusCode);
    console.log('Stats:', res.body.stats);
    console.log('Output:\n', res.body.output);

    if (res.body.stats && res.body.stats.tokens > 0) {
      console.log('\n🎉 토큰 사용량 검증 성공! 총 토큰:', res.body.stats.tokens);
    } else {
      console.error('\n❌ 토큰 사용량이 0이거나 누락되었습니다.');
      process.exit(1);
    }
  } finally {
    server.stop();
  }
}

testChatTokens().catch((err) => {
  console.error('Test error:', err);
  process.exit(1);
});
