import type {
    CostFigures,
    CostPeriodKind,
    PricingMethod,
    ProgramCost,
    ProgramCostPatch,
    ProgramCostPayload,
    ProgramCostRecord,
    ProgramCostSummary
} from '../types/cost';

// Parsing, totals and payloads for the cost entry form, and the wording of the
// cost views, kept free of React and of path aliases so `node --test` runs
// them directly. The form's rules live in costFormSchema; the server stays the
// authority on all of them.

/** $100,000,000, in cents. The server only rejects negatives, so this keeps
 * seats x price well inside the safe integer range. */
export const MAX_AMOUNT_CENTS = 10_000_000_000;
export const MAX_SEATS = 1_000_000;

export const TIMED_OUT_MESSAGE =
    'The request did not finish, so this record may already be saved. Check before saving again; a retry may report an overlap.';

export type CostScope = 'statewide' | 'facility';
export type RowStatus = 'saved' | 'failed';

export interface CostValues {
    seats: string;
    price: string;
    amount: string;
}

export interface FacilityRow extends CostValues {
    facilityId: number;
    name: string;
    included: boolean;
}

/** The form as the user sees it: every input is the string typed. For a
 * statewide record the values are the top-level ones; for a facility form each
 * row carries its own. */
export interface CostFormState extends CostValues {
    scope: CostScope;
    method: PricingMethod;
    startDate: string;
    endDate: string;
    rows: FacilityRow[];
}

export interface CostPayloadEntry {
    key: string;
    body: ProgramCostPayload;
}

export const STATEWIDE_KEY = 'statewide';

const DOLLARS = /^\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{1,2}))?$/;

export type DollarsResult = { cents: number } | { error: 'invalid' | 'large' };

export function readDollars(input: string): DollarsResult {
    const m = DOLLARS.exec(input.trim());
    const whole = m?.[1].replace(/,/g, '') ?? '';
    const frac = m?.[2];
    if (!m || (whole === '' && frac === undefined)) {
        return { error: 'invalid' };
    }
    if (whole.length > 12) return { error: 'large' };
    const cents = Number(whole) * 100 + Number((frac ?? '').padEnd(2, '0'));
    return cents > MAX_AMOUNT_CENTS ? { error: 'large' } : { cents };
}

export function parseDollarsToCents(input: string): number | null {
    const r = readDollars(input);
    return 'cents' in r ? r.cents : null;
}

const SEATS = /^(\d{1,3}(?:,\d{3})+|\d+)$/;

export type SeatsResult = { seats: number } | { error: 'invalid' | 'large' };

export function parseSeats(input: string): SeatsResult {
    const m = SEATS.exec(input.trim());
    const seats = m ? Number(m[1].replace(/,/g, '')) : 0;
    if (seats < 1) return { error: 'invalid' };
    return seats > MAX_SEATS ? { error: 'large' } : { seats };
}

export function centsToDollars(cents: number): string {
    const whole = Math.trunc(cents / 100);
    const frac = cents % 100;
    return frac === 0
        ? String(whole)
        : `${whole}.${String(frac).padStart(2, '0')}`;
}

export function formatUsd(cents: number): string {
    const whole = Math.trunc(cents / 100).toLocaleString('en-US');
    return `$${whole}.${String(cents % 100).padStart(2, '0')}`;
}

export function parseIsoDate(s: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 1000) return null;
    const date = new Date(Date.UTC(y, mo - 1, d));
    const real =
        date.getUTCFullYear() === y &&
        date.getUTCMonth() === mo - 1 &&
        date.getUTCDate() === d;
    return real ? date : null;
}

/** The last day of a 12 month record starting on start: the day before the
 * same date a year later. Mirrors the programs service's DefaultCostEndDate. */
export function defaultEndDate(start: string): string {
    const date = parseIsoDate(start);
    if (!date) return '';
    const end = new Date(
        Date.UTC(
            date.getUTCFullYear() + 1,
            date.getUTCMonth(),
            date.getUTCDate() - 1
        )
    );
    return end.getUTCFullYear() > 9999 ? '' : end.toISOString().slice(0, 10);
}

interface Amounts {
    totalCents: number;
    fields: Pick<
        ProgramCostPayload,
        'seats_purchased' | 'price_per_seat_cents' | 'total_amount_cents'
    >;
}

