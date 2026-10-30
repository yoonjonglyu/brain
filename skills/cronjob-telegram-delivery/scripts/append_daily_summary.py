#!/usr/bin/env python3
"""
저녁 요약 스크립트: 성장일기 파일을 읽어 실제 작업 내역을 동적 요약 생성
- 성장일기 파일 파싱 (완료된 작업, 진행 내역, 실시간 메모)
- 동적 요약 생성 → 파일에 append + stdout 출력(텔레그램 전송)
- no_agent: true + deliver: telegram:8091068428 패턴으로 크론잡 등록
"""

import os
import re
from pathlib import Path
from datetime import datetime, timezone, timedelta

# 경로 설정
DIARY_DIR = Path(r'E:\withc\Documents\GrowthDiary')
KST = timezone(timedelta(hours=9))
TODAY_STR = datetime.now(KST).strftime('%Y-%m-%d')
DIARY_FILE = DIARY_DIR / f'{TODAY_STR}.md'

# 텔레그램 4096자 제한 내 안전 마진
MAX_TELEGRAM_LEN = 4000


def truncate_for_telegram(text: str, max_len: int = MAX_TELEGRAM_LEN) -> str:
    """텔레그램 4096자 제한 내 안전 자르기"""
    if len(text) <= max_len:
        return text
    return text[:max_len] + f"\n\n... (전체 {len(text)}자, 파일에서 확인)"


def parse_completed_tasks(content: str) -> list:
    """성장일기에서 완료된 작업(✅ 체크된 것) 파싱"""
    completed = []
    # ✅ 완료된 작업 패턴: - [x] 또는 ✅ 완료
    patterns = [
        r'- \[[xX]\]\s*(.+)',
        r'✅\s*(.+)',
        r'\[완료\]\s*(.+)',
    ]
    for pattern in patterns:
        matches = re.findall(pattern, content)
        completed.extend([m.strip() for m in matches if m.strip()])
    return completed


def parse_progress_notes(content: str) -> list:
    """실시간 메모/진행 내역 파싱"""
    notes = []
    # 실시간 메모 섹션 찾기
    memo_section = re.search(r'###\s*📝\s*실시간 메모.*?(?=---|\Z)', content, re.DOTALL)
    if memo_section:
        text = memo_section.group(0)
        # 메모 라인 추출
        lines = [l.strip() for l in text.split('\n') if l.strip() and not l.startswith('#') and not l.startswith('>')]
        notes = [l for l in lines if len(l) > 5][:5]  # 상위 5개만
    return notes


def generate_dynamic_summary() -> str:
    """성장일기 읽어서 동적 요약 생성"""
    if not DIARY_FILE.exists():
        return f"📭 {TODAY_STR} 성장일기 파일이 없습니다."

    with open(DIARY_FILE, 'r', encoding='utf-8') as f:
        content = f.read()

    completed = parse_completed_tasks(content)
    notes = parse_progress_notes(content)

    # 요약 구성
    lines = [
        f"# 📋 {TODAY_STR} ({datetime.now(KST).strftime('%a')}) 저녁 정리 리포트",
        "",
        "---",
        "",
        "## 📋 오늘의 핵심 성과",
        ""
    ]

    if completed:
        lines.append("| 영역 | 완료된 작업 |")
        lines.append("|------|-------------|")
        for task in completed[:8]:  # 상위 8개
            # 영역 추출 시도
            area = "작업"
            if any(k in task for k in ['리라이트', '집필', '화', '플롯', '설정']):
                area = "📚 집필"
            elif any(k in task for k in ['법무사', '민법', '형법', '헌법', '조문', '판례']):
                area = "⚖️ 법학"
            elif any(k in task for k in ['사업자', '등록', '통장', '세무', '대출', '계약서']):
                area = "🏢 사업"
            elif any(k in task for k in ['크론', '시스템', 'NotebookLM', '스크립트', '브리핑']):
                area = "⚙️ 시스템"
            elif any(k in task for k in ['운동', '산책', '스트레칭']):
                area = "🏃 운동"
            lines.append(f"| {area} | {task[:60]} |")
    else:
        lines.append("*완료된 작업 체크박스가 없습니다.*")

    if notes:
        lines.extend([
            "",
            "## 📝 진행 메모",
            ""
        ])
        for note in notes:
            lines.append(f"- {note[:100]}")

    lines.extend([
        "",
        "---",
        "",
        "### 🏃‍♂️ **운동 1시간 알림** ⏰",
        "",
        "> **🏃‍♂️ 오늘 저녁 1시간 운동 잊지 마세요!**",
        "> - 🏃‍♂️ 러닝 / 🏋️ 근력 / 🧘 스트레칭 중 택 1",
        "> - 최소 40분 이상 움직임 확보",
        "> - 물 500ml 이상 섭취",
        "",
        "---",
        "",
        f"*자동 생성: {datetime.now(KST).strftime('%H:%M')} KST | 성장일기 기반 동적 요약*"
    ])

    return '\n'.join(lines)


def append_to_diary(summary: str):
    """성장일기 파일에 요약 append"""
    if not DIARY_DIR.exists():
        DIARY_DIR.mkdir(parents=True)

    # 오늘 파일이 없으면 생성
    if not DIARY_FILE.exists():
        with open(DIARY_FILE, 'w', encoding='utf-8') as f:
            f.write(f'# {TODAY_STR} 일지\n\n')

    with open(DIARY_FILE, 'a', encoding='utf-8') as f:
        f.write(f'\n## [오늘의 성과 요약 - 자동 기록]\n')
        f.write(f'{summary}\n')
        f.write(f'\n- 운동 1시간 이상 실천 완료 확인 필요\n')


if __name__ == "__main__":
    summary = generate_dynamic_summary()
    append_to_diary(summary)
    print(truncate_for_telegram(summary))