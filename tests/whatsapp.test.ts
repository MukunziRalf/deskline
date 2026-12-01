import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  getWhatsAppStatus,
  sendWhatsAppText,
  verifyWhatsAppWebhookSignature,
  verifyWhatsAppWebhookSubscription,
} from '../server/whatsapp.ts';

const variableNames = [
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_BUSINESS_ID',
  'WHATSAPP_GRAPH_API_VERSION',
  'WHATSAPP_CALL_GATEWAY_URL',
  'WHATSAPP_CALL_GATEWAY_SECRET',
  'APP_URL',
];

function withEnvironment(
  values: Record<string, string>,
  run: () => void | Promise<void>
): Promise<void> {
  const previous = Object.fromEntries(
    variableNames.map((name) => [name, process.env[name]])
  );
  for (const name of variableNames) delete process.env[name];
  Object.assign(process.env, values);
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const name of variableNames) {
        const value = previous[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
}

test('WhatsApp webhook verification requires the configured token', async () => {
  await withEnvironment({ WHATSAPP_VERIFY_TOKEN: 'verify-me' }, () => {
    assert.equal(
      verifyWhatsAppWebhookSubscription({
        mode: 'subscribe',
        token: 'verify-me',
        challenge: 'challenge-value',
      }),
      'challenge-value'
    );
    assert.equal(
      verifyWhatsAppWebhookSubscription({
        mode: 'subscribe',
        token: 'wrong-token',
        challenge: 'challenge-value',
      }),
      null
    );
  });
});

test('WhatsApp webhook signature verifies the exact raw payload', async () => {
  await withEnvironment({ WHATSAPP_APP_SECRET: 'app-secret' }, () => {
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
    const signature = `sha256=${crypto
      .createHmac('sha256', 'app-secret')
      .update(rawBody)
      .digest('hex')}`;
    assert.equal(verifyWhatsAppWebhookSignature(rawBody, signature), true);
    assert.equal(
      verifyWhatsAppWebhookSignature(
        Buffer.from('{"object":"different"}'),
        signature
      ),
      false
    );
    assert.equal(verifyWhatsAppWebhookSignature(rawBody, 'invalid'), false);
  });
});

test('WhatsApp status exposes setup state without credentials', async () => {
  await withEnvironment(
    {
      WHATSAPP_ACCESS_TOKEN: 'private-token',
      WHATSAPP_PHONE_NUMBER_ID: 'phone-id',
      WHATSAPP_APP_SECRET: 'app-secret',
      WHATSAPP_VERIFY_TOKEN: 'verify-me',
      WHATSAPP_BUSINESS_ID: 'biz-1',
      WHATSAPP_CALL_GATEWAY_URL: 'https://calls.example.com/',
      WHATSAPP_CALL_GATEWAY_SECRET: 'gateway-secret',
    },
    () => {
      const status = getWhatsAppStatus('https://deskline.example.com');
      assert.equal(status.messagesConfigured, true);
      assert.equal(status.callGatewayConfigured, true);
      assert.equal(
        status.webhookUrl,
        'https://deskline.example.com/api/whatsapp/webhook'
      );
      assert.equal(JSON.stringify(status).includes('private-token'), false);
      assert.equal(JSON.stringify(status).includes('gateway-secret'), false);
    }
  );
});

test('WhatsApp text send supports phone numbers and business-scoped IDs', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response(
      JSON.stringify({ messages: [{ id: 'wamid.response' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnvironment(
      {
        WHATSAPP_ACCESS_TOKEN: 'private-token',
        WHATSAPP_PHONE_NUMBER_ID: '12345',
        WHATSAPP_GRAPH_API_VERSION: 'v27.0',
      },
      async () => {
        const phoneResult = await sendWhatsAppText({
          to: '+14155550123',
          text: 'Hello',
        });
        const userResult = await sendWhatsAppText({
          recipient: 'US.13491208655302741918',
          text: 'Hi again',
        });
        assert.deepEqual(phoneResult, { messageId: 'wamid.response' });
        assert.deepEqual(userResult, { messageId: 'wamid.response' });
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /\/v27\.0\/12345\/messages$/);
  assert.match(
    (requests[0].init?.headers as Record<string, string>).Authorization,
    /^Bearer private-token$/
  );
  const phoneBody = JSON.parse(String(requests[0].init?.body));
  assert.equal(phoneBody.to, '+14155550123');
  assert.equal(phoneBody.recipient, undefined);
  const userBody = JSON.parse(String(requests[1].init?.body));
  assert.equal(userBody.recipient, 'US.13491208655302741918');
  assert.equal(userBody.to, undefined);
});