// Reads only the fields the pricing method uses, so values left over from the
// other method never reach a payload. Null while any of them is not valid.
function readAmounts(method: PricingMethod, v: CostValues): Amounts | null {
    if (method === 'bulk') {
        const total = readDollars(v.amount);
        if ('error' in total) return null;
        return {
            totalCents: total.cents,
            fields: { total_amount_cents: total.cents }
        };
    }
    const seats = parseSeats(v.seats);
    const price = readDollars(v.price);
    if ('error' in seats || 'error' in price) return null;
    const total = seats.seats * price.cents;
    if (total > MAX_AMOUNT_CENTS) return null;
    return {
        totalCents: total,
        fields: {
            seats_purchased: seats.seats,
            price_per_seat_cents: price.cents
        }
    };
}

/** What one record costs in all, or null while its inputs are incomplete. */
export function rowTotalCents(
    method: PricingMethod,
    v: CostValues
): number | null {
    return readAmounts(method, v)?.totalCents ?? null;
}

/** Copies the values the pricing method uses onto every row, leaving the
 * other method's values as the user typed them. */
export function fillAll(
    rows: FacilityRow[],
    method: PricingMethod,
    v: CostValues
): FacilityRow[] {
    return rows.map((r) =>
        method === 'bulk'
            ? { ...r, amount: v.amount }
            : { ...r, seats: v.seats, price: v.price }
    );
}

interface RecordSource {
    key: string;
    facilityId?: number;
    name: string;
    values: CostValues;
}

// What the form saves as records: the statewide values, or each included
// facility row. Totals, validation and payloads all read this one list.
function recordSources(state: CostFormState): RecordSource[] {
    if (state.scope === 'statewide') {
        return [{ key: STATEWIDE_KEY, name: '', values: state }];
    }
    return state.rows
        .filter((r) => r.included)
        .map((r) => ({
            key: String(r.facilityId),
            facilityId: r.facilityId,
            name: r.name,
            values: r
        }));
}

export function computeTotals(state: CostFormState): {
    totalCents: number;
    recordCount: number;
} {
    let totalCents = 0;
    let recordCount = 0;
    for (const src of recordSources(state)) {
        const a = readAmounts(state.method, src.values);
        if (a) {
            totalCents += a.totalCents;
            recordCount++;
        }
    }
    return { totalCents, recordCount };
}

/** One create body per record the form saves, keyed so a retry can tell which
 * were saved. Call it only once costFormSchema has passed. */
export function buildCostPayloads(state: CostFormState): CostPayloadEntry[] {
    const base = {
        pricing_method: state.method,
        start_date: state.startDate,
        end_date: state.endDate
    };
    const entries: CostPayloadEntry[] = [];
    for (const src of recordSources(state)) {
        const a = readAmounts(state.method, src.values);
        if (!a) continue;
        const facility =
            src.facilityId === undefined ? {} : { facility_id: src.facilityId };
        entries.push({
            key: src.key,
            body: { ...facility, ...base, ...a.fields }
        });
    }
    return entries;
}

export function pendingPayloads(
    entries: CostPayloadEntry[],
    statuses: Record<string, RowStatus>
): CostPayloadEntry[] {
    return entries.filter((e) => statuses[e.key] !== 'saved');
}

export function rowStatusFromResponse(resp: {
    success: boolean;
    status?: number;
    message?: string;
}): { status: 'saved' } | { status: 'failed'; message: string } {
    if (resp.success) return { status: 'saved' };
    if (!resp.status) return { status: 'failed', message: TIMED_OUT_MESSAGE };
    const message = resp.message ?? '';
    return {
        status: 'failed',
        message: message === '' ? 'Could not save this cost record' : message
    };
}

const dateOnly = (s: string) => s.slice(0, 10);

function valuesOf(cost: ProgramCost): CostValues {
    return {
        seats:
            cost.seats_purchased === null ? '' : String(cost.seats_purchased),
        price:
            cost.price_per_seat_cents === null
                ? ''
                : centsToDollars(cost.price_per_seat_cents),
        amount:
            cost.total_amount_cents === null
                ? ''
                : centsToDollars(cost.total_amount_cents)
    };
}

/** The edit form for a stored record. Dates are cut from the RFC3339 string,
 * not parsed, so no timezone can move them. */
