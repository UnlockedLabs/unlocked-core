import posthog from 'posthog-js';
import type { User } from '@/types';

/**
 * Central analytics layer for PostHog custom events.
 *
 * Import this module rather than calling `posthog.capture` directly so event
 * names stay typed/stable for PostHog insights and so a missing/blocked
 * analytics client can never break a user flow.
 */
export const ANALYTICS_EVENTS = {
    // Time & Efficiency
    AttendanceSessionStarted: 'attendance_session_started',
    AttendanceSessionCompleted: 'attendance_session_completed',
    ProgramCreationStarted: 'program_creation_started',
    ProgramCreationCompleted: 'program_creation_completed',
    ClassCreationStarted: 'class_creation_started',
    ClassCreationCompleted: 'class_creation_completed',
    // Enrollment funnel
    EnrollModalOpened: 'enroll_modal_opened',
    EnrollResidentsSelected: 'enroll_residents_selected',
    EnrollCompleted: 'enroll_completed',
    // Learning Record form behavior (ID-806). Question-level timing and
    // interaction rates. Properties are counts and enums only — never answer
    // content — because the resident consent language promises anonymized
    // aggregate data. See learningRecordAnalytics.ts for the single mapper.
    LrEntryStarted: 'lr_entry_started',
    LrQuestionLeft: 'lr_question_left',
    LrStepCompleted: 'lr_step_completed',
    LrEntryCompleted: 'lr_entry_completed',
    // Emitted once per sitting, not per form visit: the session survives the trip
    // out to the list page and ends on pagehide, on a lapsed 30-minute resume
    // window, or when a later visit recovers one a reload interrupted. Owned by
    // learningRecordSession.ts, not by the tracker, because the tracker dies with
    // the editor component. Still the only measure of time in the tool that also
    // counts residents who never saved an entry.
    LrSessionEnded: 'lr_session_ended',
    // Fired on a successful PDF export only (EN-216) — deployment, state,
    // facility and distinct_id all ride along as the existing super
    // properties/identity set by initAnalytics()/identifyUser() below.
    LearningRecordExported: 'learning_record_exported',
    // Program costs (EN-346). Properties are enums and counts only, never an
    // amount: see costRecordEventProps and costExportEventProps in
    // programCost.ts. A record's or view's facility rides along as
    // programFacilityProps. Created fires once per record saved, so a form
    // that saves several facilities' records fires once for each.
    ProgramCostCreated: 'program_cost_created',
    ProgramCostEdited: 'program_cost_edited',
    // view: statewide_section, facility_comparison (the Cost switch under
    // Performance by Facility), facility_tab, or insights.
    ProgramCostViewOpened: 'program_cost_view_opened',
    ProgramCostInsightsSorted: 'program_cost_insights_sorted',
    ProgramCostInsightsGrouped: 'program_cost_insights_grouped',
    // Fired on a successful download only.
    ProgramCostsExported: 'program_costs_exported',
    // Errors & friction
    ApiError: 'api_error'
} as const;

