// 基盤の見本のシナリオ (features/uc/foundation-sample.feature) の step 定義
import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import { apiRequest } from '../support/api.js';
import { openPage } from '../support/browser.js';
import { insertRows, queryRows } from '../support/db.js';

const TABLES = new Set(['employees', 'equipment', 'reservations']);

function tableName(name) {
  assert.ok(TABLES.has(name), `見本のシナリオが扱わない表: ${name}`);
  return name;
}

Given('DB の表 {string} に行を入れる:', async function (table, dataTable) {
  await insertRows(tableName(table), dataTable.hashes());
});

Then('DB の表 {string} の行は {int} 件である', async function (table, count) {
  const rows = await queryRows(`SELECT count(*)::int AS n FROM "${tableName(table)}"`);
  assert.equal(rows[0].n, count);
});

When('API に追跡の ID {string} を付けて GET {string} を呼ぶ', async function (id, path) {
  this.response = await apiRequest('GET', path, { headers: { 'X-Request-Id': id } });
});

Then('応答のヘッダ {string} は {string} である', function (name, value) {
  assert.equal(this.response.headers.get(name), value);
});

When('画面 {string} を開く', async function (path) {
  this.page = await openPage(path);
});

Then('画面に {string} と表示される', async function (text) {
  await this.page.getByText(text, { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
});
