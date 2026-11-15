import './globals.css';
import Sidebar from '../components/Sidebar';

export const metadata = {
    title: 'Hike Admin',
};

export default function RootLayout({ children }) {
    return (
        <html lang="ro">
            <body>
                <div className="app-shell">
                    <Sidebar />
                    <main className="app-main">{children}</main>
                </div>
            </body>
        </html>
    );
}