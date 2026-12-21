import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles } from '@/auth/useAuth';
import { FeatureAccess, RoutePermission, UserRole } from '@/types';
import Error from '@/pages/Error';
import { withLearningPlatformsGate } from '@/components/withLearningPlatformsGate';
import LearningPlatformsLanding from '@/pages/LearningPlatformsLanding';

// Every admin Learning Platforms page needs View on its screen.
const platformsView = {
    screen: 'learning_platforms',
    action: 'view'
} satisfies RoutePermission;

export const ProviderPlatformRoutes = {
    children: [
        declareAuthenticatedRoutes(
            [
                {
                    path: 'learning-platforms',
                    element: <LearningPlatformsLanding />
                },
                {
                    path: 'learning-platforms/:id',
                    element: <LearningPlatformsLanding />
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
                        import('@/features/provider-platforms').then((m) => ({
                            Component: withLearningPlatformsGate(
                                'Platform Setup',
                                m.ProviderPlatformManagement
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
                        import('@/features/provider-platforms').then((m) => ({
                            Component: withLearningPlatformsGate(
                                'Platform Setup',
                                m.ProviderPlatformDetail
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
                        import('@/features/provider-platforms').then((m) => ({
                            Component: withLearningPlatformsGate(
                                'Resident Enrollment',
                                m.LMSInstitution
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
                        import('@/features/provider-platforms/resident').then(
                            (m) => ({
                                Component: withLearningPlatformsGate(
                                    'Learning Platforms',
                                    m.LMSResident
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
