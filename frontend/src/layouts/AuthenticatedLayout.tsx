import { Outlet, useLocation, useMatches } from 'react-router-dom';
import { useState, useEffect, useRef } from 'react';
import { Lock } from 'lucide-react';
import { hiddenScreensMessage, RouteTitleHandler, TitleHandler } from '@/types';
import {
    useAuth,
    isAdministrator,
    canSwitchFacility,
    hasPermission,
    useMissingPermission
} from '@/auth/useAuth';
import {
    HiddenData,
    onPermissionDenied,
    reportPermissionDenied
} from '@/auth/sessionExpiry';
import TopNav from '@/components/navigation/TopNav';
import Sidebar from '@/components/navigation/Sidebar';
import MobileNav from '@/components/navigation/MobileNav';
import Breadcrumbs from '@/components/navigation/Breadcrumbs';
import { TitleManager } from '@/components/TitleManager';
import UnlockEdTour from '@/components/UnlockEdTour';
import HelpCenter from '@/pages/HelpCenter';
import { usePageTitle } from '@/contexts/usePageTitle';
import { useBreadcrumb } from '@/contexts/useBreadcrumb';
import { useBreadcrumbsFromRoutes } from '@/hooks/useBreadcrumbsFromRoutes';
import { resolveTitle } from '@/loaders/routeLoaders';

import WebsocketSession from '@/session/websocket';
import { INSIGHTS_PATHS } from '@/pages/insights/insightsPaths';

// Says which of the page's data the user isn't allowed to view, since it would
// otherwise look empty.
function HiddenDataNotice() {
    const { user } = useAuth();
    const { pathname, key } = useLocation();
    const pageRefused = useMissingPermission() !== undefined;
    const [hidden, setHidden] = useState<HiddenData[]>([]);

    useEffect(
        () =>
            onPermissionDenied((h) => {
                if (!h) return;
                setHidden((prev) =>
                    prev.some((p) => p.screen === h.screen && p.page === h.page)
                        ? prev
                        : [...prev, h]
                );
            }),
        []
    );

    const screens = hidden
        .filter(
            ({ screen, page }) =>
                page === pathname &&
                user &&
                !hasPermission(user, { screen, action: 'view' })
        )
        .map(({ screen }) => screen);

    // Access may have been given since, so check again on each visit.
    const refused = pageRefused || screens.length > 0;
    useEffect(() => {
        if (refused) reportPermissionDenied();
    }, [refused, key]);

    if (pageRefused || screens.length === 0) return null;
    return (
        <div
            role="status"
            className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-3 text-sm text-amber-900"
        >
            <Lock className="size-4 shrink-0" />
            {hiddenScreensMessage(screens)}
        </div>
    );
}

