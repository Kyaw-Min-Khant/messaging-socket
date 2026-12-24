import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { format } from "date-fns";
import { apiError, deleteUser, listUsers, setBanned, type AdminUser, type UserPage } from "../../api/admin";
import { Card, Spinner, inputClasses } from "../../components/expenses/ui";

export function UsersScreen() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<UserPage | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    listUsers(q, page)
      .then(setData)
      .catch((e) => toast.error(apiError(e, "Failed to load users")));
  }, [q, page]);

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [load]);

  const act = async (u: AdminUser, run: () => Promise<void>, done: string) => {
    setBusyId(u.id);
    try {
      await run();
      toast.success(done);
      load();
    } catch (e) {
      toast.error(apiError(e, "Action failed"));
    } finally {
      setBusyId(null);
    }
  };

  const toggleBan = (u: AdminUser) => {
    if (!confirm(`${u.banned ? "Unban" : "Ban"} ${u.username}?`)) return;
    act(u, () => setBanned(u.id, !u.banned), u.banned ? "User unbanned" : "User banned");
  };

  const remove = (u: AdminUser) => {
    if (!confirm(`Permanently delete ${u.username} (${u.email})? This can't be undone.`)) return;
    act(u, () => deleteUser(u.id), "User deleted");
  };

  const pg = data?.pagination;

  return (
    <div className="space-y-4">
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPage(1);
        }}
        placeholder="Search username or email"
        aria-label="Search users"
        className={inputClasses}
      />

      {!data ? (
        <Spinner />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold hidden sm:table-cell">Joined</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800">
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {u.avatar ? (
                        <img src={u.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                      ) : (
                        <span className="w-9 h-9 rounded-full bg-indigo-600 flex items-center justify-center font-semibold shrink-0">
                          {u.username.charAt(0).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="font-medium truncate">{u.username}</p>
                        <p className="text-xs text-gray-400 truncate">{u.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-400 hidden sm:table-cell">
                    {format(new Date(u.createdAt), "d MMM yyyy")}
                  </td>
                  <td className="px-4 py-3">
                    {u.role === "admin" ? (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 text-xs">Admin</span>
                    ) : u.banned ? (
                      <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 text-xs">Banned</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-xs">Active</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.role !== "admin" && (
                      <div className="flex justify-end gap-1">
                        <button
                          onClick={() => toggleBan(u)}
                          disabled={busyId === u.id}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"
                        >
                          {u.banned ? "Unban" : "Ban"}
                        </button>
                        <button
                          onClick={() => remove(u)}
                          disabled={busyId === u.id}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-gray-500">
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      {pg && pg.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-gray-400">
          <button
            onClick={() => setPage((p) => p - 1)}
            disabled={page <= 1}
            className="px-3 py-1.5 rounded-lg hover:bg-gray-800 disabled:opacity-40"
          >
            ← Prev
          </button>
          <span>
            Page {pg.page} of {pg.totalPages} · {pg.total} users
          </span>
          <button
            onClick={() => setPage((p) => p + 1)}
            disabled={page >= pg.totalPages}
            className="px-3 py-1.5 rounded-lg hover:bg-gray-800 disabled:opacity-40"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
