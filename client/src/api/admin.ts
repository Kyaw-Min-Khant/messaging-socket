import { isAxiosError } from "axios";
import apiClient from "./client";
import type { ApiResponse } from "../types";

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  avatar?: string | null;
  role: "user" | "admin";
  banned?: boolean;
  createdAt: string;
}

export interface UserPage {
  users: AdminUser[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/** The backend's `{ error }` message, so toasts say "Admins can't be banned…" instead of "Request failed with status code 400". */
export function apiError(err: unknown, fallback: string): string {
  if (isAxiosError(err))
    return err.response?.data?.error ?? err.response?.data?.message ?? fallback;
  return err instanceof Error ? err.message : fallback;
}

export async function listUsers(q: string, page: number): Promise<UserPage> {
  const { data } = await apiClient.get<ApiResponse<UserPage>>("/admin/users", {
    params: { q, page },
  });
  return data.data!;
}

export async function setBanned(id: string, banned: boolean): Promise<void> {
  await apiClient.put(`/admin/users/${id}/ban`, { banned });
}

export async function deleteUser(id: string): Promise<void> {
  await apiClient.delete(`/admin/users/${id}`);
}
