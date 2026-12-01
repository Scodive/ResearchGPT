import test from 'node:test';
import assert from 'node:assert/strict';
import { designInstruction } from '../skills/researchgpt/scripts/lib/design.mjs';
import { promptFor } from '../skills/researchgpt/scripts/lib/agent.mjs';

test('the same design criteria reach host, in-session, and compact API prompts', () => {
  for (const stage of ['outline', 'paper', 'review']) {
    const instruction = designInstruction(stage);
    assert.match(instruction, /strongest simple alternative/);
    assert.match(instruction, /independent sampling unit/);
    assert.match(instruction, /100\/d percentage points/);
    assert.match(instruction, /neither a detectable effect nor a power calculation/);
    assert.match(instruction, /qualitative or theoretical/);
    for (const api of [true, false]) {
      assert.ok(promptFor(stage, {}, {api}).includes(instruction));
    }
  }
  assert.equal(designInstruction('sources'), '');
  assert.match(designInstruction('review'), /recompute/);
});