export function costToFormState(cost: ProgramCost): CostFormState {
    const empty: CostValues = { seats: '', price: '', amount: '' };
    const values = valuesOf(cost);
    const statewide = cost.facility_id === null;
    return {
        ...(statewide ? values : empty),
        scope: statewide ? 'statewide' : 'facility',
        method: cost.pricing_method,
        startDate: dateOnly(cost.start_date),
        endDate: dateOnly(cost.end_date),
        rows: statewide
            ? []
            : [
                  {
                      facilityId: cost.facility_id ?? 0,
                      name: cost.facility_name ?? '',
                      included: true,
                      ...values
                  }
              ]
    };
}

/** The edit body: only what changed. A pricing method switch sends the new
 * method with all of its amounts, and the service clears the old method's.
 * Never sends facility_id. Call it only once costFormSchema has passed. */
export function buildCostPatch(
    original: ProgramCost,
    state: CostFormState
): ProgramCostPatch {
    const v = state.scope === 'statewide' ? state : state.rows[0];
    if (!v) return {};
    const a = readAmounts(state.method, v);
    if (!a) return {};

    const patch: ProgramCostPatch = {};
    const switched = state.method !== original.pricing_method;
    if (switched) patch.pricing_method = state.method;
    const { seats_purchased, price_per_seat_cents, total_amount_cents } =
        a.fields;
    if (
        seats_purchased !== undefined &&
        (switched || seats_purchased !== original.seats_purchased)
    ) {
        patch.seats_purchased = seats_purchased;
    }
    if (
        price_per_seat_cents !== undefined &&
        (switched || price_per_seat_cents !== original.price_per_seat_cents)
    ) {
        patch.price_per_seat_cents = price_per_seat_cents;
    }
    if (
        total_amount_cents !== undefined &&
        (switched || total_amount_cents !== original.total_amount_cents)
    ) {
        patch.total_amount_cents = total_amount_cents;
    }
    if (state.startDate !== dateOnly(original.start_date)) {
        patch.start_date = state.startDate;
    }
    if (state.endDate !== dateOnly(original.end_date)) {
        patch.end_date = state.endDate;
    }
    return patch;
}

/** A cost record's analytics props (EN-346): its scope and pricing method,
 * never an amount. */
export function costRecordEventProps(cost: {
    facility_id?: number | null;
    pricing_method: PricingMethod;
}): { scope: CostScope; pricing_method: PricingMethod } {
    return {
        scope: cost.facility_id ? 'facility' : 'statewide',
        pricing_method: cost.pricing_method
    };
}

/** The Program Costs export's analytics props: its format and how many
 * columns and facilities it covers, never what it holds. No facilities means
 * all of them. */
export function costExportEventProps(
    format: string,
    columnCount: number,
    facilityCount: number
): {
    format: string;
    column_count: number;
    facility_scope: 'all' | 'one' | 'several';
} {
    return {
        format,
        column_count: columnCount,
        facility_scope:
            facilityCount === 0
                ? 'all'
                : facilityCount === 1
                  ? 'one'
                  : 'several'
    };
}

