import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import {
    AdminRoles,
    AllRoles,
    checkExistingFlow,
    checkRole,
    checkDefaultFacility,
    USER_GROUPS_PERMISSION
} from '@/auth/useAuth';
import { RoutePermission } from '@/types/permissions';
import { UserRole } from '@/types/user';
import Error from '@/pages/Error';
import Login from '@/pages/auth/Login';
import ResetPassword from '@/pages/auth/ResetPassword';
import Consent from '@/pages/auth/Consent';
import { Navigate } from 'react-router-dom';
import StudentLayer0 from '@/pages/student/StudentLayer0';
import AdminManagement from '@/pages/admin/AdminManagement';
import FacilityManagement from '@/pages/admin/FacilityManagement';
import StudentManagement from '@/pages/admin/StudentManagement';
import ResidentProfile from '@/pages/admin/ResidentProfile';
import Schedule from '@/pages/Schedule';
import Dashboard from '@/pages/Dashboard';
import PlatformInsights from '@/pages/insights/PlatformInsights';
import LegacyInsightsRedirect from '@/pages/insights/LegacyInsightsRedirect';
import FAQs from '@/pages/FAQs';
import HelpCenter from '@/pages/HelpCenter';
import FeatureControl from '@/pages/admin/FeatureControl';
import PermissionGroups from '@/pages/admin/PermissionGroups';
import PermissionGroupScreens from '@/pages/admin/PermissionGroupScreens';
import PermissionScreens from '@/pages/admin/PermissionScreens';
import ResidentHome from '@/pages/student/ResidentHome';
import Exports from '@/pages/admin/Exports';
import { getStudentLevel1Data } from '@/loaders/routeLoaders';

const deptAdminRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'facilities',
            handle: {
                title: 'Facilities',
                permission: {
                    screen: 'facilities',
                    action: 'view'
                } satisfies RoutePermission
            },
            element: <FacilityManagement />,
            errorElement: <Error />
        },
        // User management is for admins who see every facility, as the Admins
        // link is. Each page also needs its screen's grant.
        {
            path: 'admins',
            element: <AdminManagement />,
            errorElement: <Error />,
            handle: {
                title: 'Admins',
                permission: {
                    screen: 'security_users',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            path: 'permission-groups',
            element: <PermissionGroups />,
            errorElement: <Error />,
            handle: {
                title: 'User Groups',
                permission: USER_GROUPS_PERMISSION
            }
        },
        {
            path: 'permission-groups/:id',
            element: <PermissionGroupScreens />,
            errorElement: <Error />,
            handle: {
                title: 'Group Permissions',
                path: ['permission-groups'],
                permission: {
                    screen: 'security_group_permissions',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            path: 'permission-screens',
            element: <PermissionScreens />,
            errorElement: <Error />,
            handle: {
                title: 'Screens',
                path: ['permission-groups'],
                permission: {
                    screen: 'security_screens',
                    action: 'view'
                } satisfies RoutePermission
            }
        }
    ],
    [UserRole.SystemAdmin, UserRole.DepartmentAdmin]
);

// Features follow each customer's contract, so only system admins (super
// admins) may open Feature Control (EN-348).
const systemAdminRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'feature-control',
            element: <FeatureControl />,
            errorElement: <Error />,
            handle: { title: 'Feature Control' }
        }
    ],
    [UserRole.SystemAdmin]
);

const adminRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'dashboard',
            element: <Dashboard />,
            errorElement: <Error />,
            handle: { title: 'Dashboard' }
        },
        {
            path: 'platform-insights',
            element: <PlatformInsights />,
            errorElement: <Error />,
            handle: {
                title: 'Platform Insights',
                permission: {
                    screen: 'platform_insights',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            // The old single Insights page (EN-349).
            path: 'operational-insights',
            element: <LegacyInsightsRedirect />
        },
        {
            path: 'residents',
            element: <StudentManagement />,
            errorElement: <Error />,
            handle: {
                title: 'Residents',
                permission: {
                    screen: 'residents',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            path: 'residents/:user_id',
            element: <ResidentProfile />,
            handle: {
                title: 'Resident Profile',
                path: ['residents'],
                permission: {
                    screen: 'resident_profile',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            path: 'schedule',
            element: <Schedule />,
            handle: {
                title: 'Schedule',
                permission: {
                    screen: 'program_schedule',
                    action: 'view'
                } satisfies RoutePermission
            }
        },
        {
            path: 'exports',
            element: <Exports />,
            errorElement: <Error />,
            handle: {
                title: 'Exports',
                permission: {
                    screen: 'program_reports',
                    action: 'view'
                } satisfies RoutePermission
            }
        }
    ],
    AdminRoles
);

const nonAdminLoggedInRoutes = declareAuthenticatedRoutes([
    {
        path: 'authcallback',
        loader: checkRole
    },
    {
        path: 'consent',
        element: <Consent />,
        handle: { title: 'External Provider Consent' }
    },
    {
        path: 'temp-home',
        element: <StudentLayer0 />,
        handle: { title: 'UnlockEd' }
    },
    {
        path: 'home',
        element: <ResidentHome />,
        loader: getStudentLevel1Data,
        handle: { title: 'Home' }
    }
]);

const allUserRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'faqs',
            element: <FAQs />,
            handle: { title: 'FAQs' }
        },
        {
            path: 'help',
            element: <HelpCenter />,
            handle: { title: 'Help Center' }
        }
    ],
    AllRoles
);

export const globalRoutes = {
    children: [
        {
            path: '/',
            element: <Navigate to="/login" replace />,
            errorElement: <Error />
        },
        {
            path: '/login',
            element: <Login />,
            errorElement: <Error />,
            loader: checkExistingFlow
        },
        {
            path: '*',
            element: <Error type="not-found" />
        },
        {
            path: '/404',
            element: <Error type="not-found" />
        },
        {
            path: '/unauthorized',
            element: <Error type="unauthorized" back />
        },
        {
            path: '/reset-password',
            element: <ResetPassword />,
            errorElement: <Error />,
            loader: checkDefaultFacility
        },
        {
            path: '/error',
            element: <Error />
        }
    ]
};

export const AdminRoutes = {
    children: [systemAdminRoutes, deptAdminRoutes, adminRoutes]
};

export const AllUserRoutes = {
    children: [allUserRoutes]
};

// Authenticated routes only — these nest under AuthenticatedShell.
// globalRoutes (login, error, etc.) are public and registered separately
// in routes/index.tsx so they render without the authenticated layout.
export const NonAdminRoutes = {
    children: [nonAdminLoggedInRoutes]
};
