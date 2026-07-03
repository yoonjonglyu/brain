const fs = require('fs');
const path = require('path');
const config = require('../config');

class Logger {
  constructor() {
    // 기본 로그 저장 루트 디렉토리
    this.baseLogDir = path.join(process.cwd(), 'data', 'logs');
  }

  /**
   * 로그 저장 루트 경로를 설정합니다.
   * @param {string} baseDir - 로그가 저장될 기본 디렉토리 경로
   */
  init(baseDir) {
    this.baseLogDir = baseDir;
    if (!fs.existsSync(this.baseLogDir)) {
      fs.mkdirSync(this.baseLogDir, { recursive: true });
    }
  }

  /**
   * 현재 시간 기준 로그 파일 경로를 생성합니다.
   * 형식: baseDir/YYYY-MM-DD/log_HH.log
   */
  _getCurrentLogPath() {
    const now = new Date();

    // 날짜 폴더 생성 (YYYY-MM-DD)
    const dateStr = now.toISOString().split('T')[0];
    const dateDir = path.join(this.baseLogDir, dateStr);

    if (!fs.existsSync(dateDir)) {
      fs.mkdirSync(dateDir, { recursive: true });
    }

    // 시간별 파일명 생성 (log_HH.log)
    const hourStr = String(now.getHours()).padStart(2, '0');
    const fileName = `log_${hourStr}.log`;

    return path.join(dateDir, fileName);
  }

  /**
   * 내부 기록용 프라이빗 메서드
   */
  _write(level, message, data = null) {
    const now = new Date();
    const timestamp = now.toISOString();
    const logFile = this._getCurrentLogPath();

    const dataString = data ? ` | Data: ${JSON.stringify(data, null, 2)}` : '';
    const logEntry = `[${timestamp}] [${level}] ${message}${dataString}\n`;

    // 콘솔 출력
    if (level === 'ERROR') console.error(logEntry.trim());
    else console.log(logEntry.trim());

    // 동적으로 결정된 파일에 추가
    fs.appendFileSync(logFile, logEntry);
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
    this._write('DEBUG', message, data);
  }

  devmod(message, data) {
    if (config.get('system.env') === 'development') {
      this._write('DEVMOD', message, data);
    }
  }
}

module.exports = new Logger();