import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ActionDeckStore } from '../../src/infra/action-deck/store.js';
import { ActionDeckService, registerBuiltinDeckHandlers } from '../../src/modules/action-deck/index.js';
import { runInteractiveDeckWizard } from '../../src/wizards/deck-wizard.js';
import { resolveDeckSubcommand, renderDeckHelp } from '../../src/commands/deck.js';
import { OUTBOUND_VOICE_REPLY_MODES, AppConfigSchema } from '../../src/infra/config/schema.js';
import type { DeckPrincipal } from '../../src/kernel/contracts/action-deck.js';
const owner: DeckPrincipal = { actorId:'local-owner', ownerId:'local-owner', role:'owner', transport:'cli' };

test('starter wizard discovers read-only metadata, preserves existing definitions, and binds only after explicit confirmation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'brain-deck-wizard-'));
  const service = new ActionDeckService(new ActionDeckStore(path.join(dir,'deck.db')));
  registerBuiltinDeckHandlers(service);
  const logs: string[] = [];
  const run = async (answers: string[], locale: 'ko'|'en' = 'en') => {
    let i = 0;
    const r = await runInteractiveDeckWizard({ service, locale, say: line => logs.push(line), ask: async () => {
      assert.ok(i < answers.length,'unexpected prompt');
      return answers[i++];
    }});
    assert.equal(i, answers.length);
    assert.deepEqual(r.errors, []);
    return r;
  };
  try {
    // An existing disabled customized action must remain intact.
    const original = service.registerAction(owner,{slug:'host-status',handlerId:'builtin.read.system-status',display:{label:'Custom name'}});
    assert.ok(original.ok);
    assert.ok(service.setActionState(owner,'host-status','revoked').ok);
    const declined = await run(['all','n','n']);
    assert.deepEqual(declined.created,[]);
    const setup = await run(['all','y','y','telegram','actor-test','chat-test','operator','y'],'ko');
    assert.equal(setup.created.length,3);
    assert.deepEqual(setup.skipped,['host-status']);
    assert.ok(setup.bindingId);
    const actions = service.listActions(owner,{includeRevoked:true});
    assert.ok(actions.ok);
    const old = actions.data.find(a=>a.slug==='host-status')!;
    assert.equal(old.state,'revoked');
    assert.equal(old.display.label,'Custom name');
    assert.equal(actions.data.filter(a=>a.state==='enabled').length,3);
    assert.ok(actions.data.every(a=>a.executionKind==='direct' && a.handlerId.startsWith('builtin.read.')));
    const actor:DeckPrincipal={actorId:'actor-test',transport:'telegram',channelId:'chat-test',role:'operator'};
    assert.equal(service.listActions(actor).ok,true);
    assert.equal(service.listActions({...actor,channelId:'unknown'}).ok,false);
    const repeated = await run(['all','y','telegram','actor-test','chat-test','viewer']);
    assert.equal(repeated.created.length,0);
    assert.equal(repeated.skipped.length,4);
    const bindings=service.listBindings(owner);
    assert.ok(bindings.ok);
    assert.equal(bindings.data.length,1);
    assert.equal(bindings.data[0].allowedRole,'operator');
    const rec=service.listInvocations(owner);
    assert.ok(rec.ok);
    assert.equal(rec.data.length,0);
    assert.ok(logs.some(l=>l.includes('액션덱 초기 설정')));
    assert.equal(resolveDeckSubcommand('wizard','remote')?.allowed,false);
    assert.doesNotMatch(renderDeckHelp('remote'), /\/deck setup/);
    assert.match(renderDeckHelp('local'), /\/deck setup/);
  } finally {service.close(); fs.rmSync(dir,{recursive:true,force:true});}
});

test('voice control and configuration share exactly the same supported modes', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'brain-deck-modes-'));
  const service=new ActionDeckService(new ActionDeckStore(path.join(dir,'deck.db')));
  registerBuiltinDeckHandlers(service);
  try {
    for (const [i,mode] of OUTBOUND_VOICE_REPLY_MODES.entries()) {
      const config=AppConfigSchema.safeParse({paths:{root:'.',data:'.',logs:'.',sessions:'.'},voice:{channels:{telegram:{outboundVoiceReply:mode}}}});
      assert.ok(config.success);
      assert.ok(service.registerAction(owner,{slug:`mode-${i}`,handlerId:'builtin.control.voice-channel-policy',input:{platform:'telegram',outboundVoiceReply:mode}}).ok);
    }
    for (const [i,mode] of ['always','voice_only','bad-mode'].entries()) {
      assert.equal(AppConfigSchema.safeParse({paths:{root:'.',data:'.',logs:'.',sessions:'.'},voice:{channels:{telegram:{outboundVoiceReply:mode}}}}).success,false);
      assert.equal(service.registerAction(owner,{slug:`bad-${i}`,handlerId:'builtin.control.voice-channel-policy',input:{platform:'telegram',outboundVoiceReply:mode}}).ok,false);
    }
  } finally {service.close(); fs.rmSync(dir,{recursive:true,force:true});}
});


test('default wizard initializes the composition before discovering starters', async () => {
  await import('../../src/composition/bootstrap.js');
  const output: string[] = [];
  const responses = ['', 'n'];
  const r = await runInteractiveDeckWizard({ locale: 'en', say: line => output.push(line), ask: async () => responses.shift() ?? '' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.created, []);
  assert.equal(responses.length, 0);
  assert.ok(output.some(line => line.includes('builtin.read.system-status')));
  assert.ok(output.some(line => line.includes('builtin.read.gateway-status')));
});
