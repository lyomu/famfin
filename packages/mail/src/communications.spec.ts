import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderNotification } from './templates.js';
import { unsubscribeToken } from './unsubscribe.js';
test('support alerts contain only generic text and authenticated conversation link', () => {
  const mail = renderNotification('support_reply', {
    url: 'http://localhost:5173/support?ticket=test',
    subject: 'PRIVATE',
    body: 'SECRET',
  });
  assert.ok(mail.text.includes('/support?ticket=test'));
  assert.ok(!JSON.stringify(mail).match(/PRIVATE|SECRET/));
});
test('product email is plain text with unsubscribe and no pixel or HTML', () => {
  const mail = renderNotification('product_announcement', {
    title: 'News',
    body: 'Product content',
    unsubscribeUrl: 'http://localhost:5173/unsubscribe#token',
  });
  assert.equal(mail.subject, 'News');
  assert.ok(mail.text.includes('Product content'));
  assert.ok(mail.text.includes('/unsubscribe#token'));
  assert.ok(!mail.text.includes('<img'));
});
test('unsubscribe signatures bind user, campaign and secret independently', () => {
  const token = unsubscribeToken('secret', 'user', 'campaign');
  assert.equal(token, unsubscribeToken('secret', 'user', 'campaign'));
  assert.notEqual(token, unsubscribeToken('secret', 'other', 'campaign'));
  assert.notEqual(token, unsubscribeToken('secret', 'user', 'other'));
  assert.notEqual(token, unsubscribeToken('other', 'user', 'campaign'));
});
