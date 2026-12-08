import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles } from '@/auth/useAuth';
import { FeatureAccess, UserRole } from '@/types';
import Error from '@/pages/Error';
import { withLearningPlatformsGate } from '@/components/withLearningPlatformsGate';
import LearningPlatformsLanding from '@/pages/LearningPlatformsLanding';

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
                    handle: { title: 'Platform Setup' }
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
                    handle: { title: 'Platform Setup' }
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
                        import('@/pages/admin/LMSInstitution').then((m) => ({
                            Component: withLearningPlatformsGate(
                                'Resident Enrollment',
                                m.default
                            )
                        })),
                    errorElement: <Error />,
                    handle: { title: 'Resident Enrollment' }
                },
                {
                    path: 'provider-users/:id',
                    lazy: () =>
                        import('@/features/provider-platforms').then((m) => ({
                            Component: m.ProviderUserManagement
                        })),
                    errorElement: <Error />,
                    handle: { title: 'Learning Platform Users' }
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
                        import('@/pages/student/LMSResident').then((m) => ({
                            Component: withLearningPlatformsGate(
                                'Learning Platforms',
                                m.default
                            )
                        })),
                    errorElement: <Error />,
                    handle: { title: 'Learning Platforms' }
                }
            ],
            [UserRole.Student],
            [FeatureAccess.ProviderAccess]
        )
    ]
};
