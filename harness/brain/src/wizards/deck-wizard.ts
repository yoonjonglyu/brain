// Local-only interactive Action Deck onboarding. Never executes an action or modifies existing registrations.
import readline from 'node:readline';
import type { DeckPrincipal, DeckTransport } from '../kernel/contracts/action-deck.js';
import { defaultActionDeck, type ActionDeckService } from '../modules/action-deck/index.js';
import { configuredLocale } from '../infra/i18n/session-locale.js';
import { ensureCompositionBootstrapped } from '../kernel/bootstrap.js';

const owner: DeckPrincipal = { actorId: 'local-owner', ownerId: 'local-owner', role: 'owner', transport: 'cli' };

export interface DeckWizardOptions {
  service?: ActionDeckService;
  locale?: 'en' | 'ko';
  ask?: (prompt: string) => Promise<string>;
  say?: (line: string) => void;
}

export interface DeckWizardResult {
  created: string[];
  skipped: string[];
  errors: string[];
  bindingId?: string;
  cancelled?: boolean;
}

export async function runInteractiveDeckWizard(options: DeckWizardOptions = {}): Promise<DeckWizardResult> {
  if (!options.service) ensureCompositionBootstrapped();
  const service = options.service ?? defaultActionDeck;
  const ko = (options.locale ?? configuredLocale()) === 'ko';
  const label = (en: string, kr: string) => ko ? kr : en;
  const say = options.say ?? (line => console.log(line));
  const result: DeckWizardResult = { created: [], skipped: [], errors: [] };
  if (!options.ask && !process.stdin.isTTY) {
    const message = label('Action Deck setup requires an interactive local terminal.', '액션덱 설정은 로컬 대화형 터미널에서 실행하세요.');
    say(message);
    return { ...result, errors: [message], cancelled: true };
  }
  const rl = options.ask ? undefined : readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = options.ask ?? ((prompt: string) => new Promise<string>((resolve, reject) => {
    const close = () => reject(new Error(label('Input closed', '입력이 종료되었습니다.')));
    rl!.once('close', close);
    rl!.question(prompt, value => { rl!.off('close', close); resolve(value); });
  }));
  const yes = async (prompt: string) => /^(y|yes)$/i.test((await ask(prompt)).trim());
  try {
    say(label('=== Action Deck setup (local only) ===', '=== 액션덱 초기 설정 (로컬 전용) ==='));
    // Starter discovery is declarative on the handler; control/LLM handlers cannot become default actions.
    const choices = service.listHandlers().filter(h => h.starter && h.category === 'builtin.read' && h.riskTier === 1 && h.executionKind === 'direct');
    if (!choices.length) throw new Error(label('No starter handlers are installed.', '설치된 기본 핸들러가 없습니다.'));
    else {
      const existing = service.listActions(owner, { includeRevoked: true });
      if (!existing.ok) throw new Error(existing.message);
      const current = new Map(existing.data.map(a => [a.slug, a]));
      for (const [i, h] of choices.entries()) {
        const preset = h.starter!;
        const name = label(preset.label, preset.labelKo);
        const old = current.get(preset.slug);
        say(`[${i + 1}] ${name} (${h.id})${old ? ` — ${old.state} / ${label('preserved', '기존 정의 유지')}` : ''}`);
      }
      const raw = (await ask(label('Choose numbers (comma-separated), all, or Enter to skip: ', '등록할 번호(쉼표 구분), all 전체, Enter 건너뛰기: '))).trim();
      if (raw) {
        const ids = raw.toLowerCase() === 'all' ? choices.map((_, i) => i) : [...new Set(raw.split(',').map(s => /^\d+$/.test(s.trim()) ? Number(s.trim()) - 1 : -1))];
        if (ids.some(i => i < 0 || i >= choices.length)) {
          result.errors.push(label('Invalid selection; no actions registered.', '잘못된 선택입니다. 액션을 등록하지 않았습니다.'));
          say(result.errors[result.errors.length - 1]);
        } else {
          const selected = ids.map(i => choices[i]);
          const pending = selected.filter(h => !current.has(h.starter!.slug));
          for (const h of selected.filter(h => current.has(h.starter!.slug))) result.skipped.push(h.starter!.slug);
          if (pending.length) {
            say(label('These read-only actions become visible to existing authorized actors:', '다음 조회 전용 액션은 기존 인가된 사용자에게 노출됩니다:'));
            for (const h of pending) say(`• ${h.starter!.slug} → ${h.id}`);
            if (await yes(label('Register and enable these actions? [y/N] ', '선택한 액션을 등록하고 활성화할까요? [y/N] '))) {
              for (const h of pending) {
                const p = h.starter!;
                // Existing actions (even revoked) are never re-enabled or overwritten.
                const r = service.registerAction(owner, { slug: p.slug, handlerId: h.id, display: { label: label(p.label, p.labelKo) }, enableImmediately: true });
                if (r.ok) result.created.push(r.data.slug);
                else result.errors.push(`${p.slug}: [${r.errorCode}] ${r.message}`);
              }
            }
          }
        }
      }
    }

    const bindings = service.listBindings(owner, { includeDisabled: true });
    if (!bindings.ok) throw new Error(bindings.message);
    say(label('Remote actor bindings (local management only):', '원격 사용자 바인딩 (로컬에서만 관리):'));
    for (const b of bindings.data) say(`• ${b.transport}:${b.actorId} / ${b.channelId ?? '*'} / ${b.allowedRole} / ${b.enabled ? 'enabled' : 'disabled'}`);
    if (await yes(label('Add a scoped messenger actor binding? [y/N] ', '특정 메신저 계정·채널을 등록할까요? [y/N] '))) {
      const transportRaw = (await ask('telegram / slack / discord: ')).trim().toLowerCase();
      if (!['telegram', 'slack', 'discord'].includes(transportRaw)) throw new Error(label('Invalid transport.', '잘못된 메신저입니다.'));
      const transport = transportRaw as DeckTransport;
      const actorId = (await ask(label('Actor/user ID: ', '계정 ID: '))).trim();
      const channelId = (await ask(label('Exact channel/chat ID: ', '채널/채팅 ID(정확한 값): '))).trim();
      const allowedRole = (await ask(label('Role viewer/operator [viewer]: ', '권한 viewer/operator [viewer]: '))).trim().toLowerCase() || 'viewer';
      if (!actorId || !channelId || actorId === '*' || channelId === '*' || !['viewer', 'operator'].includes(allowedRole)) throw new Error(label('Exact actor and channel, viewer/operator required.', '정확한 계정·채널 및 viewer/operator 권한이 필요합니다.'));
      const old = bindings.data.find(b => b.transport === transport && b.actorId === actorId && b.channelId === channelId && !b.actionId && !b.threadId && !b.installationId);
      if (old) {
        say(label('Existing binding preserved; use local deck commands to change or revoke it.', '기존 바인딩을 유지했습니다. 수정·폐기는 로컬 deck 명령을 사용하세요.'));
      } else {
        say(`${transport}:${actorId} / channel=${channelId} / role=${allowedRole}`);
        if (await yes(label('Confirm this exact binding? [y/N] ', '이 범위에만 바인딩을 등록할까요? [y/N] '))) {
          const r = service.bindActor(owner, { transport, actorId, channelId, allowedRole: allowedRole as 'viewer' | 'operator' });
          if (r.ok) result.bindingId = r.data.id;
          else result.errors.push(`[${r.errorCode}] ${r.message}`);
        }
      }
    }
    say(label('Created: ', '등록: ') + (result.created.join(', ') || '-'));
    say(label('Preserved: ', '유지: ') + (result.skipped.join(', ') || '-'));
    for (const error of result.errors) say(error);
    if (result.bindingId) say(label('Binding: ', '바인딩: ') + result.bindingId);
    say(label('Use /deck in the messenger or brain deck list locally. No action was executed.', '메신저에서 /deck 또는 로컬에서 brain deck list를 사용하세요. 액션이 실행된 것은 아닙니다.'));
    say(label(
      'Tip: Add personal app/website shortcuts without JSON via `brain deck add app chrome`, `brain deck add url https://chatgpt.com`, or Web Cockpit Action Deck.',
      '팁: 개인 앱·웹사이트 바로가기는 JSON 없이 `brain deck add app chrome`, `brain deck add url https://chatgpt.com` 또는 웹 콕핏 액션 덱에서 쉽게 추가하세요.'
    ));
    return result;
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : String(error));
    say(label('Setup stopped: ', '설정 종료: ') + result.errors[result.errors.length - 1]);
    return { ...result, cancelled: true };
  } finally { rl?.close(); }
}
