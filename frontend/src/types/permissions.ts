// A part of the app an admin can grant access to. Its permissions are checked
// only while enforced is on.
export interface PermissionScreen {
    name: string;
    title: string;
    description: string | null;
    enforced: boolean;
}

// A role an admin names, as the group list shows it.
export interface PermissionGroup {
    id: number;
    name: string;
    description: string | null;
    screen_count: number;
    member_count: number;
    /** Whether the logged-in admin holds all the group allows, so may give it. */
    can_give: boolean;
}

// One screen in a group: having it means view, plus the flags below.
export interface GroupScreen {
    screen_name: string;
    title: string;
    description: string | null;
    can_add: boolean;
    can_edit: boolean;
    can_delete: boolean;
}

// A group and whether one user is in it.
export interface UserPermissionGroup {
    id: number;
    name: string;
    description: string | null;
    member: boolean;
    /** Whether the logged-in admin holds all the group allows, so may change it. */
    can_give: boolean;
}

// The screens, as unlocked-contracts names them, and what messages call them.
const SCREEN_LABELS = {
    programs: 'programs',
    program_classes: 'classes',
    program_schedule: 'schedules',
    program_enrollments: 'enrollments',
    program_attendance: 'attendance',
    program_reports: 'reports',
    program_costs: 'program costs',
    program_insights: 'program insights',
    facilities: 'facilities',
    residents: 'residents',
    resident_profile: 'resident profiles',
    knowledge_center: 'the knowledge center',
    knowledge_center_insights: 'knowledge center insights',
    learning_platforms: 'learning platforms',
    platform_insights: 'platform insights',
    security_users: 'admins',
    security_groups: 'user groups',
    security_group_permissions: 'group permissions',
    security_screens: 'screens'
};

export type ScreenName = keyof typeof SCREEN_LABELS;
export type PermissionAction = 'view' | 'add' | 'edit' | 'delete';

// What a user may do on a screen. Having one at all means view.
export interface PermissionGrant {
    add: boolean;
    edit: boolean;
    delete: boolean;
}

export interface Permission {
    screen: ScreenName;
    action: PermissionAction;
}

// The permission a page needs, for its route's handle: one, or any of a list.
// Pages that both add and edit choose by their URL's params.
export type RoutePermission =
    | Permission
    | Permission[]
    | ((params: Record<string, string | undefined>) => Permission);

export class PermissionDeniedError extends Error {}

// The permission a refused request needed, if that's why it was refused.
export function deniedPermission(
    status: number,
    data: unknown
): Permission | undefined {
    const { screen, action } = (data ?? {}) as Partial<Permission>;
    return status === 403 && screen && action && screen in SCREEN_LABELS
        ? { screen, action }
        : undefined;
}

export function deniedMessage({ screen, action }: Permission): string {
    return `You don't have permission to ${action} ${SCREEN_LABELS[screen]}`;
}

export function hiddenScreensMessage(screens: ScreenName[]): string {
    const names = screens
        .map((s) => SCREEN_LABELS[s])
        .join(', ')
        .replace(/, ([^,]*)$/, ' or $1');
    return `You don't have permission to view ${names}, so some information on this page isn't shown.`;
}
