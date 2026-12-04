import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import {
    AdminRoles,
    useAuth,
    isAdministrator,
    isSysAdmin
} from '@/auth/useAuth';
import { FeatureAccess, UserRole } from '@/types';
import { Navigate } from 'react-router-dom';
import Error from '@/pages/Error';
import { withLearningPlatformsGate } from '@/components/LearningPlatformsGate';

// /learning-platforms sends each user to their own Learning Platforms page.
function Landing() {
    const { user } = useAuth();
    return (
        <Navigate
            replace
            to={
                !user || !isAdministrator(user)
                    ? '/learning-platforms/my-learning'
                    : isSysAdmin(user)
                      ? '/learning-platforms/setup'
                      : '/learning-platforms/enrollment'
            }
        />
    );
}

export const ProviderPlatformRoutes = {
    children: [
        declareAuthenticatedRoutes(
            [
                { path: 'learning-platforms', element: <Landing /> },
                { path: 'learning-platforms/:id', element: <Landing /> }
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