export type AnalyticsEvent =
    (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

type AnalyticsValue = string | number | boolean | null | undefined;
export type AnalyticsProps = Record<string, AnalyticsValue>;

/**
 * Which deployment these events came from. Registered as super properties so
 * they ride on *every* event, including autocaptured `$pageview`/`$exception` —
 * without them, staging traffic and real facility traffic are indistinguishable
 * in the pilot dashboard (both serve from real hostnames, so PostHog's built-in
 * localhost/127.0.0.1 internal-user tagging doesn't separate them).
 */
function deploymentProps(): AnalyticsProps {
    return {
        deployment: window.__CONFIG__?.deployment,
        state: stateTag()
    };
}

/** Deployment identity, or `unknown` if a deployment shipped without one. */
function stateTag(): string {
    // `||`, not `??`: an explicit blank state in config.js must also fall
    // through to 'unknown', not just a missing/failed config.js.
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    return window.__CONFIG__?.state || 'unknown';
}

/**
 * Namespace a user id to its deployment for use as PostHog's `distinct_id`.
 *
 * `user.id` is a per-database autoincrement, so it is unique within a deployment
 * and *not* across them. With only staging reporting there was one id space and
 * the bare id was safe; now that every state deployment reports, user 1 at
 * stlouis and user 1 at maine would otherwise resolve to a single PostHog person.
 * That would make person properties (`role`, `facility_id`, `features`)
 * last-write-wins between facilities, and would undercount weekly-active-users —
 * the pilot's headline metric — by collapsing distinct people into one.
 */
export function analyticsDistinctId(userId: number): string {
    return `${stateTag()}:${userId}`;
}

/**
 * Namespace a facility to its deployment (ID-827).
 *
 * `facilities.id` is a per-database SERIAL, exactly like `users.id`, so a bare
 * id names a different facility in every state — breaking any insight down by
 * `facility_id` merges maine's facility 1 with stlouis's into one row. This is
 * the key to filter and break down on; it survives facility renames, which
 * `facility_name` does not.
 */
function facilityTag(facilityId: number): string {
    return `${stateTag()}:${facilityId}`;
}

/**
 * Facility a program or class event was *for* (EN-89), as event props.
 *
 * `facility` is where the person is; this is where the work was aimed. They
 * differ for admins who act in facilities other than their own, which would
 * otherwise be counted entirely under their home facility.
 *
 * Spread into an event's props. Returns nothing when there is no single
 * facility (statewide actions, residents' own events) so the property is
 * absent rather than a value that would show up as its own breakdown row.
 * Deliberately not a super property: an admin moves between facilities
 * within one session, so it must be set per event.
 */
export function programFacilityProps(
    facilityId: number | null | undefined
): AnalyticsProps {
    return facilityId ? { program_facility: facilityTag(facilityId) } : {};
}

/**
 * Initialize PostHog, or deliberately don't. Never throws.
 *
 * Analytics is enabled only when the key looks like a real PostHog project key
 * (they are always `phc_`-prefixed) AND a deployment is named. Both come from
 * window.__CONFIG__ (EN-176) — a site's `frontendConfig.posthogKey`/
 * `.deployment` values in production, `.env`'s `VITE_PUBLIC_POSTHOG_KEY`/
 * `VITE_DEPLOYMENT` locally. That single rule:
 *   - keeps analytics off for any site whose `frontendConfig.posthogKey` is
 *     blank or not `phc_`-prefixed (the default, until a site opts in),
 *   - keeps it off if `/config.js` fails to load at all (window.__CONFIG__
 *     stays undefined),
 *   - and keeps a developer who pastes a real key into `.env` from silently
 *     sending until they also set VITE_DEPLOYMENT, at which point their events
 *     are tagged and filterable rather than anonymous noise.
 */
export function initAnalytics(): void {
    try {
        const key = window.__CONFIG__?.posthogKey;
        if (!key?.startsWith('phc_') || !window.__CONFIG__?.deployment) {
            return;
        }
        posthog.init(key, {
            api_host: window.__CONFIG__?.posthogHost,
            defaults: '2026-01-30',
            capture_exceptions: true,
            // Autocapture stays on for the ambient click signal, but its element
            // text is stripped. Unmasked, `$el_text` sends the text of whatever
            // was clicked — on resident-facing screens that means names rendered
            // in tables and links. No insight consumes autocapture text, so this
            // costs nothing.
            mask_all_text: true
        });
        posthog.register(deploymentProps());
    } catch {
        // Missing/invalid config — the app runs without analytics.
    }
}

/**
 * Split a request path into analytics-safe props.
 *
 * `url` drops the query string: it carried resident search terms into PostHog,
 * and it fragmented the "errors by endpoint" breakdown into one row per typed
 * character. `endpoint` additionally collapses ids so the breakdown groups by
 * route rather than by resource.
 *
 * Both call sites are normalized to the same absolute shape — `api.ts` passes
 * paths relative to `/api/` while SWR keys are already absolute — so one
 * breakdown covers every failure in the app.
 */
export function analyticsUrl(rawUrl: string): AnalyticsProps {
    const path = rawUrl.split('?')[0].split('#')[0];
    const url = path.startsWith('/') ? path : `/api/${path}`;
    const endpoint = url
        .split('/')
        .map((segment) =>
            /^\d+$/.test(segment) ||
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                segment
            )
                ? ':id'
                : segment
        )
        .join('/');
    return { url, endpoint };
}

