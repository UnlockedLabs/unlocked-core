import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles } from '@/auth/useAuth';
import { FeatureAccess, RoutePermission, TitleHandler } from '@/types';
import { UserRole } from '@/types/user';
import {
    getClassTitle,
    getFilterDropdowns,
    getProgramData,
    getProgramTitle
} from '@/loaders/routeLoaders';
import Error from '@/pages/Error';
import Schedule from '@/pages/Schedule';

export const ProgramRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'resident-programs',
            lazy: () =>
                import('@/features/programs/resident').then((m) => ({
                    Component: m.ResidentOverview
                })),
            loader: getProgramData,
            handle: {
                title: 'My Programs',
                path: ['resident-programs']
            }
        },
        {
            path: 'resident-schedule',
            lazy: () =>
                import('@/features/programs/resident').then((m) => ({
                    Component: m.ResidentSchedule
                })),
            handle: {
                title: 'Schedule',
                path: ['resident-schedule']
            }
        }
    ],
    [UserRole.Student],
    // ResidentProgramsAccess is the resident-facing visibility sub-feature; when an
    // admin turns it off (or program tracking itself is off) the route falls through
    // to the auth callback rather than rendering.
    [FeatureAccess.ProgramAccess, FeatureAccess.ResidentProgramsAccess]
);

export const DeptAdminProgramRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'programs/detail/:program_id?',
            loader: getProgramData,
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ProgramManagementForm
                })),
            handle: {
                permission: (({ program_id }) => ({
                    screen: 'programs',
                    action: program_id ? 'edit' : 'add'
                })) satisfies RoutePermission,
                title: 'Program Details',
                path: ['programs', 'detail']
            }
        }
    ],
    [UserRole.DepartmentAdmin, UserRole.SystemAdmin],
    [FeatureAccess.ProgramAccess]
);

export const AdminProgramRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'program-insights',
            lazy: () =>
                import('@/pages/insights/ProgramInsights').then((m) => ({
                    Component: m.default
                })),
            errorElement: <Error />,
            // Program Insights is a report.
            handle: {
                permission: {
                    screen: 'program_reports',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Program Tracking Insights'
            }
        },
        {
            path: 'classes',
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ClassesPage
                })),
            handle: {
                permission: {
                    screen: 'program_classes',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Classes',
                path: ['classes']
            }
        },
        {
            path: 'programs',
            id: 'programs-facilities',
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ProgramsPage
                })),
            loader: getFilterDropdowns,
            handle: {
                permission: {
                    screen: 'programs',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Programs',
                path: ['programs']
            }
        },
        {
            path: 'programs/:program_id',
            loader: getProgramData,
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ProgramOverviewDashboard
                })),
            handle: {
                permission: {
                    screen: 'programs',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Program Details'
            }
        },
        {
            path: 'programs/:id/classes/:class_id?',
            loader: getProgramTitle,
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ClassManagementForm
                })),
            handle: {
                permission: (({ class_id }) => ({
                    screen: 'program_classes',
                    action: class_id && class_id !== 'new' ? 'edit' : 'add'
                })) satisfies RoutePermission,
                title: (data: TitleHandler) => data.title
            }
        },
        {
            path: 'program-classes/:class_id/detail',
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ClassDetailPage
                })),
            handle: {
                permission: {
                    screen: 'program_classes',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Class Details',
                path: ['classes']
            }
        },
        {
            path: 'program-classes',
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.ProgramClassManagement
                })),
            handle: {
                permission: {
                    screen: 'program_classes',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Class Management'
            },
            children: [
                {
                    path: ':class_id/enrollments',
                    loader: getClassTitle,
                    lazy: () =>
                        import('@/features/programs/admin').then((m) => ({
                            Component: m.ClassEnrollmentDetails
                        })),
                    errorElement: <Error />,
                    handle: {
                        permission: {
                            screen: 'program_enrollments',
                            action: 'view'
                        } satisfies RoutePermission,
                        title: (data: TitleHandler) => data.title
                    }
                },
                {
                    path: ':class_id/attendance',
                    loader: getClassTitle,
                    lazy: () =>
                        import('@/features/programs/admin').then((m) => ({
                            Component: m.ClassEvents
                        })),
                    errorElement: <Error />,
                    handle: {
                        permission: {
                            screen: 'program_attendance',
                            action: 'view'
                        } satisfies RoutePermission,
                        title: (data: TitleHandler) => data.title
                    }
                },
                {
                    path: ':class_id/schedule',
                    loader: getClassTitle,
                    // Schedule.tsx isn't owned by programs — app-routes.tsx also
                    // renders it eagerly for the core /schedule admin route, so it
                    // stays out of the programs barrel until that ownership question
                    // is settled. Kept as a plain element rather than lazy: it's
                    // already statically imported by app-routes.tsx, so a dynamic
                    // import here can't split it into its own chunk anyway (Vite
                    // warns on exactly this at build time).
                    element: <Schedule />,
                    handle: {
                        permission: {
                            screen: 'program_schedule',
                            action: 'view'
                        } satisfies RoutePermission,
                        title: (data: TitleHandler) => data.title
                    }
                }
            ]
        },
        {
            path: 'program-classes/:class_id/enrollments/add',
            loader: getProgramTitle,
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.AddClassEnrollments
                })),
            handle: {
                permission: {
                    screen: 'program_enrollments',
                    action: 'add'
                } satisfies RoutePermission,
                title: 'Add Resident'
            }
        },
        {
            path: 'program-classes/:class_id/events/:event_id/attendance/:date',
            loader: getClassTitle,
            lazy: () =>
                import('@/features/programs/admin').then((m) => ({
                    Component: m.EventAttendance
                })),
            handle: {
                permission: {
                    screen: 'program_attendance',
                    action: 'view'
                } satisfies RoutePermission,
                title: 'Take Attendance'
            }
        }
    ],
    AdminRoles,
    [FeatureAccess.ProgramAccess]
);