// The cost views (EN-345) show whole dollars; the form keeps cents.
export function formatWholeUsd(cents: number): string {
    return `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

export function formatPercent(percent: number): string {
    return `${Math.round(percent)}%`;
}

/** part as a whole percentage of whole, or null when whole is 0. */
export function percentOf(part: number, whole: number): number | null {
    return whole > 0 ? Math.round((part / whole) * 100) : null;
}

const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec'
];

// A stored date is read from its digits, so no timezone can move it.
function dateParts(s: string): { year: string; month: string; day: number } {
    return {
        year: s.slice(0, 4),
        month: MONTHS[Number(s.slice(5, 7)) - 1] ?? '',
        day: Number(s.slice(8, 10))
    };
}

/** "Dec 31, 2026" */
export function formatCostDate(s: string): string {
    const { year, month, day } = dateParts(s);
    return `${month} ${day}, ${year}`;
}

/** "Jan 1 to Dec 31, 2026", or with both years when they differ. */
export function formatCostPeriod(start: string, end: string): string {
    const from = dateParts(start);
    return from.year === dateParts(end).year
        ? `${from.month} ${from.day} to ${formatCostDate(end)}`
        : `${formatCostDate(start)} to ${formatCostDate(end)}`;
}

/** "2026-01" as "Jan", or as "Jan 2026" withYear. */
export function formatCostMonth(month: string, withYear = false): string {
    const { year, month: name } = dateParts(`${month}-01`);
    return withYear ? `${name} ${year}` : name;
}

export function pricingLabel(method: PricingMethod): string {
    return method === 'per_seat' ? 'Per seat' : 'Bulk';
}

/** A record's amount: "25 seats at $720" or "Bulk amount". A seat price keeps
 * its cents, since rounded it wouldn't multiply back to the total. */
export function costAmountSummary(cost: ProgramCost): string {
    const seats = cost.seats_purchased;
    const price = cost.price_per_seat_cents;
    if (
        cost.pricing_method !== 'per_seat' ||
        seats === null ||
        price === null
    ) {
        return 'Bulk amount';
    }
    const each = price % 100 === 0 ? formatWholeUsd(price) : formatUsd(price);
    const noun = seats === 1 ? 'seat' : 'seats';
    return `${seats.toLocaleString('en-US')} ${noun} at ${each}`;
}

/** A record as its expanded row describes it. */
export function costRecordDetail(cost: ProgramCost): string {
    const total = formatWholeUsd(cost.total_cents);
    const amount =
        cost.pricing_method === 'per_seat'
            ? `Per seat: ${costAmountSummary(cost)}, ${total} in all.`
            : `Bulk amount of ${total}. Seat count from class capacity.`;
    const scope =
        cost.facility_id === null
            ? ' Statewide, split between facilities by seat-days used.'
            : '';
    const period = formatCostPeriod(cost.start_date, cost.end_date);
    return `${amount}${scope} ${period}.`;
}

/** A view's period line: its one period, or a note that its records' periods
 * differ. */
export function costPeriodLabel(
    period: CostPeriodKind,
    records: Pick<ProgramCost, 'start_date' | 'end_date'>[]
): string {
    const [first] = records;
    if (!first) return '';
    const status = period === 'current' ? '' : ` (${period})`;
    const same = records.every(
        (r) =>
            r.start_date === first.start_date && r.end_date === first.end_date
    );
    return same
        ? `Cost period: ${formatCostPeriod(first.start_date, first.end_date)}${status}`
        : `Cost periods differ by facility${status}`;
}

/** The cost line under a program's funding type at one facility, or
 * undefined with no record to show. */
export function fundingCostLine(
    period: CostPeriodKind | null,
    records: Pick<ProgramCost, 'start_date' | 'facility_id'>[],
    totals: CostFigures | null
): string | undefined {
    const [first] = records;
    if (!period || !first || !totals) return undefined;
    if (totals.unsplit > 0) {
        return period === 'ended'
            ? 'Statewide cost, not split as no seat was used'
            : 'Statewide cost, not split yet';
    }
    const money = formatWholeUsd(totals.total_cents);
    const statewide = first.facility_id === null;
    switch (period) {
        case 'current':
            return statewide
                ? `${money} share of statewide cost`
                : `${money} total cost`;
        case 'ended':
            return statewide
                ? `${money} share, last cost period`
                : `${money} last cost period`;
        case 'upcoming':
            return `${money} from ${formatCostDate(first.start_date)}`;
    }
}

/** Why a facility's share of a statewide record has no money: no seat has
 * been used to split it by. */
export function unsplitNote(period: CostPeriodKind | null): string {
    return period === 'ended'
        ? 'Not split, as no seat was used'
        : 'Split once seats are used';
}

/** Whether a record's seat-days used ran over those paid for, so its
 * utilization is capped at 100%. */
export function isCapped(record: ProgramCostRecord): boolean {
    const m = record.metrics;
    return (
        m.average_utilization !== null &&
        m.seat_days_used > m.seat_days_available
    );
}

/** Why a record has no utilization, shown under its "--". */
export function unmeasuredReason(
    record: Pick<ProgramCostRecord, 'start_date' | 'metrics'>
): string {
    const m = record.metrics;
    if (m.days_measured === 0) {
        return `Starts ${formatCostDate(record.start_date)}`;
    }
    if (m.missing_capacity?.length) return 'Add capacity to see utilization';
    if (m.class_days === 0) return 'No active classes';
    return 'No seats available yet';
}

/** Why records added up have no utilization: their one reason, or a general
 * one when they differ. */
export function figuresReason(
    records: Pick<ProgramCostRecord, 'start_date' | 'metrics'>[]
): string {
    const reasons = new Set(
        records
            .filter((r) => r.metrics.average_utilization === null)
            .map(unmeasuredReason)
    );
    return reasons.size === 1 ? [...reasons][0] : 'Not measured yet';
}

export interface CostNoticeAction {
    label: string;
    /** The facility whose classes to review, or null to add a record. */
    facilityId: number | null;
}

export interface CostNotice {
    key: string;
    text: string;
    action?: CostNoticeAction;
}

/** What a view's records can't show, and what fixes it. Facilities are named
 * when the view has more than one record. */
export function costNotices({
    period,
    next_start_date: nextStart,
    records
}: Pick<
    ProgramCostSummary,
    'period' | 'next_start_date' | 'records'
>): CostNotice[] {
    const notices: CostNotice[] = [];
    const [first] = records;
    if (period === 'ended' && first) {
        const ended = `This cost period ended ${formatCostDate(first.end_date)}.`;
        // With the next record already saved, a new one would overlap it.
        notices.push(
            nextStart
                ? {
                      key: 'ended',
                      text: `${ended} The next one starts ${formatCostDate(nextStart)}.`
                  }
                : {
                      key: 'ended',
                      text: `${ended} Add a record for the current period to keep tracking.`,
                      action: { label: 'Add Cost', facilityId: null }
                  }
        );
    }
    if (period === 'upcoming' && first) {
        notices.push({
            key: 'upcoming',
            text: `This cost period starts ${formatCostDate(first.start_date)}. Seat metrics begin when it starts.`
        });
    }
    const named = records.length > 1;
    for (const r of records) {
        const m = r.metrics;
        for (const mc of m.missing_capacity ?? []) {
            const classes = mc.classes === 1 ? 'class' : 'classes';
            notices.push({
                key: `capacity-${r.id}-${mc.facility_id}`,
                text: `Capacity is missing on ${mc.classes} active ${classes} at ${mc.facility_name}, so utilization can't be calculated.`,
                action: { label: 'Review classes', facilityId: mc.facility_id }
            });
        }
        if (m.days_measured > 0 && m.class_days === 0) {
            const at = named && r.facility_name ? ` at ${r.facility_name}` : '';
            notices.push({
                key: `no-classes-${r.id}`,
                text: `No classes have been active${at} during this cost period. Seat metrics begin when a class starts.`
            });
        }
        const seats = r.seats_purchased;
        if (
            r.pricing_method === 'per_seat' &&
            seats !== null &&
            m.active_residents > seats
        ) {
            const who = named && r.facility_name ? `${r.facility_name}: ` : '';
            notices.push({
                key: `over-${r.id}`,
                text: `${who}${m.active_residents} active residents on ${seats} purchased seats. Check your license.`,
                action:
                    r.facility_id === null
                        ? undefined
                        : {
                              label: 'Review enrollments',
                              facilityId: r.facility_id
                          }
            });
        }
    }
    return notices;
}

