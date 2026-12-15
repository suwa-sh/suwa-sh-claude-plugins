// UC「備品の貸出を予約する」(features/uc/reserve-equipment.feature) の step 定義。
// 予約の操作は、@browser のシナリオでは画面 (route "/") から、それ以外のシナリオでは API (POST /api/reservations) から入る。
// @browser でないシナリオでは画面のプレビューを起こさない (features/support/hooks.js、テスト方針の決定 ADR 0006)。
// 画面のシナリオは画面 → API → DB を 1 本で通す。API のシナリオは、画面が使うのと同じ API の入口を動かす。
// 前提のデータ (社員・備品・登録済みの貸出予約) は insertRows で DB に直接入れる。
import assert from 'node:assert/strict';
import { Before, Given, Then, When } from '@cucumber/cucumber';
import { apiRequest } from '../support/api.js';
import { openPage } from '../support/browser.js';
import { insertRows, queryRows } from '../support/db.js';

/** 画面の表示を待つ時間 (ミリ秒) */
const SCREEN_TIMEOUT = 10_000;

/** 画面に出る文 (packages/ui の ReservationResult と reservationMessages) */
const RESERVED_TITLE = '予約が成立しました';
const OVERLAP_TITLE = '重なる予約があります';
const INVALID_PERIOD_TITLE = '期間の指定が誤っています';
const RESERVED_STATUS_LABEL = '予約済み';

Before({ tags: '@uc:reserve-equipment' }, function ({ pickle }) {
  /** このシナリオで、予約の操作を画面から入るか */
  this.viaScreen = pickle.tags.some((t) => t.name === '@browser');
  /** @type {Record<string, string>} 社員の氏名 → 社員ID */
  this.employeeIds = {};
  /** @type {Record<string, string>} 備品名 → 備品ID */
  this.equipmentIds = {};
  /** @type {Record<string, unknown> | null} 前提で入れた登録済みの貸出予約 */
  this.existingReservation = null;
  /** @type {Array<Outcome>} 予約の操作の結果 (操作した順) */
  this.outcomes = [];
});

/**
 * 予約の操作の結果。
 * 画面から入ったときは page を持ち、API から入ったときは response・status・body を持つ。
 * @typedef {{ employee: string, request: Record<string, string>, reserved: boolean,
 *   code: string | null, body: any, page: import('playwright').Page | null,
 *   status?: number, response?: { status: number, body: any, headers: Headers } }} Outcome
 */

// ---- 補助 ----

function employeeId(world, name) {
  const id = world.employeeIds[name];
  assert.ok(id, `前提に無い社員: ${name}`);
  return id;
}

function equipmentId(world, name) {
  const id = world.equipmentIds[name];
  assert.ok(id, `前提に無い備品: ${name}`);
  return id;
}

/** 手元の時刻の日付を YYYY-MM-DD にする (toISOString は UTC にずれるので使わない) */
function localDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 予約の画面を開き、社員と備品の一覧を読み込み終えるまで待つ */
async function openReservationPage() {
  const page = await openPage('/');
  await page
    .getByRole('button', { name: '予約する', exact: true })
    .waitFor({ state: 'visible', timeout: SCREEN_TIMEOUT });
  await page.locator('form[aria-busy]').waitFor({ state: 'detached', timeout: SCREEN_TIMEOUT });
  return page;
}

/** 画面の欄に、予約する社員・備品・開始日・終了日を入れる (まだ押さない) */
async function fillForm(page, { employee, equipment, startDate, endDate }) {
  await page.getByLabel('予約する社員').selectOption({ label: employee });
  await page.getByLabel('備品', { exact: true }).selectOption({ label: equipment });
  await page.getByLabel('開始日').fill(startDate);
  await page.getByLabel('終了日').fill(endDate);
}

/** 「予約する」を押し、成立した予約か知らせのどちらかが画面に出るまで待って、結果を読む */
async function submitOnScreen(page) {
  await page.getByRole('button', { name: '予約する', exact: true }).click();
  const reservedRegion = page.getByRole('status', { name: RESERVED_TITLE });
  const alert = page.getByRole('alert');
  await reservedRegion.or(alert).first().waitFor({ state: 'visible', timeout: SCREEN_TIMEOUT });
  if (await reservedRegion.isVisible()) return { reserved: true, code: null, body: null };
  return { reserved: false, code: null, body: null };
}

