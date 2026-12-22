import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPublicAddress } from '../src/enrich/url-guard.ts';
import { fetchPage } from '../src/enrich/fetch-site.ts';

test('internal addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not-an-ip']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '200.147.35.149', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('other schemes, ports and internal hosts are refused', async () => {
  for (const url of ['file:///etc/passwd', 'ftp://exemplo.com', 'http://127.0.0.1/', 'http://[::1]/', 'http://localhost/', 'http://2130706433/', 'http://8.8.8.8:22/']) {
    await assert.rejects(fetchPage(url), /blocked/, url);
  }
});
