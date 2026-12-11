import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_AMOUNT_CENTS,
    MAX_SEATS,
    TIMED_OUT_MESSAGE,
    buildCostPatch,
    buildCostPayloads,
    centsToDollars,
    computeTotals,
    costToFormState,
    defaultEndDate,
    fillAll,
    formatUsd,
    parseDollarsToCents,
    parseSeats,
    rowTotalCents,
    pendingPayloads,
    rowStatusFromResponse,
    validateCostForm,
    type CostFormState
} from './programCost.ts';
import type { ProgramCost } from '../types/cost.ts';

const baseState = (over: Partial<CostFormState> = {}): CostFormState => ({
    scope: 'facility',
    method: 'per_seat',
    seats: '',
    price: '',
    amount: '',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    rows: [
        {
            facilityId: 1,
            name: 'North',
            included: true,
            seats: '10',
            price: '720',
            amount: ''
        },
        {
            facilityId: 2,
            name: 'South',
            included: true,
            seats: '5',
            price: '720.50',
            amount: ''
        }
    ],
    ...over
});

const storedCost = (over: Partial<ProgramCost> = {}): ProgramCost => ({
    id: 7,
    program_id: 3,
    facility_id: 1,
    facility_name: 'North',
    pricing_method: 'per_seat',
    start_date: '2026-01-01T00:00:00Z',
    end_date: '2026-12-31T00:00:00Z',
    seats_purchased: 25,
    price_per_seat_cents: 72000,
    total_amount_cents: null,
    funding_type: 'State_Grants',
    total_cents: 1800000,
    ...over
});

void test('parseDollarsToCents converts by string, not float math', () => {
    assert.equal(parseDollarsToCents('0'), 0);
    assert.equal(parseDollarsToCents('720'), 72000);
    assert.equal(parseDollarsToCents('720.5'), 72050);
    assert.equal(parseDollarsToCents('0.07'), 7);
    assert.equal(parseDollarsToCents('19.99'), 1999);
    assert.equal(parseDollarsToCents(' 12 '), 1200);
});

void test('parseDollarsToCents accepts dollar signs, commas and a leading point', () => {
    assert.equal(parseDollarsToCents('1,500'), 150000);
    assert.equal(parseDollarsToCents('$1,500.25'), 150025);
    assert.equal(parseDollarsToCents('$720'), 72000);
    assert.equal(parseDollarsToCents('.50'), 50);
    for (const bad of ['1,50', '1,5000', '$', '.', '1,500,', '$$5']) {
        assert.equal(parseDollarsToCents(bad), null, bad);
    }
});

void test('an amount over the cap is reported as too large, not as missing', () => {
    const over = String(MAX_AMOUNT_CENTS / 100 + 1);
    const bulk = baseState({
        scope: 'statewide',
        method: 'bulk',
        amount: over
    });
    assert.equal(validateCostForm(bulk), 'The total is too large');
    const perSeat = baseState({
        scope: 'statewide',
        seats: '2',
        price: '99999999999999'
    });
    assert.equal(validateCostForm(perSeat), 'The total is too large');
});

void test('parseDollarsToCents rejects bad input and over-limit values', () => {
    for (const bad of ['', '-1', 'abc', '1.005', '1e3', '1.']) {
        assert.equal(parseDollarsToCents(bad), null, bad);
    }
    assert.equal(
        parseDollarsToCents(String(MAX_AMOUNT_CENTS / 100)),
        MAX_AMOUNT_CENTS
    );
    assert.equal(parseDollarsToCents(String(MAX_AMOUNT_CENTS / 100 + 1)), null);
});

void test('parseSeats accepts whole positive numbers up to the limit', () => {
    assert.equal(parseSeats('25'), 25);
    for (const bad of ['0', '2.5', '-3', '', 'x', String(MAX_SEATS + 1)]) {
        assert.equal(parseSeats(bad), null, bad);
    }
});

