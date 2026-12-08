import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles } from '@/auth/useAuth';
import { FeatureAccess, RoutePermission } from '@/types';
import Error from '@/pages/Error';

// Every Learning Platforms page needs View on its screen.
const platformsView = {
    screen: 'learning_platforms',
    action: 'view'
} satisfies RoutePermission;

const providerAdminRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'provider-users/:id',
            lazy: () =>
                import('@/features/provider-platforms').then((m) => ({
                    Component: m.ProviderUserManagement
                })),
            errorElement: <Error />,
            handle: {
                title: 'Learning Platform Users',
                permission: platformsView
            }
        }
    ],
    AdminRoles,
    [FeatureAccess.ProviderAccess]
);

const providerDeptAdminRoutes = declareAuthenticatedRoutes(
    [
        {
            path: 'learning-platforms',
            lazy: () =>
                import('@/features/provider-platforms').then((m) => ({
                    Component: m.ProviderPlatformManagement
                })),
            errorElement: <Error />,
            handle: {
                title: 'Learning Platforms',
                permission: platformsView
            }
        },
        {
            path: 'learning-platforms/:id',
            lazy: () =>
                import('@/features/provider-platforms').then((m) => ({
                    Component: m.ProviderPlatformDetail
                })),
            errorElement: <Error />,
            handle: {
                title: 'Learning Platform',
                permission: platformsView
            }
        }
    ],
    AdminRoles,
    [FeatureAccess.ProviderAccess]
);

export const ProviderPlatformRoutes = {
    children: [providerAdminRoutes, providerDeptAdminRoutes]
};
