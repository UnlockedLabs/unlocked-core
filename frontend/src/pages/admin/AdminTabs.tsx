import { Link, useLocation } from 'react-router-dom';
import { userManagementPages, useAuth } from '@/auth/useAuth';

// Admins and their user groups share the Admins page. Each tab shows to those
// whose groups let them view it, and a lone tab isn't shown. Each tab is its
// own page, so they're links rather than tabs.
export default function AdminTabs() {
    const { user } = useAuth();
    const { pathname } = useLocation();
    const tabs = user ? userManagementPages(user) : [];
    if (tabs.length < 2) return null;

    return (
        <nav
            aria-label="Admin pages"
            className="inline-flex w-fit items-center gap-1 rounded-xl border border-gray-200 bg-white p-1"
        >
            {tabs.map(({ to, label }) => {
                const current = pathname.startsWith(to);
                return (
                    <Link
                        key={to}
                        to={to}
                        aria-current={current ? 'page' : undefined}
                        data-state={current ? 'active' : 'inactive'}
                        className="tab-trigger-brand inline-flex items-center justify-center whitespace-nowrap text-sm font-medium focus-visible:outline-1 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                        {label}
                    </Link>
                );
            })}
        </nav>
    );
}