export type CostSortKey = 'total' | 'utilization' | 'unused' | 'per_completion';
export type SortDirection = 'asc' | 'desc';

/** Whether none of the figures' money is known yet: every record in them is a
 * statewide one with no seat used to split it by. */
export function allUnsplit(f: CostFigures): boolean {
    return f.records > 0 && f.unsplit === f.records;
}

function costSortValue(f: CostFigures, key: CostSortKey): number | null {
    switch (key) {
        case 'total':
            return allUnsplit(f) ? null : f.total_cents;
        case 'utilization':
            return f.average_utilization;
        case 'unused':
            return f.unused_spend_cents;
        case 'per_completion':
            return f.cost_per_completion_cents;
    }
}

/** rows sorted by one of their figures. A figure that can't be worked out
 * sorts last either way, and ties go by name. */
export function sortByCost<T>(
    rows: T[],
    key: CostSortKey,
    direction: SortDirection,
    figures: (row: T) => CostFigures,
    name: (row: T) => string
): T[] {
    return [...rows].sort((a, b) => {
        const x = costSortValue(figures(a), key);
        const y = costSortValue(figures(b), key);
        if (x !== y) {
            if (x === null) return 1;
            if (y === null) return -1;
            return direction === 'asc' ? x - y : y - x;
        }
        return name(a).localeCompare(name(b));
    });
}
