#!/usr/bin/env python3
"""
아침 브리핑 전송 스크립트: 성장일기 오늘 날짜 파일 읽어서 텔레그램 전송
- 성장일기 파일 읽기 + 길이 제한(4000자) + print() → telegram:8091068428
- no_agent: true 패턴으로 크론잡 등록
"""

import os
import sys
from pathlib import Path
from datetime import datetime, timezone, timedelta

# 크론 환경에서 stdout 인코딩 보장
os.environ['PYTHONIOENCODING'] = 'utf-8'
os.environ['PYTHONUTF8'] = '1'
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except (AttributeError, OSError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

KST = timezone(timedelta(hours=9))
TODAY_STR = datetime.now(KST).strftime('%Y-%m-%d')
DIARY_DIR = Path(r'E:\withc\Documents\GrowthDiary')
BRIEFING_FILE = DIARY_DIR / f'{TODAY_STR}.md'

MAX_TELEGRAM_LEN = 4000


def truncate_for_telegram(text: str, max_len: int = MAX_TELEGRAM_LEN) -> str:
    """텔레그램 4096자 제한 내 안전 자르기"""
    if len(text) <= max_len:
        return text
    return text[:max_len] + f"\n\n... (전체 {len(text)}자, 파일에서 확인)"


def main():
    if not BRIEFING_FILE.exists():
        print(f"파일 없음: {BRIEFING_FILE}")
        return

    with open(BRIEFING_FILE, "r", encoding="utf-8") as f:
        content = f.read()

    # 아침 브리핑 섹션만 추출 (저녁 요약 제외)
    # 저녁 요약 헤더가 있으면 그 앞까지만
    evening_marker = "## 🌙 저녁 정리"
    if evening_marker in content:
        content = content.split(evening_marker)[0]

    print(truncate_for_telegram(content))


if __name__ == "__main__":
    main()