/** Fire a custom event. Never throws. */
export function captureEvent(
    event: AnalyticsEvent,
    props?: AnalyticsProps
): void {
    try {
        posthog.capture(event, props);
    } catch {
        // Analytics must never interrupt a user flow.
    }
}

/**
 * Tie subsequent events to a stable per-user identity so login frequency,
 * weekly-active-users and new-user metrics attribute correctly.
 *
 * Sends id/role/facility/features/created-at only — no names, usernames or
 * emails — to keep staff PII out of PostHog in the corrections context.
 * `features` is the sorted comma-joined feature_access list rather than a raw
 * array so PostHog breakdowns on it are usable; it lets pilot metrics be
 * segmented by which flags a facility actually has enabled.
 *
 * `account_created_at` separates the accounts stood up for a pilot launch from
 * the ones added later, which otherwise look identical in every insight. It
 * stays person-only, unlike `facility` below: account age is a fact about the
 * person, not about where an action happened, so nothing needs it on the event.
 * Note it only lands for users who sign in after this ships — person properties
 * are written on identify, so existing PostHog persons stay blank until their
 * next login, and anyone who never returns never gets one.
 *
 * The identity is deployment-namespaced — see `analyticsDistinctId`.
 */
export function identifyUser(
    user: Pick<
        User,
        | 'id'
        | 'role'
        | 'facility_id'
        | 'feature_access'
        | 'facility'
        | 'created_at'
    >
): void {
    try {
        // Built once and spread into both calls so the person and event copies
        // cannot drift. `facility` is the stable breakdown key (ID-827);
        // `facility_name` labels it for readers; `facility_id` is kept because
        // the existing pilot dashboard filter is built on it.
        const facilityProps = user.facility_id
            ? {
                  facility_id: user.facility_id,
                  facility: facilityTag(user.facility_id),
                  facility_name: user.facility?.name ?? ''
              }
            : {};
        posthog.identify(analyticsDistinctId(user.id), {
            role: user.role,
            // RFC3339 out of Go, which PostHog types as a DateTime — so the
            // pilot dashboard gets real before/after operators on it rather
            // than string matching.
            account_created_at: user.created_at,
            features: [...(user.feature_access ?? [])].sort().join(','),
            ...facilityProps
        });
        // Also register facility as super properties. As person properties alone
        // they are invisible to event-property filters (the pilot dashboard's
        // facility filter silently matches nothing) and they are last-write-wins,
        // so an admin switching facilities retroactively re-attributes their
        // whole history. On the event, they record the actor's facility at the
        // time; where a program/class action was aimed is `program_facility`
        // (see programFacilityProps).
        posthog.register(facilityProps);
    } catch {
        /* noop */
    }
}

/**
 * Clear the identified user. Critical for shared facility workstations so the
 * next staff member isn't attributed to the previous one.
 *
 * `reset()` also clears registered super properties, so the deployment tags are
 * re-registered immediately — otherwise every event after the first logout would
 * be missing `deployment`/`state` until the page reloaded.
 */
export function resetAnalytics(): void {
    try {
        posthog.reset();
        posthog.register(deploymentProps());
    } catch {
        /* noop */
    }
}

/** Whole-second elapsed time since `startMs`, for *_completed duration props. */
export function flowTimerSeconds(startMs: number): number {
    return Math.max(0, Math.round((Date.now() - startMs) / 1000));
}
