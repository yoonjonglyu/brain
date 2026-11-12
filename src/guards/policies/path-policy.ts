// src/guards/policies/path-policy.ts
// Enterprise Security Policy for System Path & Credential Vault Protection

export interface PathSecurityPolicy {
  /**
   * OS 시스템 폴더 목록 (Windows 및 POSIX 핵심 경로)
   */
  systemFolders: string[];

  /**
   * 임의 드라이브 파티션 레벨 핵심 OS 영역 패턴
   */
  dangerousPartitionPattern: RegExp;

  /**
   * 민감 자격증명 저장소 폴더명 (.ssh, .aws 등)
   */
  sensitiveVaultFolders: string[];

  /**
   * 민감 개인키 및 암호화 인증서 확장자
   */
  sensitiveFileExtensions: string[];

  /**
   * 민감 비대칭키 파일명
   */
  sensitiveKeyNames: string[];
}

export function createDefaultPathSecurityPolicy(): PathSecurityPolicy {
  const systemFolders: string[] = [];

  // 1. Windows OS 핵심 디렉터리 (크로스 플랫폼 일관성을 위해 상시 포함)
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const programData = process.env.ProgramData || 'C:\\ProgramData';

  systemFolders.push(
    systemRoot.toLowerCase().replace(/\\/g, '/'),
    programFiles.toLowerCase().replace(/\\/g, '/'),
    programFilesX86.toLowerCase().replace(/\\/g, '/'),
    programData.toLowerCase().replace(/\\/g, '/'),
    'c:/windows',
    'c:/window~1',
    'c:/program files',
    'c:/program files (x86)',
    'c:/progra~1',
    'c:/progra~2',
    'c:/programdata',
    'c:/recovery'
  );

  // 2. POSIX / 공통 시스템 루트
  systemFolders.push(
    '/etc',
    '/boot',
    '/sys',
    '/proc',
    '/dev',
    '/root',
    '/usr/bin',
    '/usr/sbin',
    '/sbin',
    '/bin',
    '/var/run'
  );

  return {
    systemFolders,
    dangerousPartitionPattern: /^[A-Za-z]:\/(windows|winnt|window~1|program files|program files \(x86\)|progra~1|progra~2|programdata|\$recycle\.bin|system volume information|recovery|boot)($|\/)/i,
    sensitiveVaultFolders: ['.ssh', '.aws', '.gnupg', '.azure', '.kube'],
    sensitiveFileExtensions: ['.pem', '.key', '.pfx', '.p12'],
    sensitiveKeyNames: ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'],
  };
}