/** 予約の操作を 1 件分用意する。画面なら欄を埋めた Page、API なら要求の本文 */
async function prepare(world, { employee, equipment, startDate, endDate }, page = null) {
  const request = {
    employee_id: employeeId(world, employee),
    equipment_id: equipmentId(world, equipment),
    start_date: startDate,
    end_date: endDate,
  };
  if (!world.viaScreen) return { employee, request, page: null };
  const screen = page ?? (await openReservationPage());
  await fillForm(screen, { employee, equipment, startDate, endDate });
  return { employee, request, page: screen };
}

/** 用意した予約の操作を送り、結果を返す */
async function submit(prepared) {
  if (prepared.page) {
    const r = await submitOnScreen(prepared.page);
    return { ...prepared, ...r };
  }
  const res = await apiRequest('POST', '/api/reservations', { body: prepared.request });
  return {
    ...prepared,
    response: res,
    reserved: res.status === 201,
    code: res.status === 201 ? null : (res.body?.code ?? null),
    status: res.status,
    body: res.body,
  };
}

/** 結果を World に足す。直前の API の応答は this.response、直前の画面は this.page に入れる (docs/foundation/conventions.md の F5) */
function record(world, outcomes) {
  world.outcomes.push(...outcomes);
  for (const outcome of outcomes) {
    if (outcome.response) world.response = outcome.response;
    if (outcome.page) world.page = outcome.page;
  }
}

/** 予約の操作を 1 件して、結果を World に足す */
async function reserveOne(world, args) {
  const page = world.viaScreen && world.page ? world.page : null;
  const prepared = await prepare(world, args, page);
  const outcome = await submit(prepared);
  record(world, [outcome]);
  return outcome;
}

/** 予約の操作を 2 件、欄を埋め終えてから同時に送る */
async function reserveConcurrently(world, list) {
  const prepared = [];
  for (const args of list) prepared.push(await prepare(world, args));
  const outcomes = await Promise.all(prepared.map((p) => submit(p)));
  record(world, outcomes);
}

function onlyOutcome(world) {
  assert.equal(world.outcomes.length, 1, `予約の操作は 1 件のはず (実際 ${world.outcomes.length} 件)`);
  return world.outcomes[0];
}

function outcomeOf(world, employee) {
  const found = world.outcomes.filter((o) => o.employee === employee);
  assert.equal(found.length, 1, `社員 ${employee} の予約の操作は 1 件のはず (実際 ${found.length} 件)`);
  return found[0];
}

/** 予約が成立したことを確かめる。API なら 201 と、要求と同じ内容の予約 */
function assertReserved(outcome) {
  assert.ok(outcome.reserved, `社員 ${outcome.employee} の予約が成立していない (code: ${outcome.code})`);
  if (outcome.page) return;
  assert.equal(outcome.status, 201);
  for (const key of ['employee_id', 'equipment_id', 'start_date', 'end_date']) {
    assert.equal(outcome.body[key], outcome.request[key], `成立した予約の ${key}`);
  }
}

/** 予約が受け付けられなかったことを確かめる。API なら status と code も確かめる */
function assertRejected(outcome, expected = null) {
  assert.ok(!outcome.reserved, `社員 ${outcome.employee} の予約が成立してしまった`);
  if (outcome.page || !expected) return;
  assert.equal(outcome.status, expected.status, `社員 ${outcome.employee} の応答の status`);
  assert.equal(outcome.code, expected.code, `社員 ${outcome.employee} の応答の code`);
}

const OVERLAP = { status: 409, code: 'RESERVATION_OVERLAP' };
const INVALID_PERIOD = { status: 422, code: 'INVALID_PERIOD' };

/** 画面の知らせに、決まった見出しが出ていることを確かめる */
async function assertAlertOnScreen(outcome, title) {
  assert.ok(outcome.page, 'このシナリオは画面から予約していない');
  await outcome.page
    .getByRole('alert')
    .filter({ hasText: title })
    .waitFor({ state: 'visible', timeout: SCREEN_TIMEOUT });
}

