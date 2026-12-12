export type PricingMethod = 'per_seat' | 'bulk';

/** A cost record as the programs service answers with it. Dates are RFC3339
 * datetimes; money is in cents. */
export interface ProgramCost {
    id: number;
    program_id: number;
    facility_id: number | null;
    facility_name: string | null;
    pricing_method: PricingMethod;
    start_date: string;
    end_date: string;
    seats_purchased: number | null;
    price_per_seat_cents: number | null;
    total_amount_cents: number | null;
    funding_type: string;
    total_cents: number;
}

/** The body of a create. Dates are YYYY-MM-DD. A statewide record leaves out
 * facility_id. */
export interface ProgramCostPayload {
    facility_id?: number;
    pricing_method: PricingMethod;
    start_date: string;
    end_date: string;
    seats_purchased?: number;
    price_per_seat_cents?: number;
    total_amount_cents?: number;
}

/** The body of an edit: only what changed, and never facility_id. */
export type ProgramCostPatch = Partial<Omit<ProgramCostPayload, 'facility_id'>>;

/** How many of a facility's classes have no capacity, so a bulk record's
 * utilization can't be worked out. */
export interface CostMissingCapacity {
    facility_id: number;
    facility_name: string;
    classes: number;
}

/** One calendar month ("2026-01") of a record's days measured. */
export interface CostMonth {
    month: string;
    seat_days_used: number;
    seat_days_available: number;
    average_utilization: number | null;
}

/** A record's metrics as the programs service works them out to today. A
 * percentage is 0-100; money is in cents; a null figure can't be worked out. */
export interface ProgramCostMetrics {
    cost_id: number;
    days_in_period: number;
    days_measured: number;
    measured_through: string | null;
    class_days: number;
    seat_days_used: number;
    seat_days_available: number;
    average_utilization: number | null;
    total_cents: number;
    cost_to_date_cents: number;
    unused_spend_cents: number | null;
    participants: number;
    completions: number;
    cost_per_participant_cents: number | null;
    cost_per_completion_cents: number | null;
    active_residents: number;
    missing_capacity: CostMissingCapacity[] | null;
    months: CostMonth[] | null;
}

/** A view's numbers for one record, for one facility's share of a statewide
 * record, or for several added up. `unmeasured` records count toward cost but
 * not toward utilization or unused spend; `unsplit` statewide records have no
 * share yet because no seat has been used. */
export interface CostFigures {
    records: number;
    total_cents: number;
    cost_to_date_cents: number;
    seat_days_used: number;
    seat_days_available: number;
    average_utilization: number | null;
    unused_spend_cents: number | null;
    unmeasured: number;
    unsplit: number;
    participants: number;
    completions: number;
    cost_per_participant_cents: number | null;
    cost_per_completion_cents: number | null;
}

/** Which of a program's records a view shows: those covering today, else the
 * ones that ended last, else the next ones. */
export type CostPeriodKind = 'current' | 'ended' | 'upcoming';

export interface ProgramCostRecord extends ProgramCost {
    metrics: ProgramCostMetrics;
    /** The record's own figures, or in one facility's view of a statewide
     * record, that facility's share. */
    figures: CostFigures;
}

export interface CostFacilityFigures {
    facility_id: number;
    facility_name: string;
    cost_id: number | null;
    figures: CostFigures | null;
}

/** A program's cost as its Statewide Program View, or its view at one
 * facility, shows it. */
export interface ProgramCostSummary {
    period: CostPeriodKind | null;
    /** With an ended period, when the view's next record starts. */
    next_start_date: string | null;
    records: ProgramCostRecord[];
    totals: CostFigures | null;
    facilities: CostFacilityFigures[];
    facilities_with_costs: number;
}

export interface CostProgram {
    program_id: number;
    program_name: string;
    funding_type: string;
}

export interface ProgramCostRow extends CostProgram {
    pricing_methods: PricingMethod[];
    statewide: boolean;
    figures: CostFigures;
}

export interface FundingTypeCostRow {
    funding_type: string;
    programs: number;
    figures: CostFigures;
}

/** Programs compared over their current cost periods, for Insights. */
export interface ProgramCostComparison {
    programs: ProgramCostRow[];
    funding_types: FundingTypeCostRow[];
    without_cost: CostProgram[];
    totals: CostFigures;
}