void test('centsToDollars and formatUsd', () => {
    assert.equal(centsToDollars(72000), '720');
    assert.equal(centsToDollars(72050), '720.50');
    assert.equal(centsToDollars(7), '0.07');
    assert.equal(formatUsd(1800000), '$18,000.00');
    assert.equal(formatUsd(7), '$0.07');
});

void test('defaultEndDate is the day before the same date next year', () => {
    assert.equal(defaultEndDate('2026-01-01'), '2026-12-31');
    assert.equal(defaultEndDate('2028-02-29'), '2029-02-28');
    assert.equal(defaultEndDate('2026-03-01'), '2027-02-28');
    assert.equal(defaultEndDate('2027-03-01'), '2028-02-29');
    assert.equal(defaultEndDate('2026-12-31'), '2027-12-30');
});

void test('defaultEndDate returns empty when the end would pass year 9999', () => {
    assert.equal(defaultEndDate('9999-12-31'), '');
    assert.equal(defaultEndDate('9999-01-01'), '9999-12-31');
});

void test('defaultEndDate returns empty for anything that is not a real date', () => {
    for (const bad of [
        '',
        '2026-02-30',
        '2026-13-01',
        '26-01-01',
        'x',
        '0001-01-01'
    ]) {
        assert.equal(defaultEndDate(bad), '', bad);
    }
});

void test('computeTotals sums included valid rows and counts records', () => {
    const state = baseState();
    state.rows[1].included = false;
    assert.deepEqual(computeTotals(state), {
        totalCents: 720000,
        recordCount: 1
    });
    assert.deepEqual(computeTotals(baseState()), {
        totalCents: 720000 + 360250,
        recordCount: 2
    });
});

void test('computeTotals skips invalid rows and handles bulk and statewide', () => {
    const bad = baseState();
    bad.rows[0].seats = '';
    assert.deepEqual(computeTotals(bad), {
        totalCents: 360250,
        recordCount: 1
    });

    const bulk = baseState({ method: 'bulk' });
    bulk.rows[0].amount = '3600';
    bulk.rows[1].amount = '4000.25';
    assert.deepEqual(computeTotals(bulk), {
        totalCents: 760025,
        recordCount: 2
    });

    const statewide = baseState({
        scope: 'statewide',
        seats: '25',
        price: '720'
    });
    assert.deepEqual(computeTotals(statewide), {
        totalCents: 1800000,
        recordCount: 1
    });
    assert.deepEqual(
        computeTotals(baseState({ scope: 'statewide', seats: '', price: '' })),
        { totalCents: 0, recordCount: 0 }
    );
});

void test('fillAll copies the per seat values onto every row and keeps inclusion', () => {
    const state = baseState();
    state.rows[1].included = false;
    const rows = fillAll(state.rows, 'per_seat', {
        seats: '4',
        price: '100',
        amount: '900'
    });
    assert.deepEqual(
        rows.map((r) => [r.seats, r.price, r.amount, r.included]),
        [
            ['4', '100', '', true],
            ['4', '100', '', false]
        ]
    );
    assert.equal(state.rows[0].seats, '10');
});

void test('fillAll leaves the other pricing method values as typed', () => {
    const state = baseState();
    const bulk = fillAll(state.rows, 'bulk', {
        seats: '',
        price: '',
        amount: '900'
    });
    assert.deepEqual(
        bulk.map((r) => [r.seats, r.price, r.amount]),
        [
            ['10', '720', '900'],
            ['5', '720.50', '900']
        ]
    );
});

void test('validateCostForm accepts a valid per-facility per-seat form', () => {
    assert.equal(validateCostForm(baseState()), null);
});

void test('validateCostForm accepts a zero price and an end date equal to the start', () => {
    const state = baseState({ endDate: '2026-01-01' });
    state.rows[0].price = '0';
    assert.equal(validateCostForm(state), null);
});