async function reservationRows() {
  return queryRows(
    'SELECT id, equipment_id, employee_id, start_date, end_date, status FROM reservations ORDER BY created_at, id',
  );
}

// ---- 前提のデータ ----

Given('社員が登録されている:', async function (dataTable) {
  const rows = await insertRows(
    'employees',
    dataTable.hashes().map((r) => ({ name: r['氏名'] })),
  );
  for (const row of rows) this.employeeIds[row.name] = row.id;
});

Given('備品が登録されている:', async function (dataTable) {
  const rows = await insertRows(
    'equipment',
    dataTable.hashes().map((r) => ({ name: r['備品名'], kind: r['備品の種類'] })),
  );
  for (const row of rows) this.equipmentIds[row.name] = row.id;
});

Given('備品 {string} に予約が無い', async function (equipment) {
  const rows = await queryRows('SELECT count(*)::int AS n FROM reservations WHERE equipment_id = $1', [
    equipmentId(this, equipment),
  ]);
  assert.equal(rows[0].n, 0);
});

Given(
  '登録済みの貸出予約は、社員 {string} による備品 {string} の {string} から {string} の 1 件だけである',
  async function (employee, equipment, startDate, endDate) {
    const [row] = await insertRows('reservations', [
      {
        employee_id: employeeId(this, employee),
        equipment_id: equipmentId(this, equipment),
        start_date: startDate,
        end_date: endDate,
        status: 'reserved',
      },
    ]);
    this.existingReservation = row;
    const rows = await queryRows('SELECT count(*)::int AS n FROM reservations');
    assert.equal(rows[0].n, 1);
  },
);

Given('登録済みの貸出予約が 1 件も無い', async function () {
  const rows = await queryRows('SELECT count(*)::int AS n FROM reservations');
  assert.equal(rows[0].n, 0);
});

Given('予約画面を開いている', async function () {
  assert.ok(this.viaScreen, '画面を開く step は @browser のシナリオでだけ使う');
  this.page = await openReservationPage();
});

// ---- 予約の操作 ----

When(
  '社員 {string} が備品 {string} を開始日 {string}、終了日 {string} で予約する',
  async function (employee, equipment, startDate, endDate) {
    await reserveOne(this, { employee, equipment, startDate, endDate });
  },
);

When(
  '社員 {string} が備品 {string} を、開始日を実行日の前日、終了日を実行日の翌日にして予約する',
  async function (employee, equipment) {
    await reserveOne(this, { employee, equipment, startDate: localDate(-1), endDate: localDate(1) });
  },
);

When(
  '社員 {string} と社員 {string} が同時に、備品 {string} を開始日 {string}、終了日 {string} で予約する',
  async function (employee1, employee2, equipment, startDate, endDate) {
    await reserveConcurrently(this, [
      { employee: employee1, equipment, startDate, endDate },
      { employee: employee2, equipment, startDate, endDate },
    ]);
  },
);

When(
  '社員 {string} が開始日 {string}、終了日 {string} で、社員 {string} が開始日 {string}、終了日 {string} で、同時に備品 {string} を予約する',
  async function (employee1, startDate1, endDate1, employee2, startDate2, endDate2, equipment) {
    await reserveConcurrently(this, [
      { employee: employee1, equipment, startDate: startDate1, endDate: endDate1 },
      { employee: employee2, equipment, startDate: startDate2, endDate: endDate2 },
    ]);
  },
);

// ---- 結果 ----

Then('予約が成立する', function () {
  assertReserved(onlyOutcome(this));
});

Then(
  '成立した予約の備品 {string}、社員 {string}、開始日 {string}、終了日 {string} が画面に表示される',
  async function (equipment, employee, startDate, endDate) {
    const outcome = onlyOutcome(this);
    assert.ok(outcome.page, 'このシナリオは画面から予約していない');
    const region = outcome.page.getByRole('status', { name: RESERVED_TITLE });
    await region.waitFor({ state: 'visible', timeout: SCREEN_TIMEOUT });
    const shown = {};
    for (const term of await region.locator('dt').all()) {
      const label = (await term.innerText()).trim();
      shown[label] = (await term.locator('xpath=following-sibling::dd[1]').innerText()).trim();
    }
    // 備品の行は「備品名 (備品の種類)」と出る
    assert.ok(shown['備品']?.startsWith(equipment), `備品の表示: ${shown['備品']}`);
    assert.equal(shown['社員'], employee);
    assert.equal(shown['開始日'], startDate);
    assert.equal(shown['終了日'], endDate);
  },
);

