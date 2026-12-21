import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_AMOUNT_CENTS,
    MAX_SEATS,
    TIMED_OUT_MESSAGE,
    allUnsplit,
    buildCostPatch,
    buildCostPayloads,
    centsToDollars,
    computeTotals,
    costAmountSummary,
    costExportEventProps,
    costNotices,
    costPeriodLabel,
    costRecordDetail,
    costRecordEventProps,
    costToFormState,
    defaultEndDate,
    figuresReason,
    fillAll,
    formatCostDate,
    formatCostMonth,
    formatCostPeriod,
    formatPercent,
    formatUsd,
    formatWholeUsd,
    fundingCostLine,
    isCapped,
    parseDollarsToCents,
    parseSeats,
    percentOf,
    readDollars,
    rowTotalCents,
    pendingPayloads,
    rowStatusFromResponse,
    sortByCost,
    unmeasuredReason,
    unsplitNote,
    type CostFormState
} from './programCost.ts';
import type {
    CostFigures,
    CostPeriodKind,
    ProgramCost,
    ProgramCostMetrics,
    ProgramCostRecord
} from '../types/cost.ts';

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

void test('readDollars reports an amount over the cap as too large, not as invalid', () => {
    assert.deepEqual(readDollars(String(MAX_AMOUNT_CENTS / 100 + 1)), {
        error: 'large'
    });
    assert.deepEqual(readDollars('99999999999999'), { error: 'large' });
    assert.deepEqual(readDollars('abc'), { error: 'invalid' });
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

void test('parseSeats accepts whole positive numbers, with or without commas', () => {
    assert.deepEqual(parseSeats('25'), { seats: 25 });
    assert.deepEqual(parseSeats(' 1,000 '), { seats: 1000 });
    assert.deepEqual(parseSeats(MAX_SEATS.toLocaleString('en-US')), {
        seats: MAX_SEATS
    });
    for (const bad of ['0', '2.5', '-3', '', 'x', '1,00', '1,0000', '1,000,']) {
        assert.deepEqual(parseSeats(bad), { error: 'invalid' }, bad);
    }
});

void test('parseSeats reports more than the limit as too large, not as invalid', () => {
    assert.deepEqual(parseSeats(String(MAX_SEATS + 1)), { error: 'large' });
    assert.deepEqual(parseSeats('2,000,000'), { error: 'large' });
    assert.deepEqual(parseSeats('9'.repeat(30)), { error: 'large' });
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
    assert.equal(
        rowTotalCents('per_seat', { seats: '1,000', price: '0', amount: '' }),
        0
    );
    assert.equal(
        rowTotalCents('per_seat', {
            seats: String(MAX_SEATS),
            price: '100000',
            amount: ''
        }),
        null
    );
});

const metrics = (
    over: Partial<ProgramCostMetrics> = {}
): ProgramCostMetrics => ({
    cost_id: 7,
    days_in_period: 365,
    days_measured: 100,
    measured_through: '2026-04-10T00:00:00Z',
    class_days: 80,
    seat_days_used: 1000,
    seat_days_available: 2000,
    average_utilization: 50,
    total_cents: 1800000,
    cost_to_date_cents: 493151,
    unused_spend_cents: 246576,
    participants: 30,
    completions: 10,
    cost_per_participant_cents: 60000,
    cost_per_completion_cents: 180000,
    active_residents: 20,
    missing_capacity: null,
    months: null,
    ...over
});

const figures = (over: Partial<CostFigures> = {}): CostFigures => ({
    records: 1,
    total_cents: 0,
    cost_to_date_cents: 0,
    seat_days_used: 0,
    seat_days_available: 0,
    average_utilization: null,
    unused_spend_cents: null,
    unmeasured: 0,
    unsplit: 0,
    participants: 0,
    completions: 0,
    cost_per_participant_cents: null,
    cost_per_completion_cents: null,
    ...over
});

const record = (
    cost: Partial<ProgramCost> = {},
    m: Partial<ProgramCostMetrics> = {}
): ProgramCostRecord => ({
    ...storedCost(cost),
    metrics: metrics(m),
    figures: figures()
});

void test('the cost views show whole dollars and whole percentages', () => {
    assert.equal(formatWholeUsd(1800000), '$18,000');
    assert.equal(formatWholeUsd(52940), '$529');
    assert.equal(formatWholeUsd(52950), '$530');
    assert.equal(formatWholeUsd(0), '$0');
    assert.equal(formatPercent(76.6), '77%');
    assert.equal(percentOf(3500, 15200), 23);
    assert.equal(percentOf(1, 0), null);
});

void test('cost dates are read from their digits, not moved by a timezone', () => {
    assert.equal(formatCostDate('2026-12-31T00:00:00Z'), 'Dec 31, 2026');
    assert.equal(formatCostDate('2027-01-01'), 'Jan 1, 2027');
    assert.equal(
        formatCostPeriod('2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'),
        'Jan 1 to Dec 31, 2026'
    );
    assert.equal(
        formatCostPeriod('2025-07-01T00:00:00Z', '2026-06-30T00:00:00Z'),
        'Jul 1, 2025 to Jun 30, 2026'
    );
    assert.equal(formatCostMonth('2026-02'), 'Feb');
    assert.equal(formatCostMonth('2026-02', true), 'Feb 2026');
});

void test('costAmountSummary and costRecordDetail describe a record', () => {
    assert.equal(costAmountSummary(storedCost()), '25 seats at $720');
    assert.equal(
        costAmountSummary(
            storedCost({ seats_purchased: 1, price_per_seat_cents: 72050 })
        ),
        '1 seat at $720.50'
    );
    const bulk = storedCost({
        pricing_method: 'bulk',
        seats_purchased: null,
        price_per_seat_cents: null,
        total_amount_cents: 900000,
        total_cents: 900000
    });
    assert.equal(costAmountSummary(bulk), 'Bulk amount');
    assert.equal(
        costRecordDetail(storedCost()),
        'Per seat: 25 seats at $720, $18,000 in all. Jan 1 to Dec 31, 2026.'
    );
    assert.equal(
        costRecordDetail({ ...bulk, facility_id: null, facility_name: null }),
        'Bulk amount of $9,000. Seat count from class capacity. Statewide, split between facilities by seat-days used. Jan 1 to Dec 31, 2026.'
    );
});

void test('costPeriodLabel names one period, or says the periods differ', () => {
    const jan = storedCost();
    assert.equal(
        costPeriodLabel('current', [jan, storedCost({ id: 8 })]),
        'Cost period: Jan 1 to Dec 31, 2026'
    );
    assert.equal(
        costPeriodLabel('ended', [jan]),
        'Cost period: Jan 1 to Dec 31, 2026 (ended)'
    );
    assert.equal(
        costPeriodLabel('current', [
            jan,
            storedCost({ start_date: '2026-07-01T00:00:00Z' })
        ]),
        'Cost periods differ by facility'
    );
    assert.equal(costPeriodLabel('current', []), '');
});

void test('unmeasuredReason says why a record has no utilization', () => {
    assert.equal(
        unmeasuredReason(record({}, { days_measured: 0, class_days: 0 })),
        'Starts Jan 1, 2026'
    );
    assert.equal(
        unmeasuredReason(
            record(
                {},
                {
                    missing_capacity: [
                        { facility_id: 1, facility_name: 'North', classes: 2 }
                    ]
                }
            )
        ),
        'Add capacity to see utilization'
    );
    assert.equal(
        unmeasuredReason(record({}, { class_days: 0 })),
        'No active classes'
    );
});

void test('figuresReason gives the one reason, or a general one', () => {
    const none = record(
        { id: 1 },
        { class_days: 0, average_utilization: null }
    );
    const none2 = record(
        { id: 2 },
        { class_days: 0, average_utilization: null }
    );
    const measured = record({ id: 3 });
    const later = record(
        { id: 4 },
        { days_measured: 0, class_days: 0, average_utilization: null }
    );
    assert.equal(figuresReason([none, none2, measured]), 'No active classes');
    assert.equal(figuresReason([none, later]), 'Not measured yet');
});

void test('costNotices explains each edge state', () => {
    const notices = (
        period: CostPeriodKind | null,
        records: ProgramCostRecord[],
        next_start_date: string | null = null
    ) => costNotices({ period, records, next_start_date });

    const ended = notices('ended', [
        record({ end_date: '2025-12-31T00:00:00Z' })
    ]);
    assert.deepEqual(ended, [
        {
            key: 'ended',
            text: 'This cost period ended Dec 31, 2025. Add a record for the current period to keep tracking.',
            action: { label: 'Add Cost', facilityId: null }
        }
    ]);
    // With the next record saved, adding one now would overlap it.
    assert.deepEqual(
        notices(
            'ended',
            [record({ end_date: '2025-12-31T00:00:00Z' })],
            '2026-02-01T00:00:00Z'
        ),
        [
            {
                key: 'ended',
                text: 'This cost period ended Dec 31, 2025. The next one starts Feb 1, 2026.'
            }
        ]
    );

    assert.equal(
        notices('upcoming', [
            record({ start_date: '2027-01-01T00:00:00Z' }, { days_measured: 0 })
        ])[0].text,
        'This cost period starts Jan 1, 2027. Seat metrics begin when it starts.'
    );

    const over = notices('current', [record({}, { active_residents: 28 })]);
    assert.deepEqual(over, [
        {
            key: 'over-7',
            text: '28 active residents on 25 purchased seats. Check your license.',
            action: { label: 'Review enrollments', facilityId: 1 }
        }
    ]);
    assert.deepEqual(
        notices('current', [
            record({ pricing_method: 'bulk' }, { active_residents: 28 })
        ]),
        [],
        'bulk records have no purchased seats'
    );

    // Two records: each notice names its facility.
    const named = notices('current', [
        record(
            { id: 1, pricing_method: 'bulk', seats_purchased: null },
            {
                missing_capacity: [
                    { facility_id: 1, facility_name: 'North', classes: 1 }
                ]
            }
        ),
        record(
            { id: 2, facility_id: 2, facility_name: 'South' },
            { class_days: 0, active_residents: 30 }
        )
    ]);
    assert.deepEqual(
        named.map((n) => n.text),
        [
            "Capacity is missing on 1 active class at North, so utilization can't be calculated.",
            'No classes have been active at South during this cost period. Seat metrics begin when a class starts.',
            'South: 30 active residents on 25 purchased seats. Check your license.'
        ]
    );
    assert.deepEqual(named[0].action, {
        label: 'Review classes',
        facilityId: 1
    });

    // A statewide record's over-seat notice has nowhere single to go.
    const statewide = notices('current', [
        record(
            { facility_id: null, facility_name: null },
            { active_residents: 26 }
        )
    ]);
    assert.equal(statewide[0].action, undefined);
    assert.deepEqual(notices(null, []), []);
});

void test('allUnsplit is true only when no record has money yet', () => {
    assert.equal(allUnsplit(figures({ records: 1, unsplit: 1 })), true);
    assert.equal(allUnsplit(figures({ records: 2, unsplit: 1 })), false);
    assert.equal(allUnsplit(figures({ records: 0, unsplit: 0 })), false);
});

void test('sortByCost sorts by a figure, keeping the unknown last', () => {
    const rows = [
        { name: 'B', f: figures({ unused_spend_cents: 100 }) },
        { name: 'A', f: figures({ unused_spend_cents: null }) },
        { name: 'C', f: figures({ unused_spend_cents: 300 }) },
        { name: 'D', f: figures({ unused_spend_cents: 100 }) }
    ];
    const names = (dir: 'asc' | 'desc') =>
        sortByCost(
            rows,
            'unused',
            dir,
            (r) => r.f,
            (r) => r.name
        ).map((r) => r.name);
    assert.deepEqual(names('desc'), ['C', 'B', 'D', 'A']);
    assert.deepEqual(names('asc'), ['B', 'D', 'C', 'A']);
    assert.deepEqual(
        rows.map((r) => r.name),
        ['B', 'A', 'C', 'D'],
        'the input is left as it was'
    );
});

void test('fundingCostLine adds the cost to the funding type', () => {
    const jan = [storedCost()];
    const totals = figures({ total_cents: 1800000 });
    assert.equal(fundingCostLine('current', jan, totals), '$18,000 total cost');
    assert.equal(
        fundingCostLine('ended', jan, totals),
        '$18,000 last cost period'
    );
    assert.equal(
        fundingCostLine('upcoming', jan, totals),
        '$18,000 from Jan 1, 2026'
    );
    assert.equal(
        fundingCostLine('current', jan, figures({ unsplit: 1 })),
        'Statewide cost, not split yet'
    );
    assert.equal(
        fundingCostLine('ended', jan, figures({ unsplit: 1 })),
        'Statewide cost, not split as no seat was used'
    );
    const statewide = [storedCost({ facility_id: null })];
    const share = figures({ total_cents: 400000 });
    assert.equal(
        fundingCostLine('current', statewide, share),
        '$4,000 share of statewide cost'
    );
    assert.equal(
        fundingCostLine('ended', statewide, share),
        '$4,000 share, last cost period'
    );
    assert.equal(fundingCostLine(null, [], null), undefined);
});

void test('unsplitNote and isCapped explain a figure', () => {
    assert.equal(unsplitNote('current'), 'Split once seats are used');
    assert.equal(unsplitNote('ended'), 'Not split, as no seat was used');
    assert.equal(
        isCapped(record({}, { seat_days_used: 300, seat_days_available: 250 })),
        true
    );
    assert.equal(
        isCapped(record({}, { seat_days_used: 200, seat_days_available: 250 })),
        false
    );
    assert.equal(
        isCapped(
            record(
                {},
                {
                    seat_days_used: 3,
                    seat_days_available: 0,
                    average_utilization: null
                }
            )
        ),
        false,
        'not measured, so nothing to cap'
    );
});

void test('cost analytics props carry enums and counts, never an amount', () => {
    assert.deepEqual(
        costRecordEventProps({ facility_id: 3, pricing_method: 'per_seat' }),
        { scope: 'facility', pricing_method: 'per_seat' }
    );
    assert.deepEqual(
        costRecordEventProps({ facility_id: null, pricing_method: 'bulk' }),
        { scope: 'statewide', pricing_method: 'bulk' }
    );
    assert.deepEqual(
        costRecordEventProps({ pricing_method: 'bulk' }),
        { scope: 'statewide', pricing_method: 'bulk' },
        'a new statewide record leaves facility_id out'
    );
    assert.deepEqual(
        Object.keys(
            costRecordEventProps({
                ...storedCost({ facility_id: 2 }),
                pricing_method: 'per_seat'
            })
        ),
        ['scope', 'pricing_method'],
        'nothing else of the record'
    );

    assert.deepEqual(costExportEventProps('pdf', 16, 0), {
        format: 'pdf',
        column_count: 16,
        facility_scope: 'all'
    });
    assert.equal(costExportEventProps('csv', 3, 1).facility_scope, 'one');
    assert.equal(costExportEventProps('excel', 3, 2).facility_scope, 'several');
});
