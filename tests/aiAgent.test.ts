import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateKnowledgeAnswerWithFallback,
  KnowledgeAnswerUnavailableError,
} from '../server/aiAgent.ts';

test('knowledge answer falls back when Gemini 4 Hydrogen is unavailable', async () => {
  const requestedModels: string[] = [];
  const answer = await generateKnowledgeAnswerWithFallback(async (model) => {
    requestedModels.push(model);
    if (model === 'gemini-4-hydrogen') {
      throw Object.assign(new Error('503 UNAVAILABLE: high demand'), {
        status: 503,
      });
    }
    return 'fallback answer';
  });

  assert.deepEqual(requestedModels, ['gemini-4-hydrogen', 'gemini-3.8-flash']);
  assert.equal(answer, 'fallback answer');
});

test('knowledge answer does not fall back for non-availability errors', async () => {
  const requestedModels: string[] = [];

  await assert.rejects(
    generateKnowledgeAnswerWithFallback(async (model) => {
      requestedModels.push(model);
      throw new Error('Invalid request');
    }),
    { message: 'Invalid request' }
  );
  assert.deepEqual(requestedModels, ['gemini-4-hydrogen']);
});

test('knowledge answer reports temporary unavailability when both models fail', async () => {
  await assert.rejects(
    generateKnowledgeAnswerWithFallback(async () => {
      throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
    }),
    KnowledgeAnswerUnavailableError
  );
});
