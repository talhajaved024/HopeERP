"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UserCreate, UserUpdate } from "@hope/shared";
import {
  createUser,
  fetchUsers,
  fetchUserSessions,
  resendInvite,
  resetUserMfa,
  resetUserPassword,
  revokeUserSessions,
  updateUser,
  userKeys,
  type UserFilters,
} from "@/features/users/api";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";

/** One page of the users grid (`GRID_PAGE_SIZE` rows from `cursor`). */
export function useUserPage(filters: UserFilters, cursor: string | null) {
  return useQuery({
    queryKey: userKeys.page(filters, cursor),
    queryFn: ({ signal }) => fetchUsers(filters, cursor, signal, GRID_PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
}

export function useUserSessions(id: string) {
  return useQuery({
    queryKey: userKeys.sessions(id),
    queryFn: ({ signal }) => fetchUserSessions(id, signal),
    staleTime: 0,
  });
}

/** Every admin action can change list rows (status, MFA, lock) and the sessions list. */
function useInvalidateUsers(): () => void {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: userKeys.all });
}

export function useCreateUser() {
  const invalidate = useInvalidateUsers();
  return useMutation({ mutationFn: (body: UserCreate) => createUser(body), onSettled: invalidate });
}

export function useUpdateUser() {
  const invalidate = useInvalidateUsers();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UserUpdate }) => updateUser(id, body),
    onSettled: invalidate,
  });
}

export function useResetUserPassword() {
  const invalidate = useInvalidateUsers();
  return useMutation({ mutationFn: resetUserPassword, onSettled: invalidate });
}

export function useResendInvite() {
  const invalidate = useInvalidateUsers();
  return useMutation({ mutationFn: resendInvite, onSettled: invalidate });
}

export function useResetUserMfa() {
  const invalidate = useInvalidateUsers();
  return useMutation({ mutationFn: (id: string) => resetUserMfa(id), onSettled: invalidate });
}

export function useRevokeUserSessions() {
  const invalidate = useInvalidateUsers();
  return useMutation({ mutationFn: (id: string) => revokeUserSessions(id), onSettled: invalidate });
}
