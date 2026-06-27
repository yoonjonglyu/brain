const fs = require('fs');
const path = require('path');


class Logger {
  constructor() {
    // 기본값 설정
    this.logFile = path.join(__dirname, 'app.log');
  }

  /**
   * 로그 저장 경로를 설정합니다.
   * @param {string} customPath - 저장할 로그 파일의 전체 경로
   */
  init(customPath) {
    const dir = path.dirname(customPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.logFile = customPath;
  }
  /**
   * 내부 기록용 프라이빗 메서드
   */
  _write(level, message, data = null) {
    const timestamp = new Date().toISOString();
    const dataString = data ? ` | Data: ${JSON.stringify(data, null, 2)}` : '';
    const logEntry = `[${timestamp}] [${level}] ${message}${dataString}\n`;

    // 콘솔 출력
    if (level === 'ERROR') console.error(logEntry.trim());
    else console.log(logEntry.trim());

    // 파일에 추가
    fs.appendFileSync(this.logFile, logEntry);
  }

  info(message, data) {
    this._write('INFO', message, data);
  }

  warn(message, data) {
    this._write('WARN', message, data);
  }

  error(message, data) {
    this._write('ERROR', message, data);
  }

  debug(message, data) {
    // 디버그 모드일 때만 출력하도록 하려면 환경변수 체크를 추가할 수 있습니다.
    this._write('DEBUG', message, data);
  }
}

module.exports = new Logger();
