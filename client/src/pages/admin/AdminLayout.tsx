import { Suspense } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { HomeButton } from "../../components/AppSwitcher";
import { Spinner } from "../../components/expenses/ui";

const TABS = [
  { to: "/admin/users", label: "Users" },
  { to: "/admin/music", label: "Music" },
];

export function AdminLayout() {
  return (
    <div className="h-full flex flex-col bg-gray-950 text-white">
      <header className="shrink-0 pt-[env(safe-area-inset-top)] border-b border-gray-900">
        <div className="max-w-3xl mx-auto h-14 px-2 flex items-center gap-2">
          <HomeButton />
          <h1 className="font-semibold mr-auto">Admin</h1>
          <nav className="flex p-0.5 bg-gray-800 rounded-full" aria-label="Admin sections">
            {TABS.map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                className={({ isActive }) =>
                  `px-3.5 py-1 text-xs font-semibold rounded-full transition-colors ${
                    isActive ? "bg-indigo-600 text-white" : "text-gray-400 hover:text-white"
                  }`
                }
              >
                {t.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-4 py-5">
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
