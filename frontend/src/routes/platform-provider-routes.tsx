import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles } from '@/auth/useAuth';
import { FeatureAccess, RoutePermission, UserRole } from '@/types';
import Error from '@/pages/Error';
import { withPlatformProviderGate } from '@/components/withPlatformProviderGate';
import PlatformProviderLanding from '@/pages/PlatformProviderLanding';

// Every admin Learning Platforms page needs View on its screen.
const platformsView = {
    screen: 'learning_platforms',
    action: 'view'
} satisfies RoutePermission;

export const PlatformProviderRoutes = {
    children: [
        declareAuthenticatedRoutes(
            [
                {
                    path: 'learning-platforms',
                    element: <PlatformProviderLanding />
                },
                {
                    path: 'learning-platforms/:id',
                    element: <PlatformProviderLanding />
                }
            ],
            undefined,
            [FeatureAccess.ProviderAccess]
        ),
        declareAuthenticatedRoutes(
            [
                {
                    path: 'learning-platforms/setup',
                    lazy: () =>
                        import('@/features/platform-provider').then((m) => ({
                            Component: withPlatformProviderGate(
                                'Platform Setup',
                                m.PlatformProviderManagement
                            )
                        })),
                    errorElement: <Error />,
                    handle: {
                        title: 'Platform Setup',
                        permission: platformsView
                    }
                },
                {
                    path: 'learning-platforms/setup/:id',
                    lazy: () =>
                        import('@/features/platform-provider').then((m) => ({
                            Component: withPlatformProviderGate(
                                'Platform Setup',
                                m.PlatformProviderDetail
                            )
                        })),
                    errorElement: <Error />,
                    handle: {
                        title: 'Platform Setup',
                        permission: platformsView
                    }
                }
            ],
            [UserRole.SystemAdmin],
            [FeatureAccess.ProviderAccess]
        ),
        declareAuthenticatedRoutes(
            [
                {
                    path: 'learning-platforms/enrollment',
                    lazy: () =>
                        import('@/features/platform-provider').then((m) => ({
                            Component: withPlatformProviderGate(
                                'Resident Enrollment',
                                m.PlatformProviderInstitution
                            )
                        })),
                    errorElement: <Error />,
                    handle: {
                        title: 'Resident Enrollment',
                        permission: platformsView
                    }
                }
            ],
            AdminRoles,
            [FeatureAccess.ProviderAccess]
        ),
        declareAuthenticatedRoutes(
            [
                {
                    path: 'learning-platforms/my-learning',
                    lazy: () =>
                        import('@/features/platform-provider/resident').then(
                            (m) => ({
                                Component: withPlatformProviderGate(
                                    'Learning Platforms',
                                    m.PlatformProviderResident
                                )
                            })
                        ),
                    errorElement: <Error />,
                    handle: { title: 'Learning Platforms' }
                }
            ],
            [UserRole.Student],
            [FeatureAccess.ProviderAccess]
        )
    ]
};