export default function AuthenticatedLayout() {
    const { user } = useAuth();
    const [helpCenterOpen, setHelpCenterOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const matches = useMatches();
    const location = useLocation();
    const currentRoute = matches[matches.length - 1];
    const routeData = currentRoute?.data as TitleHandler;
    const routeHandle = currentRoute?.handle as RouteTitleHandler<TitleHandler>;
    const pageTitle = resolveTitle(routeHandle, routeData);
    const { setPageTitle } = usePageTitle();
    const { breadcrumbItems: contextBreadcrumbs } = useBreadcrumb();
    const routeBreadcrumbs = useBreadcrumbsFromRoutes();
    const breadcrumbItems =
        routeBreadcrumbs.length > 0 ? routeBreadcrumbs : contextBreadcrumbs;
    const isProgramDetail = /^\/programs\/\d+$/.test(location.pathname);
    const isResidentProfile = /^\/residents\/\w+$/.test(location.pathname);
    const isClassDetail = /^\/program-classes\/\d+\/detail$/.test(
        location.pathname
    );
    const isEventAttendance =
        /^\/program-classes\/\d+\/events\/\d+\/attendance\//.test(
            location.pathname
        );
    const isClassesPage = location.pathname === '/classes';
    const isResidentsPage = location.pathname === '/residents';
    const isDashboard = location.pathname.startsWith('/dashboard');
    const isProgramsList = location.pathname === '/programs';
    const isFacilities = location.pathname === '/facilities';
    const isSchedule = location.pathname === '/schedule';
    const isInsightsPage = INSIGHTS_PATHS.includes(location.pathname);
    const isAiTutor = location.pathname === '/ai-tutor';
    const isAdmins = location.pathname === '/admins';
    const isKnowledgeCenter =
        location.pathname === '/knowledge-center-management' ||
        location.pathname === '/knowledge-center';
    const isResidentSchedule = location.pathname === '/resident-schedule';
    const isLearningRecord =
        location.pathname.startsWith('/learning-record-funnel') ||
        location.pathname.startsWith('/learning-record-categories');
    const isContentViewer = location.pathname.startsWith('/viewer/');
    const isResidentPage = [
        '/learning-path',
        '/my-courses',
        '/my-progress',
        '/resident-programs',
        '/resident-schedule',
        '/home'
    ].includes(location.pathname);
    const isFullBleed =
        isProgramDetail ||
        isResidentProfile ||
        isResidentsPage ||
        isClassDetail ||
        isEventAttendance ||
        isClassesPage ||
        isDashboard ||
        isProgramsList ||
        isFacilities ||
        isKnowledgeCenter ||
        isLearningRecord ||
        isContentViewer ||
        isResidentPage ||
        isSchedule ||
        isInsightsPage ||
        isAiTutor;
    const fullBleedWrapperClass =
        isDashboard ||
        isProgramsList ||
        isFacilities ||
        isProgramDetail ||
        isResidentProfile ||
        isResidentsPage ||
        isClassDetail ||
        isClassesPage ||
        isKnowledgeCenter ||
        isLearningRecord ||
        isContentViewer ||
        isResidentPage ||
        isSchedule ||
        isInsightsPage ||
        isAiTutor
            ? 'py-0'
            : 'py-4';
    const showBreadcrumbs =
        breadcrumbItems.length > 0 &&
        !isProgramDetail &&
        !isResidentProfile &&
        !isContentViewer;
    const isFacilityView =
        isProgramDetail &&
        user !== undefined &&
        canSwitchFacility(user) &&
        new URLSearchParams(location.search).has('facility_id');

    useEffect(() => {
        if (!user) return;
        if (isContentViewer) {
            setPageTitle('');
        } else if (isProgramDetail) {
            if (isFacilityView) {
                setPageTitle('');
            } else if (canSwitchFacility(user)) {
                setPageTitle('Statewide Program View');
            } else {
                setPageTitle('Program Details');
            }
        } else if (pageTitle) {
            setPageTitle(pageTitle);
        }
    }, [
        isContentViewer,
        isFacilityView,
        isProgramDetail,
        pageTitle,
        setPageTitle,
        user
    ]);

    // The app scrolls this inner container, never the document, so it must
    // hold focus for keyboard scrolling (arrows/PageDown/Space) to work
    useEffect(() => {
        scrollContainerRef.current?.focus({ preventScroll: true });
    }, [location.pathname]);

    useEffect(() => {
        if (user && !isAdministrator(user)) {
            const ws = new WebsocketSession(user);
            ws.connect();
            window.websocket = ws;
            return () => {
                ws.tearDownConnection(true);
            };
        }
    }, [user]);

    if (!user) return null;

    const needsGrayBg =
        isResidentProfile ||
        isResidentsPage ||
        isClassesPage ||
        isFacilities ||
        isAdmins ||
        isKnowledgeCenter ||
        isInsightsPage ||
        (isProgramDetail && canSwitchFacility(user));
    // Residents get no header bar at `md`+ (see the MobileNav branch below), so
    // pages that size to the viewport must not reserve 4rem for it there
    const headerOffsetClass = isAdministrator(user)
        ? ''
        : 'app-header-mobile-only';
    const rootClass = `h-screen bg-background flex overflow-hidden ${headerOffsetClass}`;
    // A route that manages its own height (overflow-hidden) needs `h-full`, not
    // `min-h-full`: a min-height-only box has no definite height for its own
    // h-full descendants to resolve against, per CSS percentage-height rules, so
    // any h-full calendar/list inside it collapses to zero.
    const contentClass = `flex-1 ${isResidentSchedule ? 'h-full overflow-hidden' : 'min-h-full overflow-y-auto'} overflow-x-hidden ${needsGrayBg ? 'bg-[#E2E7EA]' : 'bg-[#E2E7EA]'}`;

    return (
        <div className={rootClass}>
            <div className="hidden md:flex">
                <Sidebar
                    collapsed={sidebarCollapsed}
                    onToggleCollapse={() =>
                        setSidebarCollapsed(!sidebarCollapsed)
                    }
                    onToggleHelpCenter={() =>
                        setHelpCenterOpen(!helpCenterOpen)
                    }
                />
            </div>

            <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
                {isAdministrator(user) ? (
                    <div className="flex items-center shrink-0 h-16 border-b border-border">
                        <div className="md:hidden px-2">
                            <MobileNav />
                        </div>
                        <div className="flex-1">
                            <TopNav />
                        </div>
                    </div>
                ) : (
                    <div className="md:hidden flex items-center shrink-0 h-16 border-b border-border px-2">
                        <MobileNav />
                    </div>
                )}

                <TitleManager />
                <UnlockEdTour />
                <HiddenDataNotice />

                <div
                    ref={scrollContainerRef}
                    tabIndex={-1}
                    className={`flex min-w-0 flex-1 overflow-hidden overflow-y-auto outline-none`}
                >
                    <div
                        className={`flex-1 min-w-0 transition-all duration-300 ease-in-out ${helpCenterOpen ? 'max-w-[calc(100%-20rem)]' : ''}`}
                    >
                        <div className={contentClass}>
                            {isFullBleed ? (
                                isClassDetail || isEventAttendance ? (
                                    <Outlet />
                                ) : (
                                    <div
                                        className={`${fullBleedWrapperClass} h-full`}
                                    >
                                        {showBreadcrumbs && (
                                            <div className="max-w-7xl mx-auto px-6 mb-4">
                                                <Breadcrumbs
                                                    items={breadcrumbItems}
                                                />
                                            </div>
                                        )}
                                        <Outlet />
                                    </div>
                                )
                            ) : (
                                <div className="max-w-7xl mx-auto">
                                    {showBreadcrumbs && (
                                        <div className="mb-4">
                                            <Breadcrumbs
                                                items={breadcrumbItems}
                                            />
                                        </div>
                                    )}
                                    <Outlet />
                                </div>
                            )}
                        </div>
                    </div>

                    {helpCenterOpen && (
                        <div className="w-80 shrink-0 bg-background border-l border-border animate-in slide-in-from-right duration-300 flex flex-col sticky top-0 h-[calc(100vh-4rem)]">
                            <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide px-4 py-4">
                                <HelpCenter
                                    close={() => setHelpCenterOpen(false)}
                                />
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