void test('validateCostForm names the row that is incomplete', () => {
    const state = baseState();
    state.rows[1].seats = '2.5';
    assert.equal(
        validateCostForm(state),
        'South needs a whole number of seats and a price. Fill it in or skip it'
    );
    const bulk = baseState({ method: 'bulk' });
    assert.equal(
        validateCostForm(bulk),
        'North needs an amount. Fill it in or skip it'
    );
});

void test('validateCostForm requires an included facility, dates, and ordered dates', () => {
    const none = baseState();
    none.rows.forEach((r) => (r.included = false));
    assert.equal(validateCostForm(none), 'Select at least one facility');
    assert.equal(
        validateCostForm(baseState({ startDate: '' })),
        'Enter a start and end date'
    );
    assert.equal(
        validateCostForm(baseState({ endDate: '2025-12-31' })),
        "End date can't be before the start date"
    );
});

void test('validateCostForm checks the statewide fields and the total limit', () => {
    const sw = baseState({ scope: 'statewide', seats: '', price: '' });
    assert.equal(validateCostForm(sw), 'Enter the number of seats purchased');
    assert.equal(
        validateCostForm({ ...sw, seats: '25' }),
        'Enter a price per seat'
    );
    assert.equal(
        validateCostForm({ ...sw, method: 'bulk' }),
        'Enter a total amount'
    );
    assert.equal(
        validateCostForm({ ...sw, seats: String(MAX_SEATS), price: '100000' }),
        'The total is too large'
    );
    assert.equal(validateCostForm({ ...sw, seats: '25', price: '720' }), null);
});

void test('buildCostPayloads makes one ordinary record per included facility', () => {
    const state = baseState();
    state.rows[1].included = false;
    assert.deepEqual(buildCostPayloads(state), [
        {
            key: '1',
            body: {
                facility_id: 1,
                pricing_method: 'per_seat',
                start_date: '2026-01-01',
                end_date: '2026-12-31',
                seats_purchased: 10,
                price_per_seat_cents: 72000
            }
        }
    ]);
});

void test('buildCostPayloads: bulk carries no seats or price, statewide has no facility', () => {
    const bulk = baseState({ method: 'bulk' });
    bulk.rows[0].amount = '3600.25';
    bulk.rows[1].included = false;
    const [bulkEntry] = buildCostPayloads(bulk);
    assert.deepEqual(bulkEntry.body, {
        facility_id: 1,
        pricing_method: 'bulk',
        start_date: '2026-01-01',
        end_date: '2026-12-31',
        total_amount_cents: 360025
    });

    const [statewide] = buildCostPayloads(
        baseState({ scope: 'statewide', method: 'bulk', amount: '18000' })
    );
    assert.equal(statewide.key, 'statewide');
    assert.deepEqual(statewide.body, {
        pricing_method: 'bulk',
        start_date: '2026-01-01',
        end_date: '2026-12-31',
        total_amount_cents: 1800000
    });
});

void test('buildCostPayloads ignores stale values of the other pricing method', () => {
    const state = baseState({ method: 'bulk' });
    state.rows[0].amount = '10';
    state.rows[0].seats = '99';
    state.rows[1].included = false;
    const [entry] = buildCostPayloads(state);
    assert.equal('seats_purchased' in entry.body, false);
    assert.equal('price_per_seat_cents' in entry.body, false);
});

void test('buildCostPayloads returns nothing for an invalid form', () => {
    assert.deepEqual(buildCostPayloads(baseState({ startDate: '' })), []);
});

void test('rowStatusFromResponse maps success, server errors and timeouts', () => {
    assert.deepEqual(rowStatusFromResponse({ success: true, status: 201 }), {
        status: 'saved'
    });
    const msg =
        'These dates overlap an existing cost record: North from 2026-01-01 to 2026-12-31.';
    assert.deepEqual(
        rowStatusFromResponse({ success: false, status: 409, message: msg }),
        { status: 'failed', message: msg }
    );
    assert.deepEqual(
        rowStatusFromResponse({ success: false, status: 0, message: 'x' }),
        { status: 'failed', message: TIMED_OUT_MESSAGE }
    );
});

