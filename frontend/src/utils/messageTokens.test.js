import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMessageBodyTokens,
  detectAutocompleteTrigger,
  applyAutocompleteInsertion,
  validateMessageDraft,
} from './messageTokens.js';

test('keeps XSS payloads strictly as plain text tokens', () => {
  const payload = 'Selam <script>alert("xss")</script> ve <img src=x onerror=alert(1)> @kerem';
  const tokens = parseMessageBodyTokens(payload, [], [{ id: 1, username: 'kerem', fullName: 'Kerem' }]);
  assert.equal(tokens[0].type, 'text');
  assert.ok(tokens[0].value.includes('<script>alert("xss")</script>'));
  assert.ok(tokens[0].value.includes('<img src=x onerror=alert(1)>'));
  assert.equal(tokens[1].type, 'mention');
  assert.equal(tokens[1].username, 'kerem');
});

test('parses #Story-12 into clickable linked work item and marks unknown/deleted refs', () => {
  const body = 'Lütfen #Story-12 ve #Bug-9 kayıtlarını inceleyin.';
  const linked = [{ id: 101, type: 'UserStory', sequenceNumber: 12, displayCode: 'Story #12', title: 'Ödeme akışı' }];
  const tokens = parseMessageBodyTokens(body, linked, []);
  const wiTokens = tokens.filter((t) => t.type === 'workitem');
  assert.equal(wiTokens.length, 2);
  assert.equal(wiTokens[0].workItem?.id, 101);
  assert.equal(wiTokens[0].isDeleted, false);
  assert.equal(wiTokens[1].workItem, null);
  assert.equal(wiTokens[1].isDeleted, true);
});

test('does not match email addresses as @mentions', () => {
  const tokens = parseMessageBodyTokens('E-posta: test@sirket.com lütfen bakınız.');
  assert.equal(tokens.some((t) => t.type === 'mention'), false);
});

test('detects @ and # autocomplete triggers and inserts tokens cleanly', () => {
  const text = 'Merhaba @ker';
  const trigger = detectAutocompleteTrigger(text, text.length);
  assert.equal(trigger?.type, 'user');
  assert.equal(trigger?.query, 'ker');
  const inserted = applyAutocompleteInsertion(text, trigger, 'kerem.aydin');
  assert.equal(inserted.nextText, 'Merhaba @kerem.aydin ');

  const wiText = 'Bağlı iş: #st';
  const wiTrigger = detectAutocompleteTrigger(wiText, wiText.length);
  assert.equal(wiTrigger?.type, 'workitem');
  const wiInserted = applyAutocompleteInsertion(wiText, wiTrigger, 'Story-1');
  assert.equal(wiInserted.nextText, 'Bağlı iş: #Story-1 ');
});

test('validates message subject/body limits and recipients', () => {
  assert.ok(validateMessageDraft({ subject: '', body: 'ok', toUserIds: [1] }));
  assert.ok(validateMessageDraft({ subject: 'a'.repeat(201), body: 'ok', toUserIds: [1] }));
  assert.ok(validateMessageDraft({ subject: 'Konu', body: 'ok', toUserIds: [] }));
  assert.ok(validateMessageDraft({ subject: 'Konu', body: 'b'.repeat(5001), toUserIds: [1] }));
  assert.equal(validateMessageDraft({ subject: 'Konu', body: 'Merhaba', toUserIds: [1] }), '');
  assert.equal(validateMessageDraft({ body: 'Yanıt', requireSubject: false }), '');
});