Then('予約は受け付けられない', function () {
  assertRejected(onlyOutcome(this));
});

Then('重なる予約があることが画面に表示される', async function () {
  await assertAlertOnScreen(onlyOutcome(this), OVERLAP_TITLE);
});

Then('予約は 1 件だけ成立する', function () {
  const reserved = this.outcomes.filter((o) => o.reserved);
  assert.equal(this.outcomes.length, 2);
  assert.equal(reserved.length, 1, `成立した予約の数: ${reserved.length}`);
  assertReserved(reserved[0]);
});

Then('成立しなかったもう 1 人には、重なる予約があることが画面に表示される', async function () {
  const rejected = this.outcomes.filter((o) => !o.reserved);
  assert.equal(rejected.length, 1, `成立しなかった予約の数: ${rejected.length}`);
  await assertAlertOnScreen(rejected[0], OVERLAP_TITLE);
});

Then('どちらの予約も成立しない', function () {
  assert.equal(this.outcomes.length, 2);
  for (const outcome of this.outcomes) assertRejected(outcome);
});

Then('2 人とも、重なる予約があることが画面に表示される', async function () {
  assert.equal(this.outcomes.length, 2);
  for (const outcome of this.outcomes) await assertAlertOnScreen(outcome, OVERLAP_TITLE);
});

Then('期間の指定が誤っていることが画面に表示される', async function () {
  await assertAlertOnScreen(onlyOutcome(this), INVALID_PERIOD_TITLE);
});

Then('重なる予約があるとして、予約は受け付けられない', function () {
  assertRejected(onlyOutcome(this), OVERLAP);
});

Then('期間の指定が誤っているとして、予約は受け付けられない', function () {
  assertRejected(onlyOutcome(this), INVALID_PERIOD);
});

Then('成立した予約の状態は予約済みである', async function () {
  const outcome = onlyOutcome(this);
  assertReserved(outcome);
  if (outcome.page) {
    await outcome.page
      .getByRole('status', { name: RESERVED_TITLE })
      .getByText(RESERVED_STATUS_LABEL, { exact: true })
      .waitFor({ state: 'visible', timeout: SCREEN_TIMEOUT });
    return;
  }
  assert.equal(outcome.body.status, 'reserved');
  const rows = await queryRows('SELECT status FROM reservations WHERE id = $1', [outcome.body.id]);
  assert.equal(rows.length, 1, '成立した予約が記録されていない');
  assert.equal(rows[0].status, 'reserved');
});

Then('社員 {string} の予約は、重なる予約があるとして受け付けられない', function (employee) {
  assertRejected(outcomeOf(this, employee), OVERLAP);
});

Then('社員 {string} の予約が成立する', function (employee) {
  assertReserved(outcomeOf(this, employee));
});

// ---- 記録されている貸出予約 ----

Then('記録されている貸出予約は {int} 件だけである', async function (count) {
  assert.equal((await reservationRows()).length, count);
});

Then('記録されている貸出予約は {int} 件である', async function (count) {
  assert.equal((await reservationRows()).length, count);
});

Then('記録されている貸出予約は、元の 1 件だけである', async function () {
  assert.ok(this.existingReservation, '前提で登録済みの貸出予約を入れていない');
  const rows = await reservationRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, this.existingReservation.id);
});

Then('記録されている貸出予約は、元の 1 件と社員 {string} の予約の 2 件である', async function (employee) {
  assert.ok(this.existingReservation, '前提で登録済みの貸出予約を入れていない');
  const rows = await reservationRows();
  assert.equal(rows.length, 2);
  const others = rows.filter((r) => r.id !== this.existingReservation.id);
  assert.equal(others.length, 1, '元の 1 件が残っていない');
  const outcome = outcomeOf(this, employee);
  assert.equal(others[0].employee_id, outcome.request.employee_id);
  assert.equal(others[0].equipment_id, outcome.request.equipment_id);
  assert.equal(others[0].start_date, outcome.request.start_date);
  assert.equal(others[0].end_date, outcome.request.end_date);
});
