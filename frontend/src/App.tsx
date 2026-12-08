import { RouterProvider } from 'react-router-dom';
import { router } from '@/routes';

export default function App() {
    if (import.meta.hot) {
        import.meta.hot.dispose(() => router.dispose());
    }

    return <RouterProvider router={router} />;
}
