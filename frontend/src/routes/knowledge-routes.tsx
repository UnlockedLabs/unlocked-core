import { declareAuthenticatedRoutes } from '@/auth/declareAuthenticatedRoutes';
import { AdminRoles, AllRoles } from '@/auth/useAuth';
import { FeatureAccess, RoutePermission } from '@/types';
import Error from '@/pages/Error';
import type { RouteObject } from 'react-router-dom';

export const KnowledgeCenterAdminRoutes: RouteObject =
    declareAuthenticatedRoutes(
        [
            {
                path: 'knowledge-center-management',
                lazy: () =>
                    import('@/features/open-content/admin').then((m) => ({
                        Component: m.KnowledgeCenterManagement
                    })),
                handle: {
                    title: 'Knowledge Center',
                    permission: {
                        screen: 'knowledge_center',
                        action: 'view'
                    } satisfies RoutePermission
                }
            },
            {
                path: 'knowledge-center-insights',
                lazy: () =>
                    import('@/pages/insights/KnowledgeCenterInsights').then(
                        (m) => ({ Component: m.default })
                    ),
                errorElement: <Error />,
                handle: {
                    title: 'Knowledge Center Insights',
                    permission: {
                        screen: 'knowledge_center_insights',
                        action: 'view'
                    } satisfies RoutePermission
                }
            }
        ],
        AdminRoles,
        [FeatureAccess.OpenContentAccess]
    );

export const KnowledgeCenterRoutes: RouteObject = declareAuthenticatedRoutes(
    [
        {
            path: 'knowledge-center',
            lazy: () =>
                import('@/features/open-content/resident').then((m) => ({
                    Component: m.ResidentKnowledgeCenter
                })),
            handle: { title: 'Knowledge Center' }
        },
        {
            path: 'knowledge-center/search',
            lazy: () =>
                import('@/features/open-content/resident').then((m) => ({
                    Component: m.KnowledgeCenterSearch
                })),
            handle: { title: 'Knowledge Center Search' }
        },
        {
            path: 'viewer/libraries/:id',
            lazy: () =>
                import('@/features/open-content/resident').then((m) => ({
                    Component: m.LibraryViewer
                })),
            errorElement: <Error />
        },
        {
            path: 'viewer/videos/:id',
            lazy: () =>
                import('@/features/open-content/resident').then((m) => ({
                    Component: m.VideoViewer
                })),
            errorElement: <Error />
        }
    ],
    AllRoles,
    [FeatureAccess.OpenContentAccess]
);
