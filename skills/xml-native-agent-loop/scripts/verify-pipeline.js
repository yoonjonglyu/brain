// verify-pipeline.js
// Verification script for XML-Native agent loop pipeline
// Run with: node verify-pipeline.js

const fs = require('fs');
const path = require('path');

async function verify() {
  const projectRoot = '/e/withc/Documents/coding/brain';
  
  console.log('🔍 Verifying XML-Native Agent Loop Pipeline...\n');
  
  // 1. Check all required files exist
  const requiredFiles = [
    'agent.md',
    'guards/agent-schema.js',
    'guards/output-interceptor.js',
    'harness/index.js',
    'app/engine.js',
    'app/tool.js',
    'prompts/index.js',
    'models/index.js',
    'models/registry.json',
    'models/providers/google.js',
    'models/providers/nvidia.js',
    'roles/index.js'
  ];
  
  console.log('1. Checking required files...');
  for (const file of requiredFiles) {
    const fullPath = path.join(projectRoot, file);
    if (!fs.existsSync(fullPath)) {
      console.log(`   ❌ MISSING: ${file}`);
      process.exit(1);
    }
    console.log(`   ✅ ${file}`);
  }
  
  // 2. Check registry.json default matches a key
  console.log('\n2. Checking registry.json...');
  const registry = JSON.parse(fs.readFileSync(path.join(projectRoot, 'models/registry.json'), 'utf8'));
  if (!registry.models[registry.default]) {
    console.log(`   ❌ Default "${registry.default}" not found in models keys`);
    process.exit(1);
  }
  console.log(`   ✅ default="${registry.default}" matches key`);
  console.log(`   ✅ Models: ${Object.keys(registry.models).join(', ')}`);
  
  // 3. Syntax check all JS files
  console.log('\n3. Syntax checking JS files...');
  const { execSync } = require('child_process');
  const jsFiles = requiredFiles.filter(f => f.endsWith('.js'));
  for (const file of jsFiles) {
    try {
      execSync(`node -c "${path.join(projectRoot, file)}"`, { stdio: 'pipe' });
      console.log(`   ✅ ${file}`);
    } catch (e) {
      console.log(`   ❌ SYNTAX ERROR: ${file}`);
      console.log(e.stdout?.toString());
      console.log(e.stderr?.toString());
      process.exit(1);
    }
  }
  
  // 4. Module load test
  console.log('\n4. Module load test...');
  delete require.cache[require.resolve(path.join(projectRoot, 'models'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'guards/agent-schema'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'harness'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'app/engine'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'app/tool'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'prompts'))];
  delete require.cache[require.resolve(path.join(projectRoot, 'guards/output-interceptor'))];
  
  const modelManager = require(path.join(projectRoot, 'models'));
  const schema = require(path.join(projectRoot, 'guards/agent-schema'));
  const harness = require(path.join(projectRoot, 'harness'));
  const engine = require(path.join(projectRoot, 'app/engine'));
  const tool = require(path.join(projectRoot, 'app/tool'));
  const pb = require(path.join(projectRoot, 'prompts'));
  const interceptor = require(path.join(projectRoot, 'guards/output-interceptor'));
  
  console.log('   ✅ All modules load without error');
  
  // 5. Model manager init test
  console.log('\n5. Model manager init test...');
  await modelManager._initPromise;
  const activeModel = modelManager.activeModelId;
  const hasModel = modelManager.models.has(activeModel);
  console.log(`   activeModelId: ${activeModel}`);
  console.log(`   Model exists in map: ${hasModel}`);
  if (!hasModel) {
    console.log('   ❌ Active model not in models map');
    process.exit(1);
  }
  console.log('   ✅ Model manager initialized correctly');
  
  // 6. Schema validation test
  console.log('\n6. Schema validation test...');
  const testXml = `<agent_response>
  <context_layer>
    <chat_summary>Test</chat_summary>
    <working_memory><item>test</item></working_memory>
    <active_plan><step id="1" done="false">test</step></active_plan>
  </context_layer>
  <thinking>Test reasoning</thinking>
  <final_response>Test complete</final_response>
</agent_response>`;
  
  const validation = schema.safeValidateAgentResponse(testXml);
  if (!validation.success) {
    console.log('   ❌ Schema validation failed:', validation.error?.message);
    process.exit(1);
  }
  console.log('   ✅ Schema validation works');
  console.log(`   ✅ Detected action: ${schema.detectActionType(testXml)}`);
  
  // 7. Harness execute test (with timeout)
  console.log('\n7. Harness execute test...');
  try {
    const output = await harness.execute('coder', 'code-generation', 'test', []);
    const result = schema.safeValidateAgentResponse(output);
    if (!result.success) {
      console.log('   ❌ Harness output validation failed:', result.error?.message);
      process.exit(1);
    }
    console.log('   ✅ Harness returns valid AgentResponse');
    console.log(`   ✅ Action type: ${result.data.tool_call ? 'tool_call' : result.data.final_response ? 'final_response' : 'other'}`);
  } catch (e) {
    console.log('   ❌ Harness execute error:', e.message);
    process.exit(1);
  }
  
  console.log('\n🎉 ALL CHECKS PASSED - Pipeline is ready!');
}

verify().catch(e => {
  console.error('\n💥 Verification failed:', e.message);
  console.error(e.stack);
  process.exit(1);
});