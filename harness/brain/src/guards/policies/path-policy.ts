// src/guards/policies/path-policy.ts
// Enterprise Security Policy for System Path & Credential Vault Protection

export interface PathSecurityPolicy {
  /**
   * List of OS system folders (core Windows and POSIX paths)
   */
  systemFolders: string[];

  /**
   * Pattern for core OS areas at arbitrary drive partition level
   */
  dangerousPartitionPattern: RegExp;

  /**
   * Sensitive credential vault folder names (.ssh, .aws, etc.)
   */
  sensitiveVaultFolders: string[];

  /**
   * Sensitive private key and cryptographic certificate extensions
   */
  sensitiveFileExtensions: string[];

  /**
   * Sensitive asymmetric key filenames
   */
  sensitiveKeyNames: string[];
}

export function createDefaultPathSecurityPolicy(): PathSecurityPolicy {
  const systemFolders: string[] = [];

  // 1. Core Windows OS directories (always included for cross-platform consistency)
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

  // 2. POSIX / common system roots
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
    sensitiveVaultFolders: [
      '.ssh',
      '.aws',
      '.gnupg',
      '.azure',
      '.kube',
      '.docker',
      '.config/gh',
      '.config/gcloud',
    ],
    sensitiveFileExtensions: [
      '.pem',
      '.key',
      '.pfx',
      '.p12',
      '.ppk',
      '.kdbx',
      '.jks',
      '.keystore',
      '.token',
    ],
    sensitiveKeyNames: [
      'id_rsa',
      'id_dsa',
      'id_ecdsa',
      'id_ed25519',
      'id_ed25519_sk',
      'id_ecdsa_sk',
      '.npmrc',
      '.pypirc',
      '.netrc',
      '_netrc',
      '.git-credentials',
      'server.token',
      'mcp.json',
      'approval_grants.json',
      'desktop-policy.json',
      'harness-policy.json',
      'rsi-boundary.json',
      'yongyeon.db',
      'yongyeon.db-wal',
      'yongyeon.db-shm',
    ],
  };
}