void test('pendingPayloads never re-sends a saved row', () => {
    const entries = buildCostPayloads(baseState());
    assert.equal(pendingPayloads(entries, {}).length, 2);
    const mixed = pendingPayloads(entries, { '1': 'saved', '2': 'failed' });
    assert.deepEqual(
        mixed.map((e) => e.key),
        ['2']
    );
    assert.equal(
        pendingPayloads(entries, { '1': 'saved', '2': 'saved' }).length,
        0
    );
});

void test('costToFormState reads stored dates without timezone shifts', () => {
    const state = costToFormState(storedCost());
    assert.equal(state.startDate, '2026-01-01');
    assert.equal(state.endDate, '2026-12-31');
    assert.equal(state.scope, 'facility');
    assert.deepEqual(state.rows, [
        {
            facilityId: 1,
            name: 'North',
            included: true,
            seats: '25',
            price: '720',
            amount: ''
        }
    ]);
});

void test('costToFormState handles a statewide bulk record', () => {
    const state = costToFormState(
        storedCost({
            facility_id: null,
            facility_name: null,
            pricing_method: 'bulk',
            seats_purchased: null,
            price_per_seat_cents: null,
            total_amount_cents: 1800050
        })
    );
    assert.equal(state.scope, 'statewide');
    assert.equal(state.method, 'bulk');
    assert.equal(state.amount, '18000.50');
    assert.deepEqual(state.rows, []);
});

void test('buildCostPatch is empty for an unchanged record', () => {
    const cost = storedCost();
    assert.deepEqual(buildCostPatch(cost, costToFormState(cost)), {});
});

void test('buildCostPatch sends only what changed and never the facility', () => {
    const cost = storedCost();
    const state = costToFormState(cost);
    state.rows[0].price = '700';
    state.endDate = '2027-01-31';
    assert.deepEqual(buildCostPatch(cost, state), {
        end_date: '2027-01-31',
        price_per_seat_cents: 70000
    });
});

void test('buildCostPatch on a pricing switch sends the new method and its amounts', () => {
    const cost = storedCost();
    const state = costToFormState(cost);
    state.method = 'bulk';
    state.rows[0].amount = '9000';
    assert.deepEqual(buildCostPatch(cost, state), {
        pricing_method: 'bulk',
        total_amount_cents: 900000
    });

    const bulk = storedCost({
        pricing_method: 'bulk',
        seats_purchased: null,
        price_per_seat_cents: null,
        total_amount_cents: 900000
    });
    const back = costToFormState(bulk);
    back.method = 'per_seat';
    back.rows[0].seats = '10';
    back.rows[0].price = '90';
    assert.deepEqual(buildCostPatch(bulk, back), {
        pricing_method: 'per_seat',
        seats_purchased: 10,
        price_per_seat_cents: 9000
    });
});

void test('buildCostPatch reads the statewide fields for a statewide record', () => {
    const cost = storedCost({
        facility_id: null,
        facility_name: null,
        pricing_method: 'bulk',
        seats_purchased: null,
        price_per_seat_cents: null,
        total_amount_cents: 1800000
    });
    const state = costToFormState(cost);
    state.amount = '20000';
    assert.deepEqual(buildCostPatch(cost, state), {
        total_amount_cents: 2000000
    });
});

void test('rowTotalCents is the record total, or null while incomplete', () => {
    assert.equal(
        rowTotalCents('per_seat', { seats: '10', price: '720.50', amount: '' }),
        720500
    );
    assert.equal(
        rowTotalCents('bulk', { seats: '', price: '', amount: '3600' }),
        360000
    );
    assert.equal(
        rowTotalCents('per_seat', { seats: '', price: '1', amount: '' }),
        null
    );
});
